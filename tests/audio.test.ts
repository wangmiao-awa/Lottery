import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  AM_ABOVE_HZ,
  DEFAULT_TENSION,
  DEFAULT_TICK,
  DISCRETE_BELOW_HZ,
  crossfadeWeights,
  nextWindow,
  planTicks,
  regionFor,
  tensionAt,
  tickEnvelope,
  tickParams,
} from '../src/audio/synth.ts'

test('regionFor：四段边界正确', () => {
  assert.equal(regionFor(0), 'silent')
  assert.equal(regionFor(-1), 'silent')
  assert.equal(regionFor(1), 'discrete')
  assert.equal(regionFor(7.9), 'discrete')
  assert.equal(regionFor(8), 'crossfade')
  assert.equal(regionFor(20), 'crossfade')
  assert.equal(regionFor(30), 'crossfade')
  assert.equal(regionFor(30.1), 'am')
  assert.equal(regionFor(66), 'am')
})

test('crossfadeWeights：端点完全归属，和恒为 1', () => {
  assert.deepEqual(crossfadeWeights(8), { discrete: 1, am: 0 })
  assert.deepEqual(crossfadeWeights(30), { discrete: 0, am: 1 })
  assert.deepEqual(crossfadeWeights(5), { discrete: 1, am: 0 })
  assert.deepEqual(crossfadeWeights(50), { discrete: 0, am: 1 })

  for (let hz = 8; hz <= 30; hz += 0.5) {
    const w = crossfadeWeights(hz)
    assert.ok(Math.abs(w.discrete + w.am - 1) < 1e-9, `${hz}Hz 权重和 ${w.discrete + w.am}`)
    assert.ok(w.discrete >= 0 && w.discrete <= 1, `${hz}Hz discrete 越界`)
    assert.ok(w.am >= 0 && w.am <= 1, `${hz}Hz am 越界`)
  }
})

test('crossfadeWeights：随频率单调过渡', () => {
  let prevDiscrete = 1.0001
  for (let hz = 8; hz <= 30; hz += 1) {
    const w = crossfadeWeights(hz)
    assert.ok(w.discrete <= prevDiscrete + 1e-9, `${hz}Hz discrete 应单调递减`)
    prevDiscrete = w.discrete
  }
})

test('★ 关键：8–30Hz 区间用的是对数插值而非线性', () => {
  // 对数中点（几何平均）≈ 15.49Hz，此处 smoothstep(0.5) = 0.5
  const geoMean = Math.sqrt(8 * 30)
  const w = crossfadeWeights(geoMean)
  assert.ok(
    Math.abs(w.discrete - 0.5) < 0.02,
    `几何中点 ${geoMean.toFixed(2)}Hz 应约 50/50，实得 ${(w.discrete * 100).toFixed(1)}%`,
  )

  // 线性中点 19Hz 应偏向下限（discrete 更少）—— 这正是对数插值的意义
  const linearMid = crossfadeWeights(19)
  assert.ok(linearMid.discrete < 0.5, `19Hz 线性中点应低于 50%，实得 ${(linearMid.discrete * 100).toFixed(1)}%`)
})

test('tickEnvelope：起振从 0 开始，峰值在 attack 末', () => {
  const total = 0.1
  const pts = tickEnvelope(DEFAULT_TICK, total, 40)
  assert.equal(pts[0]!.gain, 0, '起点必须为 0（避免爆音）')
  assert.equal(pts[pts.length - 1]!.t, total)

  // 找峰值
  let peakIdx = 0
  for (let i = 1; i < pts.length; i++) {
    if (pts[i]!.gain > pts[peakIdx]!.gain) peakIdx = i
  }
  assert.ok(peakIdx > 0 && peakIdx < pts.length / 2, `峰值应在前半段，实际 index=${peakIdx}`)
})

test('tickEnvelope：衰减段单调递减', () => {
  const pts = tickEnvelope(DEFAULT_TICK, 0.2, 60)
  let peakSeen = false
  let prev = -1
  for (const p of pts) {
    if (!peakSeen) {
      if (p.gain > prev) prev = p.gain
      else peakSeen = true
    }
    if (peakSeen) {
      assert.ok(p.gain <= prev + 1e-9, `衰减段在 t=${p.t.toFixed(3)} 处回升`)
      prev = p.gain
    }
  }
})

test('tickEnvelope：拒绝非法时长', () => {
  assert.throws(() => tickEnvelope(DEFAULT_TICK, 0), /必须大于 0/)
  assert.throws(() => tickEnvelope(DEFAULT_TICK, -1), /必须大于 0/)
})

test('tickParams：同序号参数确定（可复现）', () => {
  for (const i of [0, 1, 7, 100]) {
    const a = tickParams(DEFAULT_TICK, i)
    const b = tickParams(DEFAULT_TICK, i)
    assert.deepEqual(a, b, `序号 ${i} 应可复现`)
  }
})

test('tickParams：不同序号参数不同', () => {
  const seen = new Set<string>()
  for (let i = 0; i < 50; i++) {
    const p = tickParams(DEFAULT_TICK, i)
    seen.add(`${p.centerHz.toFixed(2)}|${p.gain.toFixed(4)}`)
  }
  assert.ok(seen.size > 45, `50 个序号只产生 ${seen.size} 种参数`)
})

