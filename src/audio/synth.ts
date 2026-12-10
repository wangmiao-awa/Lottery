/**
 * 音频合成与调度的**纯数学部分** —— 不依赖 AudioContext，可单元测试。
 *
 * 拆出这一层的原因：
 *   音频代码最怕「只能靠耳朵调」——改了参数听不出来是好是坏。
 *   把包络、交叉淡化、调度时刻这些算成纯函数后，
 *   可以先验证数学正确，再验证听感。
 *
 * 设计依据（DESIGN.md §9）：
 *   · tick 频率 = 转速 × 可见槽位数（不是人数）
 *   · 减速曲线在 8–30Hz 停留 ≥ 2s
 *   · 三段交叉淡化：>30Hz 连续嗡鸣 / 8–30Hz 交叉 / <8Hz 离散
 */

/** 单个 tick 的合成参数 */
export interface TickShape {
  /** 噪声脉冲时长（秒）。2–4ms 才有「咔」的质感 */
  readonly pulseSec: number
  /** 带通中心频率（Hz）。太低变「咚」，太高变「嘶」 */
  readonly centerHz: number
  /** 带通 Q 值。越大越「尖锐」 */
  readonly q: number
  /** 包络衰减时常数（秒） */
  readonly decaySec: number
  /** 峰值增益（0–1） */
  readonly gain: number
  /** 音高抖动范围（比例）。±3% 避免机械感 */
  readonly pitchJitter: number
  /** 增益抖动范围（比例） */
  readonly gainJitter: number
}

/** 默认 tick 参数 */
export const DEFAULT_TICK: TickShape = {
  pulseSec: 0.003,
  centerHz: 1800,
  q: 3.2,
  decaySec: 0.045,
  gain: 0.55,
  pitchJitter: 0.03,
  gainJitter: 0.12,
}

/** 三段音频区域的边界（Hz） */
export const AM_ABOVE_HZ = 30
export const DISCRETE_BELOW_HZ = 8

export type AudioRegion = 'am' | 'crossfade' | 'discrete' | 'silent'

/**
 * 判定当前 tick 率属于哪个区域。
 *
 * 三段的物理依据：
 *   · >30Hz：间隔 <33ms，人耳无法分辨单个事件，听感是「连续嗡鸣」
 *            → 用带通噪声 + 以 tickRate 为频率的幅度调制(AM)
 *   · 8–30Hz：能分辨单个事件但有连续性 → 交叉淡化
 *   · <8Hz：明确可分的事件 → 纯离散点击
 */
export function regionFor(tickHz: number): AudioRegion {
  if (tickHz <= 0) return 'silent'
  if (tickHz > AM_ABOVE_HZ) return 'am'
  if (tickHz >= DISCRETE_BELOW_HZ) return 'crossfade'
  return 'discrete'
}

/**
 * 交叉淡化权重。
 *
 * 返回 { discrete, am }，两者之和恒为 1。
 * 在 8–30Hz 区间从「全离散」平滑过渡到「全 AM」。
 *
 * 用对数插值而非线性 —— 频率感知是接近对数的，
 * 线性插值会在低频段感觉「离散消失得太快」。
 */
export function crossfadeWeights(tickHz: number): { discrete: number; am: number } {
  if (tickHz <= DISCRETE_BELOW_HZ) return { discrete: 1, am: 0 }
  if (tickHz >= AM_ABOVE_HZ) return { discrete: 0, am: 1 }

  // 对数空间的归一化位置
  const lo = Math.log(DISCRETE_BELOW_HZ)
  const hi = Math.log(AM_ABOVE_HZ)
  const t = (Math.log(tickHz) - lo) / (hi - lo)

  // smoothstep：两端导数为 0，过渡更自然
  const s = t * t * (3 - 2 * t)
  return { discrete: 1 - s, am: s }
}

/**
 * 生成 tick 的包络曲线采样点。
 *
 * 用于 Web Audio 的 gain 自动化，也用于测试验证形状。
 *
 * 形状：极短上升（避免咔哒爆音）→ 指数衰减
 *
 * @returns 时间点（秒）与对应增益，成对返回
 */
