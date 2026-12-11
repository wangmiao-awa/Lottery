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

test('a single uniform three-way roll assigns one outcome to each ProMax variant', () => {
  for (const [roll, variant] of ['glide', 'edge', 'dash'].entries()) {
    const limits: number[] = []
    const plan = planPromaxOrbit(295.4, 1120, 22, (limit) => {
      limits.push(limit)
      return limits.length === 1 ? roll : 0
    })
    assert.equal(limits[0], 3)
    assert.equal(plan.variant, variant)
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
