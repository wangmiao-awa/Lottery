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
    this.root.addChild(this.bgLayer)

    /*
     * ⚠️ 文字层必须是 stage 的直接子节点，**不能**放进会旋转的 root。
     *
     * 原因（这是个隐蔽的坐标系陷阱）：
     *   若文字在 root 内，即使把每个字的 rotation 反转为 -phi 让它正立，
     *   字符的**排版偏移量**（沿 x 轴铺开）仍在 root 的局部坐标系里，
     *   会被 root 一起旋转。
     *   结果：字形正立，但整串沿一条被旋转的斜线排列 ——
     *        只有转到正上方（phi=0）时那串线才是水平的。
     *
     * 移出 root 后，每帧直接在世界坐标计算位置：
     *   位置绕圆心公转 + 文字块自身保持水平。
     */
    this.textLayer = new Container()
    this.textLayer.x = this.size / 2
    this.textLayer.y = this.size / 2
    app.stage.addChild(this.textLayer)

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
    // 背景层随盘旋转
    if (this.root) this.root.rotation = (deg * Math.PI) / 180
    // 文字层不在 root 内，需按新角度重新排版（位置绕圆心公转，朝向保持水平）
    this.layoutText(deg)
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
      // 乱码刷新：重算内容 + 位置（抖动）
      this.layoutText()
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
     * 背景保持纯色 —— 不要扇区交替配色、不要分隔线。
     *
     * 用户明确：只要文字效果，背景留给皮肤自定义。
     * 所以这里只画最简的环：纯色底 + 外沿 + 中心盘。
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

    // ③ 中心圆盘
    const hub = new Graphics()
    hub.circle(0, 0, r.innerRadius * 0.92)
    hub.fill({ color: this.background, alpha: 1 })
    layer.addChild(hub)
  }

  /**
   * 构建文字节点 —— **水平排版 + 绕圆心公转**。
   *
   * 目标视觉（用户明确描述）：
   *   · 文字横向排列（每个名字是一行横排的字）
   *   · 整行绕转盘圆心公转
   *   · 文字始终保持水平（不随旋转倾斜）
   *
   * 实现关键：
   *   文字层挂在 stage（不旋转），每帧在世界坐标里重新计算位置：
   *     中心点 = (sin(θ)·R, −cos(θ)·R)   θ = 槽角 + phi
   *     字符沿 x 轴铺开（水平），y 轴只用于抖动
   *
   *   这样「位置在转、朝向不变」，就是用户要的效果。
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

    for (let i = 0; i < geo.slots; i++) {
      const chars = [...(this.names[i] ?? '')]
      const nodes: Text[] = []
      for (const ch of chars) {
        const t = new Text({ text: ch, style })
        t.anchor.set(0.5)
        // 具体角度由 layoutText() 按屏幕角设置
        t.rotation = 0
        layer.addChild(t)
        nodes.push(t)
      }
      this.charNodes.push(nodes)
      this.textNodes.push(nodes[0] ?? new Text({ text: '', style }))
    }
    // 位置由 layoutText() 统一计算（依赖当前 phi）
    this.layoutText()
  }

  /**
   * 按当前旋转角排版全部文字（世界坐标）。
   *
   * 每帧调用（或 phi 变化时）。这是「文字水平 + 绕圆心公转」的核心。
   *
   * @param override 可选：用指定角度而非 this.phi（供 setAngle 立即生效）
   */
  private layoutText(override?: number): void {
    const geo = this.geo
    const r = this.radius
    if (!geo || !r) return

    const phi = override ?? this.phi
    const fontSize = Math.max(9, r.fontSize)
    const textRadius = r.innerRadius + r.textRadius * 0.5
    const active = this.scramble?.isActive ?? false

    /*
     * 相邻槽位在圆周上的可用横向空间 = 该半径处的弧长。
     *
     * 问题：所有槽位用同一半径时，靠近顶部的相邻槽位
     * 水平间距（≈ 弧长）可能小于文字宽度，造成重叠。
     *
     * 解法：逐槽计算允许的最大文字宽度 = 弧长 × 0.92，
     *      若整串超宽则等比压缩（scale.x）。
     *      这样每个名字都能完整显示且不撞邻居。
     *
     * 为什么不用「减小字号」：字号一改全部槽位都要重算且会变小很多，
     * 而压缩只在个别过宽的槽位生效，整体观感更稳。
     */
    /*
     * 可用宽度 = 弧长 × 0.80
     *
     * 与 planRadius 的 0.68 系数配合：字号已按 0.68 算好，
     * 这里留 0.80 作为「个别超长名字」的兜底压缩阈值。
     * 两个系数不一致时会出现「字号够小但仍被压缩」的矛盾。
     */
    const arcAtText = ((geo.slotAngle * Math.PI) / 180) * textRadius
    const maxTextWidth = arcAtText * 0.8

    for (let i = 0; i < this.charNodes.length; i++) {
      const nodes = this.charNodes[i]!
      const name = this.names[i] ?? ''
      const chars = [...name]

      /*
       * 槽位的屏幕角 = 槽角 + 旋转角
       *
       * 角度约定：0° = 12 点方向，顺时针为正。
       *   位置 = (sin θ · R, −cos θ · R)
       *   文字行进方向 = (cos θ, sin θ)   ← 旋转 θ 后的原 x 轴
       *
       * 于是：
       *   θ=0°   顶部：位置在上方，文字水平正立
       *   θ=90°  右侧：位置在右方，文字竖排（从上往下）
       *   θ=180° 底部：位置在下方，文字倒置
       *   θ=270° 左侧：位置在左方，文字竖排（从下往上）
       *
       * 这正是经典轮盘的排布：文字随位置旋转，不做任何反向抵消。
       */
      const screenDeg = i * geo.slotAngle + phi
      const angleRad = (screenDeg * Math.PI) / 180
      const cx = Math.sin(angleRad) * textRadius
      const cy = -Math.cos(angleRad) * textRadius
      const dirX = Math.cos(angleRad)
      const dirY = Math.sin(angleRad)

      // 整串宽度（按原名字字宽固定格子）
      let totalW = 0
      for (const ch of chars) totalW += advanceOf(ch) * fontSize

      /*
       * 超宽压缩：整串宽度不能超过该槽位的横向可用空间。
       * 压缩只作用于文字行进方向（沿切向），保持字形高度不变。
       */
      const squeeze = totalW > maxTextWidth ? maxTextWidth / totalW : 1

      const display = active ? [...(this.scramble!.getText(i) || name)] : chars
      let acc = -totalW / 2

      for (let c = 0; c < nodes.length; c++) {
        const node = nodes[c]!
        const ch = display[c] ?? chars[c] ?? ''
        const w = advanceOf(chars[c] ?? ch) * fontSize

        // 抖动（乱码时）
        const [jx, jy] = active ? this.scramble!.getJitter(i, c) : [0, 0]

        /*
         * 沿切向铺开（应用 squeeze），并把抖动分解到「切向 / 径向」两个方向：
         *   切向偏移 jx → 沿 dirX/dirY
         *   径向偏移 jy → 沿法向 (-dirY, dirX)
         */
        const along = (acc + w / 2) * squeeze + jx * fontSize
        const perp = jy * fontSize
        node.x = cx + dirX * along - dirY * perp
        node.y = cy + dirY * along + dirX * perp
        // 关键：文字随位置旋转（不做反向抵消）
        node.rotation = angleRad
        node.scale.x = squeeze
        node.scale.y = 1

        if (active && node.text !== ch) node.text = ch
        acc += w
      }

      // 透明度按屏幕角度（隐藏区渐隐）
      const a = hiddenAlpha(normalizeAngle(screenDeg))
      for (const n of nodes) n.alpha = a
    }
  }

  /** 按 LOD 决定文字层可见性 */
  private applyLod(): void {
    if (!this.textLayer) return
    // 高速段：人眼看不清，直接隐藏文字节省开销
    this.textLayer.visible = this.lod !== 'high'
    // 低速段恢复真实名字（乱码停止后 layoutText 会写回原文）
    if (this.lod === 'low') this.layoutText()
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

  /**
   * 每帧调用。
   *
   * 透明度与位置都依赖当前 phi，而 phi 在动画循环里由 setAngle 更新，
   * 所以正常路径下 setAngle 已经完成了排版。
   * 这里再 layoutText 一次是兜底：应对 phi 未变但抖动/内容需要刷新的情况。
   */
  update(deltaMs: number): void {
    void deltaMs
    this.layoutText()
  }
}