export function tickEnvelope(
  shape: TickShape,
  totalSec: number,
  points = 32,
): Array<{ t: number; gain: number }> {
  if (totalSec <= 0) throw new Error('时长必须大于 0')
  const out: Array<{ t: number; gain: number }> = []
  // 上升时间取脉冲时长的一半，保证「有起振但不钝」
  const attack = Math.min(shape.pulseSec / 2, totalSec / 4)

  for (let i = 0; i <= points; i++) {
    const t = (i / points) * totalSec
    let g: number
    if (t <= attack) {
      g = t / attack // 线性上升
    } else {
      const dt = t - attack
      g = Math.exp(-dt / shape.decaySec)
    }
    out.push({ t, gain: g * shape.gain })
  }
  return out
}

/**
 * 计算某时刻的实际 tick 参数（含抖动）。
 *
 * 抖动用「确定性伪随机」——由 tick 序号派生，
 * 这样同一个 tick 每次重算得到同样参数，便于测试与复现。
 */
export function tickParams(
  shape: TickShape,
  tickIndex: number,
): { centerHz: number; gain: number } {
  // 简单的整数哈希 → [0,1)
  const hash = (n: number): number => {
    let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b)
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35)
    return ((x ^ (x >>> 16)) >>> 0) / 0x1_0000_0000
  }
  const r1 = hash(tickIndex * 2 + 1)
  const r2 = hash(tickIndex * 2 + 2)

  return {
    centerHz: shape.centerHz * (1 + (r1 - 0.5) * 2 * shape.pitchJitter),
    gain: shape.gain * (1 + (r2 - 0.5) * 2 * shape.gainJitter),
  }
}

// ─────────────────────────────────────────────────────────────
// 前瞻调度
// ─────────────────────────────────────────────────────────────

export interface ScheduledTick {
  /** 在音频时间轴上的绝对时刻（秒） */
  readonly atSec: number
  readonly index: number
  readonly centerHz: number
  readonly gain: number
}

/**
 * 从预计算的 tick 时刻表生成调度项。
 *
 * @param tickTimes 减速曲线的 tick 时刻（相对减速起点，秒）
 * @param startAtSec 减速在音频时间轴上的起点
 * @param shape 合成参数
 * @param windowStart 只生成本窗口内的 tick
 * @param windowEnd
 */
export function planTicks(
  tickTimes: readonly number[],
  startAtSec: number,
  shape: TickShape,
  windowStart = -Infinity,
  windowEnd = Infinity,
): ScheduledTick[] {
  const out: ScheduledTick[] = []
  for (let i = 0; i < tickTimes.length; i++) {
    const at = startAtSec + tickTimes[i]!
    if (at < windowStart || at >= windowEnd) continue
    const p = tickParams(shape, i)
    out.push({ atSec: at, index: i, centerHz: p.centerHz, gain: p.gain })
  }
  return out
}

/**
 * 前瞻调度窗口的推荐参数。
 *
 * 为什么需要前瞻：
 *   `setInterval` / `requestAnimationFrame` 的抖动在 ±15ms 量级，
 *   而 tick 间隔在高速段只有 15ms —— 用它们直接发声必然听到抖动。
 *   Web Audio 的 `start(when)` 是采样级精确的，所以
 *   「提前在 JS 里排好，让音频线程按精确时刻播放」才是正解。
 */
export interface SchedulerConfig {
  /** 每次调度循环的间隔（ms）。25ms 是实践中的平衡点 */
  readonly intervalMs: number
  /** 提前排程的时间（秒）。100ms 足够覆盖主线程卡顿 */
  readonly lookaheadSec: number
}

export const DEFAULT_SCHEDULER: SchedulerConfig = {
  intervalMs: 25,
  lookaheadSec: 0.1,
}

/** 调度窗口：本次应排程的 [from, to) 音频时刻区间 */
export function nextWindow(
  nowSec: number,
  cfg: SchedulerConfig,
): { from: number; to: number } {
  return { from: nowSec, to: nowSec + cfg.lookaheadSec }
}

