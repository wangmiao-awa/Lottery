/**
 * 抽奖状态机 —— 纯 TS，无 UI 依赖，可完整单测。
 *
 * 状态流转（DESIGN.md §10.1）：
 *
 *   idle ──START──> spinning ──STOP──> decelerating ──> settling ──> revealed
 *     ▲                                                                    │
 *     └──────────────────── CONFIRM / DISMISS ─────────────────────────────┘
 *
 * ProMax 分支（STOP 时展开为子阶段）：
 *   spinning ──STOP──> fakeStop ──> hold ──> reverse ──> reSpin ──> settling
 *
 * 关键不变量（I2）：状态机**不决定中奖者**。
 * 中奖者在 START 时由领域层算出并存入 context，之后所有状态只是演出。
 */

import type { DrawRecord, Mode, Person } from '../domain/types.ts'

export type MachineState =
  | 'idle'
  | 'spinning'
  | 'fakeStop'
  | 'hold'
  | 'reverse'
  | 'reSpin'
  | 'decelerating'
  | 'settling'
  | 'revealed'
  | 'celebrating'

export type MachineEvent =
  | { readonly type: 'START' }
  | { readonly type: 'STOP' }
  | { readonly type: 'SKIP' }
  | { readonly type: 'PHASE_END'; readonly phase: MachineState }
  | { readonly type: 'SETTLED' }
  | { readonly type: 'CONFIRM' }
  | { readonly type: 'DISMISS' }
  | { readonly type: 'RESET' }

export interface MachineContext {
  readonly state: MachineState
  /** 本次抽取的记录。idle 时为 null */
  readonly record: DrawRecord | null
  readonly winner: Person | null
  readonly mode: Mode
  readonly epoch: number
  readonly promax: boolean
  readonly celebrate: boolean
  /** 已跳过动画（ESC）。用于让渲染层直接补间到末态 */
  readonly skipped: boolean
  /** 上一次错误信息（用于 UI 提示），成功时为 null */
  readonly error: string | null
}

export function initialContext(overrides: Partial<MachineContext> = {}): MachineContext {
  return {
    state: 'idle',
    record: null,
    winner: null,
    mode: 'single',
    epoch: 0,
    promax: false,
    celebrate: true,
    skipped: false,
    error: null,
    ...overrides,
  }
}

/** 状态机动作的副作用描述。由调用方执行（领域层抽取、落盘等）。 */
export type MachineEffect =
  | { readonly type: 'DRAW' }
  | { readonly type: 'PERSIST_PENDING' }
  | { readonly type: 'PERSIST_CONFIRMED' }
  | { readonly type: 'PLAY_SETTLE' }
  | { readonly type: 'PLAY_CELEBRATE' }
  | { readonly type: 'NOTIFY_ERROR'; readonly message: string }

export interface TransitionResult {
  readonly context: MachineContext
  readonly effects: readonly MachineEffect[]
}

/** 该状态是否属于「转盘在动」 */
export function isAnimating(state: MachineState): boolean {
  return (
    state === 'spinning' ||
    state === 'fakeStop' ||
    state === 'hold' ||
    state === 'reverse' ||
    state === 'reSpin' ||
    state === 'decelerating' ||
    state === 'settling'
  )
}

/** 该状态是否已产生结果 */
export function hasResult(state: MachineState): boolean {
  return state === 'revealed' || state === 'celebrating'
}

/**
 * 状态转换。
 *
 * 非法转换返回原 context + 一条错误 effect，绝不抛异常——
 * 现场程序不能因为一次误触而崩溃。
 */
export function transition(
  ctx: MachineContext,
  event: MachineEvent,
): TransitionResult {
  const effects: MachineEffect[] = []
  const fail = (message: string): TransitionResult => ({
    context: { ...ctx, error: message },
    effects: [{ type: 'NOTIFY_ERROR', message }],
  })

  switch (event.type) {
    case 'START': {
      if (ctx.state !== 'idle') {
        return fail(`当前状态 ${ctx.state} 不能开始抽奖`)
      }
      // 抽取由调用方在 DRAW effect 中完成，结果回填到 context
      return {
        context: { ...ctx, state: 'spinning', skipped: false, error: null },
        effects: [{ type: 'DRAW' }],
      }
    }

    case 'STOP': {
      if (ctx.state !== 'spinning') {
        return fail(`当前状态 ${ctx.state} 不能停止`)
      }
      // ProMax：先假停，走完整的戏剧化分支
      if (ctx.promax) {
        return {
          context: { ...ctx, state: 'fakeStop', error: null },
          effects: [],
        }
      }
      return {
        context: { ...ctx, state: 'decelerating', error: null },
        effects: [],
      }
    }

    case 'PHASE_END': {
      // ProMax 子阶段推进
      const next = nextPromaxPhase(ctx.state, event.phase)
      if (next) {
        return { context: { ...ctx, state: next, error: null }, effects: [] }
      }
      // 普通减速结束 → 进入 settling
      if (ctx.state === 'decelerating' && event.phase === 'decelerating') {
        return { context: { ...ctx, state: 'settling', error: null }, effects: [] }
      }
      return fail(`状态 ${ctx.state} 不等待阶段 ${event.phase} 结束`)
    }

    case 'SKIP': {
      if (!isAnimating(ctx.state)) {
        return fail(`当前状态 ${ctx.state} 无需跳过`)
      }
      // 跳过只影响演出，结果不变（I2）
      return {
        context: { ...ctx, state: 'settling', skipped: true, error: null },
        effects: [],
      }
    }

    case 'SETTLED': {
      if (ctx.state !== 'settling') {
        return fail(`当前状态 ${ctx.state} 不能结算`)
      }
      // 喜报开启 → 先庆祝；否则直接揭示
      if (ctx.celebrate) {
        return {
          context: { ...ctx, state: 'celebrating', error: null },
          effects: [{ type: 'PLAY_CELEBRATE' }],
        }
      }
      return {
        context: { ...ctx, state: 'revealed', error: null },
        effects: [{ type: 'PLAY_SETTLE' }],
      }
    }

    case 'CONFIRM': {
      if (ctx.state !== 'revealed' && ctx.state !== 'celebrating') {
        return fail(`当前状态 ${ctx.state} 不能确认`)
      }
      // 单次模式无状态，无需确认落盘；窗口/永久需确认标记
      const needsConfirm = ctx.mode !== 'single'
      return {
        context: { ...ctx, state: 'idle', skipped: false, error: null },
        effects: needsConfirm ? [{ type: 'PERSIST_CONFIRMED' }] : [],
      }
    }

    case 'DISMISS': {
      if (!hasResult(ctx.state)) {
        return fail(`当前状态 ${ctx.state} 没有可关闭的结果`)
      }
      return {
        context: { ...ctx, state: 'idle', skipped: false, error: null },
        effects: [],
      }
    }

    case 'RESET': {
      // 任何状态都允许硬复位（现场兜底）
      return {
        context: {
          ...initialContext({
            mode: ctx.mode,
            epoch: ctx.epoch,
            promax: ctx.promax,
            celebrate: ctx.celebrate,
          }),
        },
        effects: [],
      }
    }
  }
}

/** ProMax 子阶段推进表 */
function nextPromaxPhase(
  current: MachineState,
  ended: MachineState,
): MachineState | null {
  if (current !== ended) return null
  switch (current) {
    case 'fakeStop':
      return 'hold'
    case 'hold':
      return 'reverse'
    case 'reverse':
      return 'reSpin'
    case 'reSpin':
      return 'settling'
    default:
      return null
  }
}
