import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  angleAt,
  buildDecelCurve,
  dwellInTickZone,
  easings,
  MIN_TAU_FOR_DWELL,
  speedAt,
  tickRateAt,
} from '../src/render/wheel/motion.ts'

test('缓动函数：端点正确且单调', () => {
  const names = ['linear', 'outQuad', 'outCubic', 'outQuart', 'outQuint', 'inOutCubic', 'inOutQuad'] as const
  for (const name of names) {
    const f = easings[name]
    assert.ok(Math.abs(f(0) - 0) < 1e-9, `${name}(0) 应为 0，实得 ${f(0)}`)
    assert.ok(Math.abs(f(1) - 1) < 1e-9, `${name}(1) 应为 1，实得 ${f(1)}`)
    let prev = -Infinity
    for (let i = 0; i <= 100; i++) {
      const v = f(i / 100)
      assert.ok(v >= prev - 1e-9, `${name} 在 ${i / 100} 处不单调`)
      prev = v
    }
  }
})

test('outBack 端点正确（有回弹但收敛）', () => {
  assert.ok(Math.abs(easings.outBack(0)) < 1e-9)
  assert.ok(Math.abs(easings.outBack(1) - 1) < 1e-9)
})

test('buildDecelCurve：tick 时刻严格递增且都在总时长内', () => {
  const curve = buildDecelCurve(1440, 16.36)
  assert.ok(curve.tickTimes.length > 50, `tick 数 ${curve.tickTimes.length} 偏少`)
  let prev = -1
  for (const t of curve.tickTimes) {
    assert.ok(t > prev, `tick 时刻未递增: ${t} <= ${prev}`)
    // 最后一个 tick 之后还有尾部衰减，所以必须留有余量
    assert.ok(t < curve.durationMs / 1000, `tick ${t} 超出时长 ${curve.durationMs / 1000}`)
    prev = t
  }
  // 最后一个 tick 必须落在时长内且有余量
  const last = curve.tickTimes[curve.tickTimes.length - 1]!
  assert.ok(curve.durationMs / 1000 > last, '时长应大于最后 tick')
})

test('angleAt：t=0 为 0，t→∞ 趋近总转角', () => {
  const curve = buildDecelCurve(1440, 16.36, 1.6)
  assert.equal(angleAt(curve, 0), 0)
  assert.ok(Math.abs(angleAt(curve, 100) - 1440) < 0.01)
})

test('angleAt 单调递增', () => {
  const curve = buildDecelCurve(1440, 16.36, 1.6)
  let prev = -1
  for (let t = 0; t <= 10; t += 0.05) {
    const a = angleAt(curve, t)
    assert.ok(a >= prev - 1e-9, `t=${t} 处非单调`)
    prev = a
  }
})

test('speedAt 单调递减且趋近 0', () => {
  const curve = buildDecelCurve(1440, 16.36, 1.6)
  let prev = Infinity
  for (let t = 0; t <= 10; t += 0.1) {
    const v = speedAt(curve, t)
    assert.ok(v <= prev + 1e-9, `t=${t} 处速度回升`)
    prev = v
  }
  assert.ok(speedAt(curve, 20) < 1, '长时间后速度应接近 0')
})

test('tickRateAt 与速度成正比', () => {
  const curve = buildDecelCurve(1440, 16.36, 1.6)
  for (const t of [0.1, 0.5, 1, 2, 3]) {
    const rate = tickRateAt(curve, t)
    const expected = speedAt(curve, t) / 16.36
    assert.ok(Math.abs(rate - expected) < 1e-9, `t=${t}`)
  }
})

test('★ 关键设计约束：减速在 8–30Hz 滴答区停留 ≥ 2s', () => {
  // dwell = τ·ln(3.75) ≈ 1.322τ，所以 τ ≥ 1.513 才能满足 2s
  assert.ok(MIN_TAU_FOR_DWELL > 1.5 && MIN_TAU_FOR_DWELL < 1.52, `MIN_TAU=${MIN_TAU_FOR_DWELL}`)

  for (const tau of [1.514, 1.6, 1.8, 2.0]) {
    const curve = buildDecelCurve(1440, 16.36, tau)
    const dwell = dwellInTickZone(curve)
    assert.ok(dwell >= 2, `τ=${tau} 时滴答区仅 ${dwell.toFixed(3)}s，应 ≥ 2s`)
  }

  // 反证：τ 过小时数学上不可能满足，dwell 与总转角无关
  const weak = buildDecelCurve(1440, 16.36, 1.4)
  assert.ok(dwellInTickZone(weak) < 2, 'τ=1.4 时不应满足 2s（1.85s）')
  // 换总转角不影响 dwell
  const weak2 = buildDecelCurve(3600, 16.36, 1.4)
  assert.ok(Math.abs(dwellInTickZone(weak) - dwellInTickZone(weak2)) < 1e-9)
})

test('dwell 与总转角无关，只与 τ 有关', () => {
  for (const theta of [720, 1440, 3600]) {
    const c = buildDecelCurve(theta, 16.36, 1.6)
    assert.ok(Math.abs(dwellInTickZone(c) - 1.6 * Math.log(30 / 8)) < 1e-9)
  }
})

test('减速曲线必须用槽角而非人数（音频关键）', () => {
  // 同样转速下，槽角越小 tick 率越高
  const dense = buildDecelCurve(1440, 6, 1.6) // 60 槽
  const sparse = buildDecelCurve(1440, 16.36, 1.6) // 22 槽
  const r1 = tickRateAt(dense, 0.5)
  const r2 = tickRateAt(sparse, 0.5)
  assert.ok(r1 > r2 * 2, `60 槽 tick 率 ${r1.toFixed(1)} 应远高于 22 槽 ${r2.toFixed(1)}`)
  // 这正是为什么 N=60 时用人数会得到 180Hz 的错误结果
})

test('buildDecelCurve 拒绝非法参数', () => {
  assert.throws(() => buildDecelCurve(0, 16), /必须大于 0/)
  assert.throws(() => buildDecelCurve(100, 0), /必须大于 0/)
  assert.throws(() => buildDecelCurve(-10, 16), /必须大于 0/)
  assert.throws(() => buildDecelCurve(100, 16, 0), /必须大于 0/)
})

test('tick 数与总转角/槽角吻合', () => {
  const theta = 1440
  const slot = 16.363636
  const curve = buildDecelCurve(theta, slot)
  const expected = Math.floor(theta / slot)
  assert.ok(
    Math.abs(curve.tickTimes.length - expected) <= 2,
    `tick 数 ${curve.tickTimes.length}，期望约 ${expected}`,
  )
})
