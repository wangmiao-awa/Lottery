/**
 * 视窗环转盘渲染器（PixiJS）。
 *
 * 分层结构（DESIGN.md §8.5）：
 *   bgLayer      背景扇区（预烘焙纹理，只随容器旋转）
 *   textLayer    文字层（LOD：高速隐藏 / 中速乱码 / 低速真字）
 *   pointerLayer 指针（固定不转）
 *   maskLayer    底部隐藏区遮罩（固定不转，屏幕空间）
 *
 * 关键性能约束：不要每帧重绘文字。
 *   · 底图预烘焙一次，每帧只做一次旋转
 *   · 乱码层按 25Hz 节流，不跟渲染帧率
 */

/**
 * ⚠️ 必须在导入 pixi.js 之前导入 unsafe-eval 模块。
 *
 * 背景：我们的 index.html 有严格 CSP（无 unsafe-eval），
 * 而 PixiJS 默认用 `new Function()` 生成着色器/UBO 同步代码，
 * 会被 CSP 拦下并报：
 *   Current environment does not allow unsafe-eval,
 *   please use pixi.js/unsafe-eval module to enable support
 *
 * 名字有误导性：`pixi.js/unsafe-eval` 其实是**不使用 eval 的 polyfill 实现**
 * （见 node_modules/pixi.js/lib/unsafe-eval/init.mjs，它覆盖
 *  _unsafeEvalCheck / _generateUniformsSync 等方法）。
 *
 * 所以导入它是「加固」而非「放宽」，CSP 无需修改。
 */
import 'pixi.js/unsafe-eval'

import {
  Application,
  Container,
  Graphics,
  Text,
  TextStyle,
  type Ticker,
} from 'pixi.js'

import {
  HIDDEN_END,
  HIDDEN_START,
  computeGeometryWithNames,
  hiddenAlpha,
  normalizeAngle,
  planRadius,
  type WheelGeometry,
} from './geometry.ts'
import { ScrambleField } from './scramble.ts'

/** 单字符宽度（以字号为单位）：中文全角 1em，其余半角 0.55em */
function advanceOf(ch: string): number {
  const code = ch.codePointAt(0) ?? 0
  const cjk =
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0x3000 && code <= 0x303f) // 全角标点
  return cjk ? 1 : 0.55
}

/** 渲染分级阈值（转/秒） */
export const LOD_HIGH = 4
export const LOD_LOW = 0.5

export type LodMode = 'high' | 'mid' | 'low'

export function lodFor(revPerSec: number): LodMode {
  if (revPerSec > LOD_HIGH) return 'high'
  if (revPerSec > LOD_LOW) return 'mid'
  return 'low'
}

export interface WheelOptions {
  /** 容器尺寸（正方形） */
  readonly size: number
  /** 参与人名 */
  readonly names: readonly string[]
  /** 圈配色 */
  readonly palette?: readonly number[]
  /** 背景色 */
  readonly background?: number
}

/** 默认配色：深色霓虹 */
const DEFAULT_PALETTE = [
  0x1b2a4a, 0x1f3560, 0x244070, 0x28507e, 0x2d5f8c,
]

export class WheelRenderer {
  private app: Application | null = null
  private root: Container | null = null
  private bgLayer: Container | null = null
  private textLayer: Container | null = null
  private pointerLayer: Container | null = null
  private maskLayer: Graphics | null = null

  private textNodes: Text[] = []
  /**
   * 逐字符节点：charNodes[槽][字符]。
   * 用于实现「字乱跳」——每个字符独立换字、独立抖动。
   */
  private charNodes: Text[][] = []
  private names: string[] = []
  private geo: WheelGeometry | null = null
  private radius: ReturnType<typeof planRadius> | null = null
  private size = 0
  private palette: readonly number[] = DEFAULT_PALETTE
  private background = 0x0a0a12

  private scramble: ScrambleField | null = null
  private phi = 0 // 当前旋转角（度）
  private revPerSec = 0
  private lod: LodMode = 'low'

  /** 指针高亮的槽位索引，-1 表示无 */
  private highlightSlot = -1
  private highlightOn = false

  async init(canvasHost: HTMLElement, options: WheelOptions): Promise<void> {
    const app = new Application()
    await app.init({
      width: options.size,
      height: options.size,
      background: options.background ?? 0x0a0a12,
      antialias: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoDensity: true,
    })
    canvasHost.appendChild(app.canvas)

    this.app = app
    this.size = options.size
    this.palette = options.palette ?? DEFAULT_PALETTE
    this.background = options.background ?? 0x0a0a12

    this.root = new Container()
    this.root.x = options.size / 2
    this.root.y = options.size / 2
    app.stage.addChild(this.root)

    this.bgLayer = new Container()
    this.textLayer = new Container()
    this.root.addChild(this.bgLayer, this.textLayer)

    // 指针与遮罩挂在 stage（不随轮盘旋转）
    this.pointerLayer = new Container()
    app.stage.addChild(this.pointerLayer)

    this.setNames([...options.names])
    this.drawPointer()
    this.drawMask()

    app.ticker.add((ticker: Ticker) => {
      this.onTick(ticker.deltaMS)
    })
  }