test('tickParams：抖动幅度在设定范围内', () => {
  const hzMin = DEFAULT_TICK.centerHz * (1 - DEFAULT_TICK.pitchJitter)
  const hzMax = DEFAULT_TICK.centerHz * (1 + DEFAULT_TICK.pitchJitter)
  const gMin = DEFAULT_TICK.gain * (1 - DEFAULT_TICK.gainJitter)
  const gMax = DEFAULT_TICK.gain * (1 + DEFAULT_TICK.gainJitter)

  for (let i = 0; i < 500; i++) {
    const p = tickParams(DEFAULT_TICK, i)
    assert.ok(p.centerHz >= hzMin - 1e-9 && p.centerHz <= hzMax + 1e-9, `序号 ${i} 频率 ${p.centerHz} 越界`)
    assert.ok(p.gain >= gMin - 1e-9 && p.gain <= gMax + 1e-9, `序号 ${i} 增益 ${p.gain} 越界`)
  }
})

test('planTicks：窗口过滤正确', () => {
  const times = [0.1, 0.2, 0.3, 0.4, 0.5]
  const all = planTicks(times, 10, DEFAULT_TICK)
  assert.equal(all.length, 5)
  assert.equal(all[0]!.atSec, 10.1)

  const win = planTicks(times, 10, DEFAULT_TICK, 10.15, 10.45)
  assert.equal(win.length, 3, `应取 0.2/0.3/0.4 三个，实得 ${win.length}`)
  assert.ok(win.every((t) => t.atSec >= 10.15 && t.atSec < 10.45))
})

test('planTicks：时刻严格递增且带抖动参数', () => {
  const times = Array.from({ length: 20 }, (_, i) => i * 0.05)
  const ticks = planTicks(times, 0, DEFAULT_TICK)
  let prev = -1
  for (const t of ticks) {
    assert.ok(t.atSec > prev, 'atSec 应严格递增')
    prev = t.atSec
    assert.ok(t.centerHz > 0)
    assert.ok(t.gain >= 0)
  }
})

test('nextWindow：前瞻窗口正确', () => {
  const cfg = { intervalMs: 25, lookaheadSec: 0.1 }
  const w = nextWindow(5.0, cfg)
  assert.equal(w.from, 5.0)
  assert.ok(Math.abs(w.to - 5.1) < 1e-9)
})

test('tensionAt：进度 0→1 时音高与滤波都上升', () => {
  const p0 = tensionAt(DEFAULT_TENSION, 0)
  const p1 = tensionAt(DEFAULT_TENSION, 1)
  assert.ok(Math.abs(p0.hz - DEFAULT_TENSION.startHz) < 1e-6)
  assert.ok(Math.abs(p1.hz - DEFAULT_TENSION.endHz) < 1e-6)
  assert.ok(p1.filterHz > p0.filterHz, '滤波应上升')
  assert.ok(p1.gain > p0.gain, '增益应上升')
})

test('tensionAt：指数插值（中点应为几何平均）', () => {
  const mid = tensionAt(DEFAULT_TENSION, 0.5)
  const geoMean = Math.sqrt(DEFAULT_TENSION.startHz * DEFAULT_TENSION.endHz)
  assert.ok(
    Math.abs(mid.hz - geoMean) < 1,
    `中点应为几何平均 ${geoMean.toFixed(1)}，实得 ${mid.hz.toFixed(1)}`,
  )
})

test('tensionAt：进度越界被钳制', () => {
  assert.deepEqual(tensionAt(DEFAULT_TENSION, -1), tensionAt(DEFAULT_TENSION, 0))
  assert.deepEqual(tensionAt(DEFAULT_TENSION, 2), tensionAt(DEFAULT_TENSION, 1))
})

test('张力音增益从低起（避免开头突兀）', () => {
  const at0 = tensionAt(DEFAULT_TENSION, 0)
  assert.ok(
    at0.gain < DEFAULT_TENSION.gain * 0.3,
    `0 进度增益 ${at0.gain.toFixed(4)} 应明显低于峰值 ${DEFAULT_TENSION.gain}`,
  )
})

test('★ 端到端：减速曲线 → tick 率 → 区域判定', async () => {
  const { buildDecelCurve, tickRateAt } = await import('../src/render/wheel/motion.ts')
  const curve = buildDecelCurve(1080, 16.364, 1.6)

  // t=0 时速度最高 → 应为 am 区
  const r0 = regionFor(tickRateAt(curve, 0))
  assert.equal(r0, 'am', `起点 tick 率 ${tickRateAt(curve, 0).toFixed(1)}Hz 应为 am 区`)

  // t=3s 附近应进入 discrete
  const r3 = regionFor(tickRateAt(curve, 3))
  assert.equal(r3, 'discrete', `3s 时 ${tickRateAt(curve, 3).toFixed(1)}Hz 应为 discrete`)

  // 全曲线应覆盖至少两个不同区域
  const regions = new Set<string>()
  for (let t = 0; t < curve.durationMs / 1000; t += 0.1) {
    regions.add(regionFor(tickRateAt(curve, t)))
  }
  assert.ok(regions.size >= 2, `应覆盖多个区域，实际: ${[...regions].join(',')}`)
})
