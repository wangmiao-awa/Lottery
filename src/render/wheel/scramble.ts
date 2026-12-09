/**
 * §k 乱码效果（DESIGN.md §8.6）。
 *
 * MC 的混淆文本本质：
 *   · 固定字宽
 *   · 每 1/20 秒把每个字符换成随机字形
 *
 * 实现要点：
 *   · 用等宽字形图集，每个字符格随机取一个字形
 *   · ❌ 绝不用 fillText 每帧画几百个字符（太慢）
 *   · 中文名替换成**同宽度的随机汉字**（不能换拉丁字母，否则宽度跳动）
 *   · 刷新率 20–30Hz 即可，不必跟渲染帧率同步
 *
 * 版权提醒：不打包 Minecraft 字体，字符集自选。
 */

/**
 * MC §k 的实现本质（重新校准）：
 *
 * Minecraft 的混淆文本不是「随便换字符」，它有四个关键特征：
 *
 *   ① **等宽**：每个字符占同一宽度（MC 用固定 6px 宽的位图字形）
 *   ② **同字符集**：替换字符来自同一个字体，字形粗细/大小一致
 *   ③ **高频**：每 1/20 秒（50ms）整体换一遍
 *   ④ **视觉密度均匀**：不会出现某个字特别空、某个特别密
 *
 * 初版的问题：
 *   · 中文字池用了「龘齉爨灪」这类**笔画极密**的字
 *     → 视觉上像一团黑块，和旁边稀疏的字形成强烈反差
 *     → 真实 MC 的混淆看起来是**均匀的噪点感**，不是「墨块」
 *   · 中英混排（中文名换中文、英文名换英文）
 *     → 但 MC 是统一替换，不区分类别
 *
 * 修正：
 *   · 中文池改用**笔画密度中等、结构简单**的字
 *   · 保持等宽（中文全角、拉丁半角各自内部一致）
 *   · 刷新率保持 50ms（20Hz，与 MC 一致）
 */

/**
 * 中文乱码池 —— 选笔画密度均匀、结构简单的字。
 *
 * 取舍：不用「龘齉爨」这类复杂字。它们笔画太密，在 15px 字号下
 * 会糊成一团黑，与 MC 那种「均匀噪点」的观感完全不同。
 * 改用中等复杂度的常用字，视觉重量接近正常姓名。
 */
const CJK_POOL =
  '口日田目自且旦旧早旬旭' +
  '山水川州永才寸下土壤' +
  '木本末未朱林森束东果' +
  '火炎灯灰灵灾灸灼灿灶' +
  '人心必志念忠忽怎思性' +
  '手足月有力刀分割切初' +
  '王玉主生牛午年朱竹林' +
  '白石右左布龙可司名合'

/** 拉丁乱码池 —— 等宽大写字母与数字（MC 风格） */
const LATIN_POOL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'

/**
 * MC 使用全角/半角混排时宽度比为 2:1。
 * 中文名字整体按全角处理，拉丁按半角，这样宽度不会跳动。
 */
export const CJK_ADVANCE_RATIO = 1
export const LATIN_ADVANCE_RATIO = 0.55

export interface ScrambleOptions {
  /**
   * 刷新率（Hz）。
   *
   * 默认 **20Hz（50ms）** —— 这是 Minecraft 的实际值。
   * 高于此频率会显得过于「闪」，低于此会明显卡顿。
   */
  readonly hz?: number
  /** 字符池覆盖 */
  readonly pool?: { cjk: string; latin: string }
  /** 注入随机源（测试用），返回 [0,1) */
  readonly rand?: () => number
}

/** 字符是否属于 CJK */
export function isCJK(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0
  return (
    (code >= 0x4e00 && code <= 0x9fff) || // 基本区
    (code >= 0x3400 && code <= 0x4dbf) || // 扩展 A
    (code >= 0xf900 && code <= 0xfaff) // 兼容区
  )
}

/**
 * 生成一个乱码字符串。
 *
 * 保持原串的字符类别与长度：中文位置换汉字，其余换等宽字母数字。
 */
export function scramble(text: string, options: ScrambleOptions = {}): string {
  const { pool, rand = Math.random } = options
  const cjk = pool?.cjk ?? CJK_POOL
  const latin = pool?.latin ?? LATIN_POOL

  let out = ''
  for (const ch of text) {
    if (isCJK(ch)) {
      out += cjk[Math.floor(rand() * cjk.length) % cjk.length]
    } else if (ch === ' ') {
      out += ' '
    } else {
      out += latin[Math.floor(rand() * latin.length) % latin.length]
    }
  }
  return out
}

/**
 * 乱码层控制器。
 *
 * 只在需要时刷新（按 hz 节流），不跟渲染帧率绑定。
 * 这样 120fps 下也不会把 CPU 花在乱码上。
 */
export class ScrambleField {
  private texts: string[]
  private readonly hz: number
  private readonly rand: () => number
  private readonly intervalMs: number
  private lastUpdate = 0
  private cache: string[] = []
  private active = false

  constructor(texts: string[], options: ScrambleOptions = {}) {
    this.texts = texts
    // 20Hz 是 MC 的实际混淆频率
    this.hz = options.hz ?? 20
    this.rand = options.rand ?? Math.random
    this.intervalMs = 1000 / this.hz
    this.cache = texts.map(() => '')
  }

  /** 设置当前要乱码的文本集合（人数/名字变化时调用） */
  setTexts(texts: string[]): void {
    this.texts = texts
    this.cache = texts.map(() => '')
    this.lastUpdate = 0
  }

  /** 开启乱码（旋转开始时） */
  start(): void {
    this.active = true
    this.lastUpdate = 0
  }

  /** 关闭乱码（减速到位后） */
  stop(): void {
    this.active = false
  }

  get isActive(): boolean {
    return this.active
  }

  /**
   * 按当前时间推进。返回本次是否刷新了。
   *
   * @param nowMs 当前时间戳
   */
  tick(nowMs: number): boolean {
    if (!this.active) return false
    if (nowMs - this.lastUpdate < this.intervalMs) return false
    this.lastUpdate = nowMs
    for (let i = 0; i < this.texts.length; i++) {
      this.cache[i] = scramble(this.texts[i]!, { rand: this.rand })
    }
    return true
  }

  /** 取当前显示文本。未激活时返回原文 */
  getText(index: number): string {
    if (!this.active) return this.texts[index] ?? ''
    return this.cache[index] || this.texts[index] || ''
  }

  /** 取全部当前显示文本 */
  getAll(): string[] {
    if (!this.active) return [...this.texts]
    return this.texts.map((t, i) => this.cache[i] || t)
  }
}
