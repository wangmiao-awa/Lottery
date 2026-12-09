/**
 * 动画曲线（DESIGN.md §9.2、§11）。
 *
 * 核心约束：
 *   · 位置与速度都连续（C1）—— 否则倒转瞬间会有「跳帧」廉价感
 *   · 减速必须在 8–30 Hz 的滴答区间停留够久（≥ 2s），
 *     否则整段最爽的部分一闪而过
 *   · 动画参数**不影响** chosenId（I2）
 */

/** 缓动函数：t ∈ [0,1] → 进度 ∈ [0,1] */
export type Easing = (t: number) => number

export const easings = {
  linear: (t: number): number => t,
  outQuad: (t: number): number => 1 - (1 - t) * (1 - t),
  outCubic: (t: number): number => 1 - Math.pow(1 - t, 3),
  outQuart: (t: number): number => 1 - Math.pow(1 - t, 4),
  outQuint: (t: number): number => 1 - Math.pow(1 - t, 5),
  inOutCubic: (t: number): number =>
    t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2,
  inOutQuad: (t: number): number =>
    t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2,
  outBack: (t: number): number => {
    const c1 = 1.70158
    const c3 = c1 + 1
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2)
  },
} as const

/**
 * 指数减速（C1 连续，且解析可求逆）。
 *
 *   ω(t) = ω₀ · e^(−t/τ)
 *   θ(t) = θ_total · (1 − e^(−t/τ))
 *
 * 由此可得第 k 次跨越槽角的精确时刻：
 *   t_k = −τ · ln(1 − k·α / θ_total)
 *
 * 这比「每帧算一次间隔」精确得多，且不会累积漂移。
 */
export interface DecelCurve {
  readonly thetaTotal: number
  readonly tau: number
  /** 每转过 anglePerTick 度算一次 tick */
  readonly anglePerTick: number
  /**
   * 实际动画时长（ms）。
   *
   * 由「最后一个 tick 时刻 + 尾部衰减」决定，而不是 θ 达到 99.9% 的时刻。
   * 原因：指数曲线永远不到达终点，且当剩余转角小于一个槽角时，
   * 走完最后这一段需要相当长的时间——按 99.9% 截断会导致最后一个
   * tick 落在动画结束之后（视觉上「转完了还在响」）。
   */
  readonly durationMs: number
  /** 全部 tick 时刻（秒，从减速开始计） */
  readonly tickTimes: readonly number[]
  /** 尾部加速开始的剩余转角（度） */
  readonly tailThreshold: number
  /** 尾部衰减时间常数（比主段小，收尾更快） */
  readonly tailTau: number
  /** 尾部开始的时刻（秒） */
  readonly tailStartTime: number
  /** 尾部起始速度（度/秒），与主段末速度相等以保证 C1 连续 */
  readonly tailSpeed0: number
  /** 尾部线性减速时长（秒） */
  readonly tailDuration: number
}

/** 最后一个 tick 之后的尾部衰减时长（秒） */
const TAIL_SEC = 0.45

/**
 * τ 的下限，保证滴答区停留 ≥ 2s。
 *
 * 推导：dwell = t_low − t_high = −τ·ln(8/30) = τ·ln(3.75) ≈ 1.322·τ
 * 要求 dwell ≥ 2 → τ ≥ 2/1.322 ≈ 1.513
 */
export const MIN_TAU_FOR_DWELL = 2 / Math.log(30 / 8)

/**
 * 尾部加速：剩余转角不足 N 个槽角时，改用更强的衰减。
 *
 * 为什么需要：
 *   纯指数曲线下，最后几个槽位的跨越间隔会拉长到 1.1s
 *   （τ=1.6 实测），听感从「哒哒哒」变成「哒……哒……」，节奏断裂；
 *   视觉上也会「几乎不动但还没停」，显得拖沓。
 *
 * 做法：前段用 τ 保证滴答区时长，尾部用 τ/2 快速收尾。
 *   切换点处只改衰减率、不改当前速度，所以速度仍然连续（C1）。
 */
export const TAIL_SLOTS = 4

/**
 * 构建减速曲线。
 *
 * @param thetaTotal   总转角（度）
 * @param anglePerTick 每个槽角（度）
 * @param tau          时间常数（秒）。1.4–1.8 是经验值
 */