  /** 更新人名（参与池变化时） */
  setNames(names: string[]): void {
    if (names.length === 0) throw new Error('人员列表不能为空')
    this.names = names
    // 用带名字长度的几何：字号需要知道最长名字占多少字
    this.geo = computeGeometryWithNames(names)
    this.radius = planRadius(this.size, this.geo)
    this.scramble = new ScrambleField(names, { hz: 25 })
    this.rebuildBackground()
    this.rebuildText()
    this.rebuildMask()
  }

  /** 设置旋转角（度） */
  setAngle(deg: number): void {
    this.phi = deg
    if (this.root) this.root.rotation = (deg * Math.PI) / 180
    // 立即抵消父容器旋转，避免文字在下一帧前露出倾斜
    this.updateTextUpright()
  }

  /** 设置角速度（度/秒），用于 LOD 与乱码开关 */
  setSpeed(degPerSec: number): void {
    this.revPerSec = Math.abs(degPerSec) / 360
    this.lod = lodFor(this.revPerSec)

    if (this.scramble) {
      // 高速段不显示文字，无需乱码；中速段才需要
      if (this.lod === 'mid') this.scramble.start()
      else this.scramble.stop()
    }
    this.applyLod()
  }

  /** 高亮某个槽位（揭示阶段） */
  setHighlight(slotIndex: number, on: boolean): void {
    this.highlightSlot = slotIndex
    this.highlightOn = on
    this.applyHighlight()
  }

  /** 销毁 */
  destroy(): void {
    this.app?.destroy(true, { children: true })
    this.app = null
  }

  // ───────────────────────────────────────────────────
  // 内部
  // ───────────────────────────────────────────────────

  private onTick(deltaMs: number): void {
    const now = performance.now()
    if (this.scramble?.tick(now)) {
      this.refreshTextContent()
    }
    void deltaMs
  }

  /**
   * 绘制背景 —— **只画最简的环，不画扇区分隔**。
   *
   * 设计调整（2026-12）：
   *   原先画 22 个扇区 + 分隔线，视觉上很「满」，且与「转盘只需要名字」冲突。
   *   现在背景极简：一圈细环 + 中心圆盘 + 外沿轮廓，
   *   真正的装饰交给皮肤系统（M5），名字成为唯一的信息载体。
   */
  private rebuildBackground(): void {
    const layer = this.bgLayer
    const geo = this.geo
    const r = this.radius
    if (!layer || !geo || !r) return

    layer.removeChildren().forEach((c) => c.destroy())

    /*
     * 背景只保留三样东西，不画扇区分隔、不画多余的内圈线：
     *   ① 整圆填充（基底，皮肤可覆盖）
     *   ② 外沿细环（视觉边界）
     *   ③ 中心圆盘（留空，指针指向更明确）
     *
     * 刻意不做的事：
     *   · 不画 22 条扇区分隔线 —— 上一版显得很「满」，且与「只要名字」冲突
     *   · 不画内圈描边 —— 会和中心圆盘形成两道同心线，看起来像双层环
     */

    // ① 整圆基底
    const base = new Graphics()
    base.circle(0, 0, r.outerRadius)
    base.fill({ color: this.palette[0]!, alpha: 0.55 })
    layer.addChild(base)

    // ② 外沿细环
    const ring = new Graphics()
    ring.circle(0, 0, r.outerRadius)
    ring.stroke({ width: 2, color: 0x4f8cff, alpha: 0.5 })
    layer.addChild(ring)

    // ③ 中心圆盘（无描边，纯色覆盖）
    const hub = new Graphics()
    hub.circle(0, 0, r.innerRadius * 0.92)
    hub.fill({ color: this.background, alpha: 1 })
    layer.addChild(hub)
  }

