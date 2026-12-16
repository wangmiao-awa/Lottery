import assert from 'node:assert/strict'
import test from 'node:test'
import { planOrbitBrake, planOrbitSkip, planPromaxOrbit, sampleOrbitPhases } from '../src/render/wheel/promax.ts'
import { pointerSlot } from '../src/render/wheel/geometry.ts'

function choose(...values: number[]) {
  return (limit: number) => {
    const value = values.shift()!
    assert.ok(value >= 0 && value < limit, `choice ${value} outside [0, ${limit})`)
    return value
  }
}

test('ProMax glides one or two slots in either direction after ordinary braking', () => {
  const slots = 22
  const segment = 360 / slots
  for (const step of [0, 1]) {
    for (const direction of [0, 1]) {
      const plan = planPromaxOrbit(295.4, 1120, slots, choose(0, step, direction))
      const [brake, pause, glide] = plan.phases
      const distance = (step + 1) * segment * (direction === 0 ? -1 : 1)
      assert.equal(plan.variant, 'glide')
      assert.deepEqual(brake, planOrbitBrake(295.4, 1120, -distance))
      assert.equal(pointerSlot(brake.to, segment, slots), plan.decoySlot)
      assert.equal(pause!.from, brake.to)
      assert.equal(pause!.from, pause!.to)
      assert.equal(glide!.from, pause!.to)
      assert.ok(Math.abs(glide!.to - glide!.from - distance) < 1e-9)
      assert.equal(pointerSlot(glide!.to, segment, slots), 0)
      const start = brake.duration + pause!.duration
      const end = start + glide!.duration
      assert.ok(Math.abs(sampleOrbitPhases(plan.phases, start + 1).angle - glide!.from) < 0.00001)
      assert.ok(Math.abs(sampleOrbitPhases(plan.phases, end - 1).angle - glide!.to) < 0.00001)
    }
  }
})

test('ProMax holds the same edge angle for one to two seconds before revealing', () => {
  for (const side of [0, 1]) {
    for (const delay of [0, 1000]) {
      const segment = 360 / 22
      const plan = planPromaxOrbit(295.4, 1120, 22, choose(1, side, delay))
      const [brake, hold] = plan.phases
      assert.equal(plan.variant, 'edge')
      assert.equal(plan.decoySlot, null)
      assert.equal(plan.hideNamesAt, brake.duration - 1000)
      assert.equal(hold!.duration, 1000 + delay)
      const offset = brake.to - Math.round(brake.to / 360) * 360
      assert.ok(Math.abs(offset - (side === 0 ? -0.49 : 0.49) * segment) < 1e-9)
      assert.equal(pointerSlot(brake.to, segment, 22), 0)
      const reveal = brake.duration + hold!.duration
      assert.deepEqual(sampleOrbitPhases(plan.phases, reveal - 1), { angle: brake.to, phase: 'edgeHold', done: false })
      assert.deepEqual(sampleOrbitPhases(plan.phases, reveal), { angle: brake.to, phase: 'edgeHold', done: true })
    }
  }
})

test('ProMax moves half to nearly a full turn at a readable speed after a fake stop', () => {
  for (const slots of [2, 3, 21, 22]) {
    const segment = 360 / slots
    const minimumSteps = Math.ceil(slots / 2)
    for (let steps = minimumSteps; steps < slots; steps++) {
      const plan = planPromaxOrbit(295.4, 1120, slots, choose(2, steps - minimumSteps))
      const [brake, pause, dash, hold] = plan.phases
      assert.equal(plan.variant, 'dash')
      assert.deepEqual(brake, planOrbitBrake(295.4, 1120, -steps * segment))
      assert.equal(plan.decoySlot, steps)
      assert.equal(pointerSlot(pause!.to, segment, slots), steps)
      assert.equal(pointerSlot(dash!.to, segment, slots), 0)
      const travel = dash!.to - dash!.from
      assert.ok(travel >= 180 - 1e-9 && travel < 360)
      const start = brake.duration + pause!.duration
      const peakTime = start + dash!.duration / 3
      const before = sampleOrbitPhases(plan.phases, peakTime - 1).angle
      const after = sampleOrbitPhases(plan.phases, peakTime + 1).angle
      assert.ok((after - before) * 500 <= 160)
      assert.equal(hold!.duration, 500)
      const arrival = start + dash!.duration
      const resting = { angle: dash!.to, phase: 'dashHold', done: false }
      assert.deepEqual(sampleOrbitPhases(plan.phases, arrival), resting)
      assert.deepEqual(sampleOrbitPhases(plan.phases, arrival + 499), resting)
      assert.deepEqual(sampleOrbitPhases(plan.phases, arrival + 500), { ...resting, done: true })
    }
  }
})

