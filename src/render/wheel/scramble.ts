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
 * 乱码字符池。
 *
 * 中文用「同宽汉字」，拉丁字母用「等宽大写字母」。
 * 全部选宽度一致的字符，避免整行抖动。
 */
const CJK_POOL =
  '龘齉爨灪麤彠鑫森淼焱垚犇骉羴鱻麤靐齾龗爩癵驫鸞麣籲'

const LATIN_POOL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'

export interface ScrambleOptions {
  /** 刷新率（Hz），默认 25 */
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
    this.hz = options.hz ?? 25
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