// ─────────────────────────────────────────────────────────────
// 张力音
// ─────────────────────────────────────────────────────────────

/**
 * 张力音参数：随剩余时间推移，音高与亮度上升。
 *
 * 作用：制造「快要出结果」的心理压力。
 * 不是必需品，但缺了整段会显得平淡。
 */
export interface TensionParams {
  readonly startHz: number
  readonly endHz: number
  readonly filterStartHz: number
  readonly filterEndHz: number
  readonly gain: number
}

export const DEFAULT_TENSION: TensionParams = {
  startHz: 110,
  endHz: 220,
  filterStartHz: 400,
  filterEndHz: 3000,
  gain: 0.08,
}

/**
 * 按进度插值张力音参数。
 *
 * 用指数插值：音高感知是对数的，线性扫频听起来「前慢后快」。
 */
export function tensionAt(
  p: TensionParams,
  progress: number,
): { hz: number; filterHz: number; gain: number } {
  const t = Math.min(1, Math.max(0, progress))
  const exp = (a: number, b: number): number => a * Math.pow(b / a, t)
  return {
    hz: exp(p.startHz, p.endHz),
    filterHz: exp(p.filterStartHz, p.filterEndHz),
    // 增益用平滑上升，不要指数（否则开头完全听不见）
    gain: p.gain * (0.25 + 0.75 * t * t),
  }
}


// ─────────────────────────────────────────────────────────────
// 合成引擎（需要 AudioContext）
// ─────────────────────────────────────────────────────────────

type Ctx = AudioContext

/** 噪声缓冲：复用同一段白噪声，避免每 tick 都生成 */
function makeNoiseBuffer(ctx: Ctx, seconds = 0.1): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds))
  const buf = ctx.createBuffer(1, len, ctx.sampleRate)
  const data = buf.getChannelData(0)
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1
  return buf
}

/**
 * tick 音效引擎。
 *
 * 生命周期：new → ensureStarted()（用户手势内）→ startTicks() → dispose()
 */
export class TickEngine {
  private ctx: Ctx | null = null
  private master: GainNode | null = null
  private noise: AudioBuffer | null = null
  private volume = 0.8
  private muted = false

  private shape: TickShape = DEFAULT_TICK
  private tickTimes: readonly number[] = []
  private startAtSec = 0
  private emitted = 0
  private running = false
  private timer: ReturnType<typeof setInterval> | null = null

  private amSource: AudioBufferSourceNode | null = null
  private amGain: GainNode | null = null

  private tensionOsc: OscillatorNode | null = null
  private tensionFilter: BiquadFilterNode | null = null
  private tensionGain: GainNode | null = null

  /** 必须在用户手势（click）里调用一次 */
  async ensureStarted(): Promise<void> {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') await this.ctx.resume()
      return
    }
    const g = globalThis as unknown as {
      AudioContext?: typeof AudioContext
      webkitAudioContext?: typeof AudioContext
    }
    const Ctor = g.AudioContext ?? g.webkitAudioContext
    if (!Ctor) throw new Error('当前环境不支持 Web Audio')

    const ctx = new Ctor()
    const master = ctx.createGain()
    master.gain.value = this.volume
    master.connect(ctx.destination)

    this.ctx = ctx
    this.master = master
    this.noise = makeNoiseBuffer(ctx)

