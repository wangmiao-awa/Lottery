import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  hasResult,
  initialContext,
  isAnimating,
  transition,
  type MachineContext,
} from '../src/app/machine.ts'
import type { Person } from '../src/domain/types.ts'

const fakePerson: Person = {
  id: 'p000',
  name: '测试',
  weight: 1,
  enabled: true,
  drawnInEpoch: null,
  windowDrawn: false,
  totalDrawn: 0,
  lastDrawnAt: null,
}

/**
 * 把 context 推到指定状态（走合法路径）。
 *
 * 注意：decelerating 之后必须先 PHASE_END 才能 SETTLED，
 * 所以这里用完整序列而不是简化事件列表。
 */
function drive(
  ctx: MachineContext,
  ...steps: Array<'START' | 'STOP' | 'PHASE_END' | 'SETTLED' | 'CONFIRM'>
): MachineContext {
  let cur = ctx
  for (const step of steps) {
    const ev =
      step === 'PHASE_END'
        ? ({ type: 'PHASE_END', phase: cur.state } as const)
        : ({ type: step } as const)
    cur = transition(cur, ev).context
  }
  return cur
}

test('初始状态为 idle', () => {
  const ctx = initialContext()
  assert.equal(ctx.state, 'idle')
  assert.equal(ctx.record, null)
  assert.equal(ctx.error, null)
})

test('idle --START--> spinning，并发出 DRAW effect', () => {
  const { context, effects } = transition(initialContext(), { type: 'START' })
  assert.equal(context.state, 'spinning')
  assert.deepEqual(effects, [{ type: 'DRAW' }])
})

test('非 idle 状态不能 START', () => {
  const spinning = transition(initialContext(), { type: 'START' }).context
  const { context, effects } = transition(spinning, { type: 'START' })
  assert.equal(context.state, 'spinning', '状态不应改变')
  assert.ok(context.error)
  assert.equal(effects[0]!.type, 'NOTIFY_ERROR')
})

test('普通模式：spinning --STOP--> decelerating', () => {
  const ctx = drive(initialContext({ promax: false }), 'START')
  const { context } = transition(ctx, { type: 'STOP' })
  assert.equal(context.state, 'decelerating')
})

test('ProMax 模式：spinning --STOP--> fakeStop', () => {
  const ctx = drive(initialContext({ promax: true }), 'START')
  const { context } = transition(ctx, { type: 'STOP' })
  assert.equal(context.state, 'fakeStop')
})

test('ProMax 完整链路：fakeStop → hold → reverse → reSpin → settling', () => {
  let ctx = drive(initialContext({ promax: true }), 'START')
  ctx = transition(ctx, { type: 'STOP' }).context
  assert.equal(ctx.state, 'fakeStop')

  const chain: Array<[string, string]> = [
    ['fakeStop', 'hold'],
    ['hold', 'reverse'],
    ['reverse', 'reSpin'],
    ['reSpin', 'settling'],
  ]
  for (const [from, to] of chain) {
    const r = transition(ctx, { type: 'PHASE_END', phase: from as never })
    assert.equal(r.context.state, to, `${from} → ${to}`)
    ctx = r.context
  }
})

test('普通模式：decelerating --PHASE_END--> settling', () => {
  let ctx = drive(initialContext({ promax: false }), 'START')
  ctx = transition(ctx, { type: 'STOP' }).context
  const { context } = transition(ctx, { type: 'PHASE_END', phase: 'decelerating' })
  assert.equal(context.state, 'settling')
})

test('settling --SETTLED--> revealed（喜报关闭）', () => {
  let ctx = drive(initialContext({ celebrate: false }), 'START')
  ctx = transition(ctx, { type: 'STOP' }).context
  ctx = transition(ctx, { type: 'PHASE_END', phase: 'decelerating' }).context
  const { context, effects } = transition(ctx, { type: 'SETTLED' })
  assert.equal(context.state, 'revealed')
  assert.deepEqual(effects, [{ type: 'PLAY_SETTLE' }])
})

test('settling --SETTLED--> celebrating（喜报开启）', () => {
  let ctx = drive(initialContext({ celebrate: true }), 'START')
  ctx = transition(ctx, { type: 'STOP' }).context
  ctx = transition(ctx, { type: 'PHASE_END', phase: 'decelerating' }).context
  const { context, effects } = transition(ctx, { type: 'SETTLED' })
  assert.equal(context.state, 'celebrating')
  assert.deepEqual(effects, [{ type: 'PLAY_CELEBRATE' }])
})

test('单次模式 CONFIRM 不需要落盘', () => {
  const ctx = drive(
    initialContext({ mode: 'single', celebrate: false }),
    'START', 'STOP', 'PHASE_END', 'SETTLED',
  )
  const { context, effects } = transition(ctx, { type: 'CONFIRM' })
  assert.equal(context.state, 'idle')
  assert.equal(effects.length, 0, '单次模式无状态，不应触发 PERSIST_CONFIRMED')
})

test('窗口模式 CONFIRM 需要落盘', () => {
  const ctx = drive(
    initialContext({ mode: 'window', celebrate: false }),
    'START', 'STOP', 'PHASE_END', 'SETTLED',
  )
  const { context, effects } = transition(ctx, { type: 'CONFIRM' })
  assert.equal(context.state, 'idle')
  assert.deepEqual(effects, [{ type: 'PERSIST_CONFIRMED' }])
})