  /**
   * 构建文字节点 —— **逐字符渲染**。
   *
   * 为什么从「每槽一个 Text」改为「每槽每字符一个 Text」：
   *
   *   需求：乱码要「字乱跳的感觉」。
   *
   *   整串替换只能做到「内容在变」，字符位置是固定的，看起来是
   *   「一段文字在闪烁」。真正像 MC §k 打散的，是**每个字符
   *   都在独立抖动** —— 位置、内容同时变。
   *
   *   代价：节点数从 slots(22) 增加到 slots × 平均字数(≈88)，
   *   Pixi 下仍是很轻的负载（每个 Text 是独立纹理，但字号小、数量百级）。
   */
  private rebuildText(): void {
    const layer = this.textLayer
    const geo = this.geo
    const r = this.radius
    if (!layer || !geo || !r) return

    for (const nodes of this.charNodes) {
      for (const n of nodes) n.destroy()
    }
    this.charNodes = []
    this.textNodes = []
    layer.removeChildren()

    const style = new TextStyle({
      // 等宽字体：让每个字符占据固定宽度，抖动时不会互相挤
      fontFamily: 'Consolas, "Courier New", "Microsoft YaHei", monospace',
      fontSize: Math.max(9, r.fontSize),
      fill: 0xffffff,
      fontWeight: '500',
      align: 'center',
      letterSpacing: 0,
    })

    const fontSize = Math.max(9, r.fontSize)
    const textRadius = r.innerRadius + r.textRadius * 0.78

    for (let i = 0; i < geo.slots; i++) {
      const name = this.names[i] ?? ''
      const chars = [...name]
      const angleRad = (i * geo.slotAngle * Math.PI) / 180
      const cx = Math.sin(angleRad) * textRadius
      const cy = -Math.cos(angleRad) * textRadius

      // 整串的宽度（等宽近似：中文 1em，其余 0.55em）
      let totalW = 0
      for (const ch of chars) totalW += advanceOf(ch) * fontSize

      const nodes: Text[] = []
      let acc = -totalW / 2
      for (const ch of chars) {
        const w = advanceOf(ch) * fontSize
        const t = new Text({ text: ch, style })
        t.anchor.set(0.5)
        // 初始位置：沿切向铺开（水平方向）
        t.x = cx + acc + w / 2
        t.y = cy
        t.rotation = 0
        layer.addChild(t)
        nodes.push(t)
        acc += w
      }
      this.charNodes.push(nodes)
      this.textNodes.push(nodes[0]!) // 兼容旧接口：取首字符代表该槽
      this.applySlotAlphaToSlot(i)
    }
  }

  /**
   * 刷新文字内容（乱码/恢复）。
   *
   * 逐字符更新：乱码时每个字符独立换字 + 独立抖动，
   * 停转后恢复原文并按原始布局均匀铺开。
   */
  private refreshTextContent(): void {
    if (!this.scramble) return
    const geo = this.geo
    const r = this.radius
    if (!geo || !r) return

    const active = this.scramble.isActive
    const fontSize = Math.max(9, r.fontSize)
    const textRadius = r.innerRadius + r.textRadius * 0.78

    for (let i = 0; i < this.charNodes.length; i++) {
      const nodes = this.charNodes[i]!
      const name = this.names[i] ?? ''
      const chars = [...name]
      const angleRad = (i * geo.slotAngle * Math.PI) / 180
      const cx = Math.sin(angleRad) * textRadius
      const cy = -Math.cos(angleRad) * textRadius

      const display = active ? [...(this.scramble.getText(i) || name)] : chars

      /*
       * 关键：**按原名字**的字符宽度类别分配槽位，而不是按乱码后的字符。
       *
       * 原因：乱码字符宽度不等（汉字 1em、字母 0.55em），
       * 若按乱码字符算宽度，每次刷新整串总宽都会变，
       * 导致文字左右跳动、甚至超出槽角撞到邻居。
       *
       * 用原名字的宽度固定「每字符占的格子」，乱码只是填进固定格子，
       * 这样整串的起止位置始终稳定，只有内容在变 —— 这才是 MC 的观感。
       */
      let totalW = 0
      for (const ch of chars) totalW += advanceOf(ch) * fontSize

      let acc = -totalW / 2
      for (let c = 0; c < nodes.length; c++) {
        const node = nodes[c]!
        const ch = display[c] ?? chars[c] ?? ''
        // 格子宽度取原字符，不取乱码字符
        const w = advanceOf(chars[c] ?? ch) * fontSize
        node.text = ch
        // 抖动：乱码时加随机偏移，静止时归零
        const [jx, jy] = active ? this.scramble.getJitter(i, c) : [0, 0]
        node.x = cx + acc + w / 2 + jx! * fontSize
        node.y = cy + jy! * fontSize
        acc += w
      }
    }
  }

  /** 按屏幕角度应用某槽的透明度（应用到该槽全部字符） */
  private applySlotAlphaToSlot(slotIndex: number): void {
    const geo = this.geo
    if (!geo) return
    const screenAngle = normalizeAngle(slotIndex * geo.slotAngle + this.phi)
    const a = hiddenAlpha(screenAngle)
    const nodes = this.charNodes[slotIndex]
    if (!nodes) return
    for (const n of nodes) n.alpha = a
  }

  /** 每帧更新所有槽位的透明度（旋转后角度变化） */
  private updateSlotAlphas(): void {
    for (let i = 0; i < this.charNodes.length; i++) {
      this.applySlotAlphaToSlot(i)
    }
  }