    if (ctx.state === 'suspended') await ctx.resume()
  }

  setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v))
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume
  }

  setMuted(m: boolean): void {
    this.muted = m
    if (this.master) this.master.gain.value = m ? 0 : this.volume
  }

  get isRunning(): boolean { return this.running }

  /**
   * 开始播放减速段 ticks。
   * @param tickTimes 减速曲线的 tick 时刻（相对起点，秒）
   */
  startTicks(tickTimes: readonly number[], shape: TickShape = DEFAULT_TICK): void {
    if (!this.ctx) throw new Error('引擎未启动，请先调用 ensureStarted()')
    this.stopTicks()
    this.shape = shape
    this.tickTimes = tickTimes
    this.startAtSec = this.ctx.currentTime
    this.emitted = 0
    this.running = true
    this.timer = setInterval(() => this.pump(), DEFAULT_SCHEDULER.intervalMs)
    this.pump()
  }

  /** 前瞻调度：把窗口内的 tick 排到音频时间轴 */
  private pump(): void {
    const ctx = this.ctx
    if (!ctx || !this.running) return
    const { to } = nextWindow(ctx.currentTime, DEFAULT_SCHEDULER)
    while (this.emitted < this.tickTimes.length) {
      const at = this.startAtSec + this.tickTimes[this.emitted]!
      if (at >= to) break
      this.scheduleTick(this.emitted, at)
      this.emitted++
    }
    if (this.emitted >= this.tickTimes.length) this.stopScheduler()
  }

  /** 排一个 tick：噪声脉冲 → 带通 → 包络 → master */
  private scheduleTick(index: number, atSec: number): void {
    const ctx = this.ctx
    const master = this.master
    const noise = this.noise
    if (!ctx || !master || !noise) return

    const p = tickParams(this.shape, index)
    const shape = this.shape

    const src = ctx.createBufferSource()
    src.buffer = noise
    const offset = Math.random() * Math.max(0, noise.duration - shape.pulseSec)
    src.start(atSec, offset)
    src.stop(atSec + shape.pulseSec)

    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = p.centerHz
    bp.Q.value = shape.q

    const env = ctx.createGain()
    const attack = shape.pulseSec / 2
    env.gain.setValueAtTime(0, atSec)
    env.gain.linearRampToValueAtTime(p.gain, atSec + attack)
    env.gain.exponentialRampToValueAtTime(0.0001, atSec + attack + shape.decaySec * 3)

    src.connect(bp)
    bp.connect(env)
    env.connect(master)
  }

  /**
   * 即时单发 tick（前瞻 15ms）。
   *
   * 给「转盘过格时」的离散触发用（如 orbit 方案减速期每次名字变化）。
   * 与 rAF 直接发声的区别：仍走 Web Audio 的 start(when) 精确时刻，
   * 主线程抖动被 15ms 前瞻吸收，不会听到节拍忽快忽慢。
   *
   * 与 startTicks 的区别：无需预先算 tickTimes，
   * 调用方自己掌握节奏（减速曲线由对方驱动）。
   */
  playTickNow(): void {
    const ctx = this.ctx
    const master = this.master
    const noise = this.noise
    if (!ctx || !master || !noise) return

    const at = ctx.currentTime + 0.015
    this.scheduleTick(Math.floor(Math.random() * 0xffff), at)
  }

  /** 高速段：连续嗡鸣（带通噪声 + AM） */
  startAm(hz: number): void {
    const ctx = this.ctx
    const master = this.master
    const noise = this.noise
    if (!ctx || !master || !noise) return
    this.stopAm()

    const src = ctx.createBufferSource()
    src.buffer = noise
    src.loop = true

    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = this.shape.centerHz
    bp.Q.value = 1.2

    const g = ctx.createGain()
    g.gain.value = 0

    const lfo = ctx.createOscillator()
    lfo.type = 'sine'
    lfo.frequency.value = Math.min(hz, 200)
    const lfoDepth = ctx.createGain()
    lfoDepth.gain.value = this.shape.gain * 0.5
    lfo.connect(lfoDepth)
    lfoDepth.connect(g.gain)

    src.connect(bp)
    bp.connect(g)
    g.connect(master)
    src.start()
    lfo.start()

    g.gain.setValueAtTime(0, ctx.currentTime)
    g.gain.linearRampToValueAtTime(this.shape.gain * 0.5, ctx.currentTime + 0.05)
    this.amSource = src
    this.amGain = g
  }

  stopAm(): void {
    const ctx = this.ctx
    if (!ctx) return
    const g = this.amGain
    if (g) {
      try {
        const now = ctx.currentTime
        g.gain.cancelScheduledValues(now)
        g.gain.setValueAtTime(g.gain.value, now)
        g.gain.linearRampToValueAtTime(0, now + 0.05)
      } catch { /* 忽略 */ }
    }
    try { this.amSource?.stop(ctx.currentTime + 0.06) } catch { /* 已停止 */ }
    this.amSource = null
    this.amGain = null
  }

  startTension(params: TensionParams = DEFAULT_TENSION): void {
    const ctx = this.ctx
    const master = this.master
    if (!ctx || !master) return
    this.stopTension()

    const osc = ctx.createOscillator()
    osc.type = 'sawtooth'
    osc.frequency.value = params.startHz

    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = params.filterStartHz
    filter.Q.value = 6

    const g = ctx.createGain()
    g.gain.value = 0
    g.gain.linearRampToValueAtTime(params.gain * 0.25, ctx.currentTime + 0.3)

    osc.connect(filter)
    filter.connect(g)
    g.connect(master)
    osc.start()

    this.tensionOsc = osc
    this.tensionFilter = filter
    this.tensionGain = g
  }

  updateTension(progress: number, params: TensionParams = DEFAULT_TENSION): void {
    const ctx = this.ctx
    if (!ctx || !this.tensionOsc || !this.tensionFilter || !this.tensionGain) return
    const v = tensionAt(params, progress)
    const now = ctx.currentTime
    this.tensionOsc.frequency.setTargetAtTime(v.hz, now, 0.05)
    this.tensionFilter.frequency.setTargetAtTime(v.filterHz, now, 0.05)
    this.tensionGain.gain.setTargetAtTime(v.gain, now, 0.08)
  }

  stopTension(hard = true): void {
    const ctx = this.ctx
    if (!ctx) return
    const osc = this.tensionOsc
    const g = this.tensionGain
    if (osc && g) {
      try {
        const now = ctx.currentTime
        g.gain.cancelScheduledValues(now)
        g.gain.setValueAtTime(g.gain.value, now)
        g.gain.linearRampToValueAtTime(0, now + (hard ? 0.02 : 0.3))
        osc.stop(now + (hard ? 0.04 : 0.35))
      } catch { /* 忽略 */ }
    }
    this.tensionOsc = null
    this.tensionFilter = null
    this.tensionGain = null
  }

  /** 结束音：冲击 + 混响尾巴 */
  playEnd(kind: 'settle' | 'celebrate' = 'settle'): void {
    const ctx = this.ctx
    const master = this.master
    if (!ctx || !master) return
    const now = ctx.currentTime

    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(kind === 'celebrate' ? 180 : 130, now)
    osc.frequency.exponentialRampToValueAtTime(45, now + 0.28)

    const g = ctx.createGain()
    g.gain.setValueAtTime(0, now)
    g.gain.linearRampToValueAtTime(kind === 'celebrate' ? 0.9 : 0.65, now + 0.01)
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.7)

    osc.connect(g)
    g.connect(master)
    osc.start(now)
    osc.stop(now + 0.75)

    if (kind === 'celebrate') {
      const notes = [523.25, 659.25, 783.99, 1046.5]
      notes.forEach((hz, i) => {
        const t = now + 0.12 + i * 0.1
        const o = ctx.createOscillator()
        o.type = 'triangle'
        o.frequency.value = hz
        const og = ctx.createGain()
        og.gain.setValueAtTime(0, t)
        og.gain.linearRampToValueAtTime(0.22, t + 0.02)
        og.gain.exponentialRampToValueAtTime(0.0001, t + 0.5)
        o.connect(og)
        og.connect(master)
        o.start(t)
        o.stop(t + 0.55)
      })
    }
  }

  private stopScheduler(): void {
    if (this.timer !== null) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  stopTicks(): void {
    this.running = false
    this.stopScheduler()
    this.stopAm()
    this.stopTension()
  }

  dispose(): void {
    this.stopTicks()
    try { void this.ctx?.close() } catch { /* 忽略 */ }
    this.ctx = null
    this.master = null
    this.noise = null
  }
}