export function buildDecelCurve(
  thetaTotal: number,
  anglePerTick: number,
  tau = 1.6,
): DecelCurve {
  if (thetaTotal <= 0) throw new Error('总转角必须大于 0')
  if (anglePerTick <= 0) throw new Error('槽角必须大于 0')
  if (tau <= 0) throw new Error('时间常数必须大于 0')

  const tailTau = tau / 2
  const tailThreshold = Math.min(thetaTotal, TAIL_SLOTS * anglePerTick)
  const mainCovered = thetaTotal - tailThreshold
  const tailStartTime =
    mainCovered <= 0 ? 0 : -tau * Math.log(1 - mainCovered / thetaTotal)

  /*
   * 速度连续（C1）的正确拼接：
   *
   * 主段末速度：v₁ = (θ/τ)·e^(−t₁/τ)
   *            = (θ/τ)·(1 − mainCovered/θ) = (θ − mainCovered)/τ = tailThreshold/τ
   *
   * 尾部若直接用 tailThreshold/tailTau 起速，会变成 v₁·(τ/tailTau) = 2v₁，
   * 速度瞬间翻倍 —— 视觉上是「突然一顿再冲出去」，很廉价。
   *
   * 正确做法：尾部起速必须等于 v₁，即 v(t₁) = tailThreshold/tailTau · e^(−0/…)，
   * 这要求把尾部写成 v = A·e^(−dt/tailTau) 且 A = tailThreshold/τ（不是 /tailTau）。
   * 对应地，尾部覆盖的角度为 A·tailTau·(1 − e^(−dt/tailTau))
   *                              = tailThreshold·(τ/tailTau)·(1 − e^(−dt/tailTau))…
   * 但这样尾部总覆盖大于 tailThreshold，会越过终点。
   *
   * 因此改用「线性减速」做尾部：从 v₁ 匀减速到 0，覆盖恰好 tailThreshold。
   *   减速时间 T = 2·tailThreshold / v₁ = 2·τ
   *   这是 C1 连续（起速与主段一致、终点速度为 0）且恰好走完剩余角度的唯一简单解。
   */
  const tailSpeed0 = tailThreshold / tau
  const tailDuration = tailThreshold > 0 ? (2 * tailThreshold) / tailSpeed0 : 0

  const tickTimes: number[] = []
  for (let k = 1; ; k++) {
    const covered = k * anglePerTick
    if (covered >= thetaTotal) break

    let t: number
    if (covered <= mainCovered) {
      t = -tau * Math.log(1 - covered / thetaTotal)
    } else {
      const remaining = thetaTotal - covered
      // 线性减速：covered = v₁·dt − (v₁/(2T))·dt²，其中 T = tailDuration
      // 解 dt：v₁·dt − (v₁/(2T))·dt² = tailThreshold − remaining
      const s = tailThreshold - remaining // 尾部已覆盖的角度
      // 归一化：令 u = dt/T，则 s = tailThreshold·(2u − u²) → u = 1 − √(1 − s/tailThreshold)
      const ratio = Math.min(1, Math.max(0, s / tailThreshold))
      const u = 1 - Math.sqrt(1 - ratio)
      t = tailStartTime + u * tailDuration
    }
    if (!Number.isFinite(t) || t < 0) break
    tickTimes.push(t)
  }

  const lastTick = tickTimes.length > 0 ? tickTimes[tickTimes.length - 1]! : 0
  const durationMs = (lastTick + TAIL_SEC) * 1000

  return {
    thetaTotal,
    tau,
    anglePerTick,
    durationMs,
    tickTimes,
    tailThreshold,
    tailTau,
    tailStartTime,
    tailSpeed0,
    tailDuration,
  }
}

/** 某时刻已转过的角度（与 buildDecelCurve 的分段一致） */
export function angleAt(curve: DecelCurve, tSec: number): number {
  if (tSec <= 0) return 0
  if (tSec <= curve.tailStartTime) {
    return curve.thetaTotal * (1 - Math.exp(-tSec / curve.tau))
  }
  const mainCovered = curve.thetaTotal - curve.tailThreshold
  const dt = Math.min(tSec - curve.tailStartTime, curve.tailDuration)
  // 线性减速：s = v₁·dt − v₁·dt²/(2T)
  const s = curve.tailSpeed0 * dt - (curve.tailSpeed0 * dt * dt) / (2 * curve.tailDuration)
  return mainCovered + Math.min(s, curve.tailThreshold)
}

/** 某时刻的角速度（度/秒） */
export function speedAt(curve: DecelCurve, tSec: number): number {
  if (tSec <= curve.tailStartTime) {
    return (curve.thetaTotal / curve.tau) * Math.exp(-tSec / curve.tau)
  }
  const dt = Math.min(tSec - curve.tailStartTime, curve.tailDuration)
  // 线性减速：v = v₁·(1 − dt/T)
  return Math.max(0, curve.tailSpeed0 * (1 - dt / curve.tailDuration))
}

/**
 * 某时刻的 tick 频率（Hz）。
 *
 * ⚠️ 关键：用**可见槽位数**算，不是人数。
 *    N=60、3 rev/s 时若用人数会得到 180Hz，直接进超声边缘；
 *    用槽位数 22 得到 66Hz，才是「连成一片的嗡」。
 */