test('永久模式 CONFIRM 需要落盘', () => {
  const ctx = drive(
    initialContext({ mode: 'permanent', celebrate: false }),
    'START', 'STOP', 'PHASE_END', 'SETTLED',
  )
  const { effects } = transition(ctx, { type: 'CONFIRM' })
  assert.deepEqual(effects, [{ type: 'PERSIST_CONFIRMED' }])
})

test('SKIP：任意动画中状态都可跳过到 settling', () => {
  for (const state of ['spinning', 'decelerating', 'fakeStop', 'hold', 'reverse', 'reSpin'] as const) {
    const ctx = { ...initialContext(), state }
    const r = transition(ctx, { type: 'SKIP' })
    assert.equal(r.context.state, 'settling', `从 ${state} 跳过`)
    assert.equal(r.context.skipped, true)
  }
})

test('SKIP：非动画状态被拒绝', () => {
  for (const state of ['idle', 'revealed', 'celebrating'] as const) {
    const ctx = { ...initialContext(), state }
    const r = transition(ctx, { type: 'SKIP' })
    assert.equal(r.context.state, state, `${state} 不应被跳过`)
    assert.ok(r.context.error)
  }
})

test('SKIP 不改变结果（I2 不变量）', () => {
  const base = initialContext({ mode: 'permanent' })
  const withRecord: MachineContext = {
    ...base,
    state: 'spinning',
    winner: fakePerson,
    record: { chosenId: 'p000' } as never,
  }
  const skipped = transition(withRecord, { type: 'SKIP' }).context
  assert.equal(skipped.winner?.id, 'p000', '跳过不应改变中奖者')
  assert.equal(skipped.record?.chosenId, 'p000')
})

test('DISMISS：只有有结果的状态可关闭', () => {
  for (const state of ['revealed', 'celebrating'] as const) {
    const r = transition({ ...initialContext(), state }, { type: 'DISMISS' })
    assert.equal(r.context.state, 'idle')
  }
  const bad = transition(initialContext(), { type: 'DISMISS' })
  assert.equal(bad.context.state, 'idle')
  assert.ok(bad.context.error)
})

test('RESET：任何状态都能硬复位，且保留配置', () => {
  const ctx: MachineContext = {
    ...initialContext({ mode: 'permanent', epoch: 3, promax: true, celebrate: false }),
    state: 'reverse',
    winner: fakePerson,
  }
  const r = transition(ctx, { type: 'RESET' })
  assert.equal(r.context.state, 'idle')
  assert.equal(r.context.winner, null)
  assert.equal(r.context.record, null)
  assert.equal(r.context.mode, 'permanent', '应保留模式')
  assert.equal(r.context.epoch, 3, '应保留轮次')
  assert.equal(r.context.promax, true, '应保留 ProMax')
})

test('STOP 在非 spinning 状态被拒绝', () => {
  for (const state of ['idle', 'decelerating', 'settling', 'revealed'] as const) {
    const r = transition({ ...initialContext(), state }, { type: 'STOP' })
    assert.equal(r.context.state, state)
    assert.ok(r.context.error, `${state} 下的 STOP 应报错`)
  }
})

test('isAnimating 覆盖全部动画状态', () => {
  const animating = ['spinning', 'fakeStop', 'hold', 'reverse', 'reSpin', 'decelerating', 'settling'] as const
  const static_ = ['idle', 'revealed', 'celebrating'] as const
  for (const s of animating) assert.equal(isAnimating(s), true, s)
  for (const s of static_) assert.equal(isAnimating(s), false, s)
})

test('hasResult 判定正确', () => {
  assert.equal(hasResult('revealed'), true)
  assert.equal(hasResult('celebrating'), true)
  assert.equal(hasResult('idle'), false)
  assert.equal(hasResult('spinning'), false)
})

test('完整一轮：idle → ... → idle', () => {
  let ctx = initialContext({ mode: 'window', celebrate: true })
  const seq = [
    { type: 'START' as const },
    { type: 'STOP' as const },
    { type: 'PHASE_END' as const, phase: 'decelerating' as const },
    { type: 'SETTLED' as const },
    { type: 'CONFIRM' as const },
  ]
  for (const ev of seq) {
    const r = transition(ctx, ev)
    assert.ok(!r.context.error || r.context.error === null, `事件 ${ev.type} 不应报错: ${r.context.error}`)
    ctx = r.context
  }
  assert.equal(ctx.state, 'idle')
})

test('非法转换不抛异常（现场不能崩）', () => {
  const states = ['idle', 'spinning', 'fakeStop', 'hold', 'reverse', 'reSpin', 'decelerating', 'settling', 'revealed', 'celebrating'] as const
  const events = ['START', 'STOP', 'SKIP', 'SETTLED', 'CONFIRM', 'DISMISS', 'RESET'] as const
  for (const s of states) {
    for (const e of events) {
      assert.doesNotThrow(() => {
        transition({ ...initialContext(), state: s }, { type: e } as never)
      }, `${s} + ${e} 不应抛异常`)
    }
  }
})