  /**
   * 让文字在屏幕上保持水平。
   *
   * 文字节点挂在会旋转的 root 容器下，视觉朝向 = root.rotation + text.rotation。
   * 要让文字正立，需把每个节点的 rotation 设为 -root.rotation。
   *
   * 初版漏了这一步，表现为「文字跟着盘转成倾斜」，
   * 而用户期望「位置绕圈、字保持水平」。
   */
  private updateTextUpright(): void {
    if (!this.root) return
    const counter = -this.root.rotation
    for (const nodes of this.charNodes) {
      for (const n of nodes) n.rotation = counter
    }
  }

  /** 按 LOD 决定文字层可见性 */
  private applyLod(): void {
    if (!this.textLayer) return
    // 高速段：人眼看不清，直接隐藏文字节省开销
    this.textLayer.visible = this.lod !== 'high'
    if (this.lod === 'low') this.refreshTextContent()
  }

  private applyHighlight(): void {
    // 高亮作用于整槽的全部字符
    for (let i = 0; i < this.charNodes.length; i++) {
      const nodes = this.charNodes[i]!
      const hasHighlight = this.highlightOn && i === this.highlightSlot
      for (const node of nodes) {
        node.style.fill = hasHighlight ? 0xffe066 : 0xffffff
        node.scale.set(hasHighlight ? 1.15 : 1)
      }
    }
  }

  /** 指针（固定 12 点） */
  private drawPointer(): void {
    const layer = this.pointerLayer
    const r = this.radius
    if (!layer || !r) return
    layer.removeChildren()

    const cx = this.size / 2
    const cy = this.size / 2
    const g = new Graphics()
    // 指向圆心的三角
    g.moveTo(cx, cy - r.outerRadius - 26)
    g.lineTo(cx - 16, cy - r.outerRadius + 6)
    g.lineTo(cx + 16, cy - r.outerRadius + 6)
    g.closePath()
    g.fill({ color: 0xff4d6d, alpha: 1 })
    g.stroke({ width: 2, color: 0xffffff, alpha: 0.85 })
    layer.addChild(g)
  }

  /** 底部隐藏区遮罩（屏幕空间，固定不动） */
  private drawMask(): void {
    const r = this.radius
    if (!r || !this.app) return
    if (this.maskLayer) {
      this.maskLayer.destroy()
    }
    const cx = this.size / 2
    const cy = this.size / 2

    /*
     * 底部遮罩用「多层扇形叠加」模拟径向渐隐。
     *
     * 为什么不能只画一个 alpha=1 的扇形：
     *   会变成一块生硬的黑色楔子，和周围圆环有明显边界。
     *
     * 为什么不能 alpha < 1：
     *   文字层在 150°–210° 区间本身还有渐变残留（hiddenAlpha 在
     *   边界处不为 0），遮罩不足会露出半透明的字，像「有字要冒出来
     *   又缩回去」，视觉很脏。
     *
     * 解法：用 N 层重叠平面扇形，每层 alpha 递增，累积后中心区接近不透明、
     *      边缘自然过渡。这是在没有 shader 的情况下最接近径向渐变的效果。
     */
    /*
     * 用一个环形扇区（而非从圆心发出的楔形）来做遮罩，
     * 并对角度两端各做 8° 的额外覆盖，
     * 让遮罩边缘略微超出隐藏区，避免「刚好切在字上」。
     *
     * 简单的纯色扇形即可 —— 文字层的 hiddenAlpha 已经在
     * 150°→180°→210° 做了自身的渐隐，遮罩只需保证
     * 底部彻底不可见，不需要再叠一层渐变。
     */
    const g = new Graphics()
    g.moveTo(cx, cy)
    g.arc(
      cx,
      cy,
      r.outerRadius + 6,
      (HIDDEN_START * Math.PI) / 180 - Math.PI / 2,
      (HIDDEN_END * Math.PI) / 180 - Math.PI / 2,
    )
    g.lineTo(cx, cy)
    g.fill({ color: this.background, alpha: 1 })
    this.app.stage.addChild(g)
    this.maskLayer = g
  }

  private rebuildMask(): void {
    this.drawMask()
    this.drawPointer()
  }

  /** 暴露给外部的调试信息 */
  getDebugInfo(): {
    phi: number
    revPerSec: number
    lod: LodMode
    geo: WheelGeometry | null
    fontSize: number
  } {
    return {
      phi: this.phi,
      revPerSec: this.revPerSec,
      lod: this.lod,
      geo: this.geo,
      fontSize: this.radius?.fontSize ?? 0,
    }
  }

  /** 每帧调用：更新透明度（旋转后角度变了） */
  update(deltaMs: number): void {
    void deltaMs
    this.updateSlotAlphas()
    this.updateTextUpright()
  }
}