export function tickRateAt(curve: DecelCurve, tSec: number, revPerSec?: number): number {
  const speedDegPerSec = speedAt(curve, tSec)
  void revPerSec
  return speedDegPerSec / curve.anglePerTick
}

/**
 * 减速阶段落在「滴答区」（8–30 Hz）的时长（秒）。
 *
 * 设计要求 ≥ 2s。这是 M3 音频引擎的关键参数。
 *
 * 注意：dwell 只与 τ 有关，与总转角无关：
 *   dwell = τ · ln(30/8) ≈ 1.322 · τ
 * 所以 τ < 1.513 时**数学上不可能**满足 2s 约束。
 * 这也是 MIN_TAU_FOR_DWELL 的由来。
 */
export function dwellInTickZone(curve: DecelCurve): number {
  // tickRate = speed/anglePerTick ∈ [8, 30]
  // speed = (θ/τ)·e^(−t/τ)
  // 解得两个时刻
  const speedFor = (hz: number): number => hz * curve.anglePerTick
  const tFor = (speed: number): number => {
    const ratio = (speed * curve.tau) / curve.thetaTotal
    if (ratio <= 0) return Infinity
    return -curve.tau * Math.log(ratio)
  }
  const tHigh = tFor(speedFor(30))
  const tLow = tFor(speedFor(8))
  if (!Number.isFinite(tHigh) || !Number.isFinite(tLow)) return 0
  return Math.max(0, tLow - tHigh)
}

// ─────────────────────────────────────────────────────────────
// 分阶段时间轴（ProMax）
// ─────────────────────────────────────────────────────────────

export interface PhaseSpec {
  readonly type: string
  readonly dur: number
  readonly from?: number
  readonly to?: number
  readonly ease?: Easing
}

export interface Timeline {
  readonly phases: readonly PhaseSpec[]
  readonly totalMs: number
}

export function buildTimeline(phases: PhaseSpec[]): Timeline {
  let total = 0
  for (const p of phases) total += p.dur
  return { phases, totalMs: total }
}

/**
 * 求时间轴在 t（ms）处的值。
 *
 * 阶段之间首尾相接，保证位置连续；速度连续性由相邻阶段的
 * `to`/`from` 相等 + 缓动函数导数为 0 的端点保证。
 */
export function evaluateTimeline(tl: Timeline, tMs: number): number {
  let acc = 0
  for (const p of tl.phases) {
    if (tMs <= acc + p.dur || p === tl.phases[tl.phases.length - 1]) {
      const local = Math.min(Math.max((tMs - acc) / p.dur, 0), 1)
      const from = p.from ?? 0
      const to = p.to ?? 1
      const ease = p.ease ?? easings.linear
      return from + (to - from) * ease(local)
    }
    acc += p.dur
  }
  return tl.phases[tl.phases.length - 1]?.to ?? 0
}

/**
 * 构建普通模式时间轴。
 *
 * spinning（无限）→ decelerating（指数减速）→ settling
 */
export function buildNormalTimeline(
  cruiseDegPerSec: number,
  thetaTotal: number,
  tau = 1.6,
): Timeline {
  const cruiseMs = Math.max(500, (thetaTotal * 0.35 / cruiseDegPerSec) * 1000)
  const decelMs = -tau * Math.log(0.001) * 1000
  const settleMs = 500

  return buildTimeline([
    { type: 'spinUp', dur: 600, from: 0, to: cruiseDegPerSec, ease: easings.outQuad },
    { type: 'cruise', dur: cruiseMs, from: cruiseDegPerSec, to: cruiseDegPerSec },
    { type: 'decelerating', dur: decelMs, from: cruiseDegPerSec, to: 0, ease: easings.outQuint },
    { type: 'settle', dur: settleMs, from: 0, to: 0 },
  ])
}

/**
 * 构建 ProMax 时间轴（DESIGN.md §11.1）。
 *
 * 假停 → 停顿 → 倒转 → 多转 → 贴线
 */
export function buildPromaxTimeline(): Timeline {
  return buildTimeline([
    { type: 'spinUp', dur: 600, from: 0, to: 1080, ease: easings.outQuad },
    { type: 'cruise', dur: 1800, from: 1080, to: 1080 },
    { type: 'fakeStop', dur: 900, from: 1080, to: 0, ease: easings.outQuint },
    { type: 'hold', dur: 180, from: 0, to: 0 },
    { type: 'reverse', dur: 700, from: 0, to: -432, ease: easings.inOutCubic },
    { type: 'reSpin', dur: 1400, from: -432, to: 0, ease: easings.outQuart },
    { type: 'settle', dur: 500, from: 0, to: 0, ease: easings.outBack },
  ])
}