test('a single uniform roll assigns one outcome to each ProMax variant', () => {
  for (const [roll, variant] of ['glide', 'edge', 'dash', 'normal', 'loop', 'swap', 'pointer'].entries()) {
    const limits: number[] = []
    const plan = planPromaxOrbit(295.4, 1120, 22, (limit) => {
      limits.push(limit)
      return limits.length === 1 ? roll : 0
    })
    assert.equal(limits[0], 7)
    assert.equal(plan.variant, variant)
  }
})

test('each ProMax round draws all seven effects without replacement and can change order', () => {
  type Variant = ReturnType<typeof planPromaxOrbit>['variant']
  const recent: Variant[] = []
  const played: Variant[] = []
  for (let round = 0; round < 22; round++) {
    const variant = planPromaxOrbit(295.4, 1120, 22, limit => round < 7 ? 0 : limit - 1, recent).variant
    /*
     * 一轮七次之内不重复（硬约束）。
     * 跨轮首尾允许相邻重复：整轮播完就重新洗牌，
     * 新一轮第一次仍可能是刚播过的那种。
     */
    const roundStart = Math.floor(round / 7) * 7
    assert.ok(!played.slice(roundStart, round).includes(variant))
    /*
     * 与生产代码一致：recent 只保留最近一轮的七种，
     * 满了就整体丢弃重新开始，否则 unused 永远为空。
     */
    /* 与生产代码一致：整轮播完就清空重新洗牌。 */
    if (recent.length >= 7) recent.length = 0
    recent.push(variant)
    played.push(variant)
  }
  /*
   * 一轮内七种各一次、顺序随机；每轮都重新洗牌，
   * 所以第二轮不等于第一轮（固定顺序时会相等）。
   */
  assert.equal(new Set(played.slice(0, 7)).size, 7)
  assert.equal(new Set(played.slice(7, 14)).size, 7)
  assert.notDeepEqual(played.slice(7, 14), played.slice(0, 7))
})

test('ProMax can use the normal brake without a pause or decoy', () => {
  const plan = planPromaxOrbit(295.4, 1120, 22, choose(3))
  assert.deepEqual(plan.phases, [planOrbitBrake(295.4, 1120)])
  assert.equal(plan.decoySlot, null)
})

test('ProMax full turn preserves the slot from its first stop', () => {
  const plan = planPromaxOrbit(295.4, 1120, 22, choose(4))
  const [brake, pause, loop] = plan.phases
  assert.equal(plan.decoySlot, null)
  assert.equal(pause!.to, brake.to)
  assert.equal(loop!.from, brake.to)
  assert.equal(loop!.to - loop!.from, 360)
  assert.equal(pointerSlot(loop!.to, 360 / 22, 22), pointerSlot(pause!.to, 360 / 22, 22))
})

test('ProMax swaps the name after a fake stop with the wheel held in place', () => {
  const plan = planPromaxOrbit(295.4, 1120, 22, choose(5))
  const [brake, pause, fadeOut, fadeIn] = plan.phases
  assert.equal(plan.decoySlot, 0)
  assert.ok(pause!.duration >= 500)
  assert.equal(fadeOut!.name, 'replaceOut')
  assert.equal(fadeIn!.name, 'replaceIn')
  for (const phase of [fadeOut!, fadeIn!]) {
    assert.equal(phase.from, brake.to)
    assert.equal(phase.to, brake.to)
  }
})

test('ProMax holds for the special pointer at the side of the wheel', () => {
  const plan = planPromaxOrbit(295.4, 1120, 22, choose(6))
  const [brake, pointer] = plan.phases
  assert.equal(plan.decoySlot, null)
  assert.equal(brake.to % 360, 100)
  assert.equal(pointer!.name, 'pointer')
  assert.equal(pointer!.to, brake.to)
  assert.notEqual(pointerSlot(pointer!.to, 360 / 22, 22), 0)
})

test('多抽的特殊指针分支在原位强调，不转向单抽的侧边落点', () => {
  for (const count of [2, 3]) {
    for (const slots of [3, 12, 21, 22]) {
      const plan = planPromaxOrbit(245, 920, slots, choose(6), [], 1800, count)
      assert.equal(plan.variant, 'pointer')
      assert.equal(plan.phases[0].duration, 1800)
      assert.equal(plan.phases[0].to % 360, 0)
      assert.equal(plan.phases.at(-1)!.to, plan.phases[0].to)
    }
  }
})

test('skip lands on the winner slot, including reduced motion', () => {
  for (const angle of [0, 5, 179, 181, 359, 1080, 1441.2]) {
    const phases = planOrbitSkip(angle)
    assert.equal(sampleOrbitPhases(phases, 0).angle, angle)
    const end = sampleOrbitPhases(phases, 150)
    assert.equal(end.done, true)
    assert.equal(pointerSlot(end.angle, 360 / 22, 22), 0)
    assert.ok(Math.abs(end.angle - angle) <= 180)
    assert.deepEqual(sampleOrbitPhases(planOrbitSkip(angle, 0), 0), end)
  }
})
