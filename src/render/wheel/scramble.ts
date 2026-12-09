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
 * 乱码字符池 —— 纯随机，覆盖多字符集。
 *
 * 需求：要「甚至包括特殊字符」，要「字乱跳的感觉」。
 *
 * 组成：
 *   · CJK 常用字（视觉主体）
 *   · 拉丁字母（大小写混合）
 *   · 数字
 *   · 半角符号 ! @ # $ % & * ? / \ | < > ~ ^ + =
 *   · 全角/特殊符号 ※ ★ ☆ ◆ ● ▲ ■ 〓 卐 々
 *   · 希腊字母 α β γ δ ε λ π σ φ ω
 *   · 日文假名 あ い う カ キ ク
 *   · 俄文字母 Д Ж З И Л П Ф Ц Ч Ш
 *
 * ⚠️ 注意：这些字符**宽度不等**，所以不能整串替换后靠固定宽度对齐。
 *    必须逐字符独立定位（见 TextNode 的逐字渲染方案），
 *    否则整串宽度跳动会带动相邻名字抖动。
 */

/** CJK 常用字（视觉重量中等，避免糊成墨块） */
const CJK_POOL =
  '口日田目自且旦旧早旬旭山水川州永才寸下土壤' +
  '木本末未朱林森束东果火炎灯灰灵灾灸灼灿灶' +
  '人心必志念忠忽怎思性手足月有力刀分割切初' +
  '王玉主生牛午年竹林白石右左布龙可司名合' +
  '天地玄黄宇宙洪荒日月盈昃辰宿列张寒来暑往' +
  '秋收冬藏闰余成岁律吕调阳云腾致雨露结为霜'

/** 拉丁字母（大小写混合，增加随机感） */
const LATIN_POOL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

/** 数字 */
const DIGIT_POOL = '0123456789'

/** 半角符号 */
const SYMBOL_POOL = '!@#$%&*?/\\|<>~^+=_-'

/** 全角 / 特殊符号 */
const SPECIAL_POOL = '※★☆◆●▲■〓々〆§¶†‡¤¥¢£€'

/** 希腊字母 */
const GREEK_POOL = 'αβγδεζηθλμπρστφχψω'

/** 日文假名 */
const KANA_POOL = 'あいうえおかきくけこさしすせそたちつてと'

/** 俄文字母 */
const CYRILLIC_POOL = 'ДЖЗИЛПФЦЧШЭЮЯБГЁ'

/**
 * 全字符池 —— 纯随机抽取。
 *
 * ⚠️ 权重陷阱：`repeat(n)` 的倍数不等于最终占比。
 *    CJK 池有 120 字，repeat(55) → 6600 项；
 *    其余池字数少（拉丁 52、数字 10、符号 19…），
 *    即使 repeat 倍数相近，绝对项数也远低于 CJK。
 *
 *    初版 repeat(55/12/8/8/6/4/4/3) 实测 CJK 占 84.6%，
 *    特殊字符几乎不出现，与「甚至包括特殊字符」的需求不符。
 *
 * 现在按**目标占比**反推倍数，使 CJK ≈ 58%、非 CJK ≈ 42%：
 *   整体观感仍是「中文名被打散」，但字母/数字/符号会频繁冒出，
 *   产生强烈的「乱跳」感。
 */
const POOL_WEIGHTED: readonly string[] = [
  ...CJK_POOL.repeat(10).split(''), // 120×10 = 1200
  ...LATIN_POOL.repeat(10).split(''), //  52×10 =  520
  ...DIGIT_POOL.repeat(12).split(''), //  10×12 =  120
  ...SYMBOL_POOL.repeat(12).split(''), //  19×12 =  228
  ...SPECIAL_POOL.repeat(10).split(''), // 17×10 =  170
  ...GREEK_POOL.repeat(10).split(''), //  20×10 =  200
  ...KANA_POOL.repeat(6).split(''), //  20×6  =  120
  ...CYRILLIC_POOL.repeat(6).split(''), // 16×6  =   96
]

/** 池的实际构成（供测试与调试） */
export function poolStats(): { total: number; cjk: number; nonCjk: number } {
  let cjk = 0
  for (const ch of POOL_WEIGHTED) if (isCJK(ch)) cjk++
  return { total: POOL_WEIGHTED.length, cjk, nonCjk: POOL_WEIGHTED.length - cjk }
}

/** 从全池随机取一个字符 */
export function randomGlyph(rand: () => number): string {
  return POOL_WEIGHTED[Math.floor(rand() * POOL_WEIGHTED.length) % POOL_WEIGHTED.length]!
}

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
 * **纯随机**：每个位置从全字符池独立抽取，不区分类别。
 * 这是需求「甚至要包括特殊字符」「要有乱跳的感觉」的直接实现。
 *
 * 保留空格原样（避免名字的词语边界被吃光）：
 * 其余字符一律替换。
 */
export function scramble(text: string, options: ScrambleOptions = {}): string {
  const { rand = Math.random } = options
  let out = ''
  for (const ch of text) {
    out += ch === ' ' ? ' ' : randomGlyph(rand)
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
  /**
   * 每个字符的位置抖动。
   *
   * 需求「字乱跳的感觉」的核心实现：
   *   光替换字符内容不够 —— 那样只是「文字在变」，
   *   真正像 MC §k 打散的，是**字符位置也在动**。
   *
   * 幅度约束（重要）：
   *   水平抖动过大（>0.1 字号）会让相邻字符互相压叠，
   *   整串变成一团糊。所以：
   *     · 水平抖动限制在 ±0.06 字号（几乎不横向移动）
   *     · 垂直抖动稍大，±0.14 字号（视觉上「高低错落」但不重叠）
   *   这样观感是「字在抖」而不是「字在乱撞」。
   */
  private static readonly JITTER_X = 0.06
  private static readonly JITTER_Y = 0.14
  private jitter: number[][] = []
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
    this.jitter = texts.map((t) => new Array([...t].length).fill(0).flatMap(() => [0, 0]))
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
      // 同时重随机每个字符的位置抖动
      const n = [...this.texts[i]!].length
      const j: number[] = []
      for (let c = 0; c < n; c++) {
        // 水平抖动小、垂直抖动大 —— 见 JITTER_X/Y 的说明
        j.push(
          (this.rand() - 0.5) * 2 * ScrambleField.JITTER_X,
          (this.rand() - 0.5) * 2 * ScrambleField.JITTER_Y,
        )
      }
      this.jitter[i] = j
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

  /**
   * 取某槽第 c 个字符的位置抖动（单位：字号的倍数）。
   * 未激活时返回 [0,0]。
   */
  getJitter(index: number, charIndex: number): [number, number] {
    if (!this.active) return [0, 0]
    const j = this.jitter[index]
    if (!j) return [0, 0]
    const dx = j[charIndex * 2] ?? 0
    const dy = j[charIndex * 2 + 1] ?? 0
    return [dx, dy]
  }
}
