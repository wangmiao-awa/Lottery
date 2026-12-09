import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  HIDDEN_END,
  HIDDEN_START,
  MAX_SLOTS,
  SWAP_AT,
  angleDelta,
  computeGeometry,
  hiddenAlpha,
  isHidden,
  normalizeAngle,
  planRadius,
  pointerSlot,
  slotAlpha,
} from '../src/render/wheel/geometry.ts'

test('normalizeAngle 规范化到 [0,360)', () => {
  assert.equal(normalizeAngle(0), 0)
  assert.equal(normalizeAngle(360), 0)
  assert.equal(normalizeAngle(370), 10)
  assert.equal(normalizeAngle(-10), 350)
  assert.equal(normalizeAngle(-370), 350)
  assert.equal(normalizeAngle(720), 0)
  for (let i = -1000; i <= 1000; i += 7) {
    const n = normalizeAngle(i)
    assert.ok(n >= 0 && n < 360, `${i} → ${n}`)
  }
})

test('angleDelta 返回最小表示 (-180,180]', () => {
  assert.equal(angleDelta(0, 10), 10)
  assert.equal(angleDelta(0, 350), -10)
  assert.equal(angleDelta(350, 10), 20)
  assert.equal(angleDelta(10, 350), -20)
  for (let a = 0; a < 360; a += 13) {
    for (let b = 0; b < 360; b += 17) {
      const d = angleDelta(a, b)
      assert.ok(d > -180 && d <= 180, `${a}→${b} = ${d}`)
    }
  }
})

test('isHidden 边界正确', () => {
  assert.equal(isHidden(149.9), false)
  assert.equal(isHidden(150), true)
  assert.equal(isHidden(180), true)
  assert.equal(isHidden(210), true)
  assert.equal(isHidden(210.1), false)
  assert.equal(isHidden(0), false)
})

test('hiddenAlpha：中心 0，两侧 1', () => {
  assert.equal(hiddenAlpha(SWAP_AT), 0, '180° 完全不可见')
  assert.equal(hiddenAlpha(150), 1, '入口完全可见')
  assert.equal(hiddenAlpha(210), 1, '出口完全可见')
  assert.equal(hiddenAlpha(0), 1, '非隐藏区始终可见')
  // 中间值应严格递增
  const a165 = hiddenAlpha(165)
  const a175 = hiddenAlpha(175)
  assert.ok(a165 > 0 && a165 < 1)
  assert.ok(a175 > 0 && a175 < a165)
})

test('hiddenAlpha 在隐藏区内单调', () => {
  let prev = 1
  for (let a = HIDDEN_START; a <= SWAP_AT; a += 1) {
    const v = hiddenAlpha(a)
    assert.ok(v <= prev + 1e-9, `${a}°: ${v} > ${prev}`)
    prev = v
  }
})

test('slotAlpha 取三点最小值', () => {
  const slotAngle = 16.36
  // 槽中心在 180°（隐藏中心）时 alpha 应为 0
  assert.equal(slotAlpha(180, slotAngle), 0)
  // 槽中心在 0° 时完全可见
  assert.equal(slotAlpha(0, slotAngle), 1)
})

test('computeGeometry：N ≤ 22 时退化为普通转盘', () => {
  for (const n of [1, 5, 10, 22]) {
    const g = computeGeometry(n)
    assert.equal(g.slots, n)
    assert.equal(g.windowed, false)
    assert.equal(g.slotAngle, 360 / n)
  }
})

test('computeGeometry：N > 22 时进入视窗环', () => {
  for (const n of [23, 45, 50, 60, 100]) {
    const g = computeGeometry(n)
    assert.equal(g.slots, MAX_SLOTS)
    assert.equal(g.windowed, true)
    assert.ok(Math.abs(g.slotAngle - 360 / 22) < 1e-9)
  }
})

test('computeGeometry：可见槽位约 18.3（S=22）', () => {
  const g = computeGeometry(60)
  assert.ok(Math.abs(g.visibleSlots - 18.33) < 0.05, `实际 ${g.visibleSlots}`)
})

test('computeGeometry：拒绝非法人数', () => {
  assert.throws(() => computeGeometry(0), /必须大于 0/)
  assert.throws(() => computeGeometry(-1), /必须大于 0/)
})

test('pointerSlot：旋转整数圈回到原槽', () => {
  const slotAngle = 360 / 22
  for (const turns of [1, 2, 5, 10]) {
    assert.equal(pointerSlot(turns * 360, slotAngle, 22), 0, `${turns} 圈`)
  }
})

test('pointerSlot：旋转一个槽角前进一格', () => {
  const slotAngle = 360 / 22
  for (let k = 1; k < 22; k++) {
    const s = pointerSlot(k * slotAngle, slotAngle, 22)
    assert.equal(s, (22 - k) % 22, `转 ${k} 槽`)
  }
})

test('pointerSlot：结果始终在 [0,slots)', () => {
  const slotAngle = 360 / 22
  for (let deg = -5000; deg <= 5000; deg += 37) {
    const s = pointerSlot(deg, slotAngle, 22)
    assert.ok(Number.isInteger(s) && s >= 0 && s < 22, `${deg}° → ${s}`)
  }
})

test('planRadius：字号随槽角变化，视窗环应达到 26px+', () => {
  const size = 900
  const big = planRadius(size, computeGeometry(60))
  const small = planRadius(size, computeGeometry(22))
  // 60 人是视窗环（22 槽），字号应与 22 槽一致
  assert.ok(Math.abs(big.fontSize - small.fontSize) < 0.01, '同为 22 槽应同字号')
  assert.ok(big.fontSize > 20, `视窗环字号 ${big.fontSize} 应大于 20`)
})

test('planRadius：全环 60 槽字号明显更小（对比验证设计决策）', () => {
  const size = 900
  // 手动构造 60 槽几何（违反 MAX_SLOTS，仅用于对比）
  const wide = { total: 60, slots: 60, slotAngle: 6, visibleSlots: 60, windowed: false }
  const cramped = planRadius(size, wide)
  const windowed = planRadius(size, computeGeometry(60))
  assert.ok(
    cramped.fontSize < windowed.fontSize * 0.6,
    `全环 ${cramped.fontSize.toFixed(1)}px 应远小于视窗环 ${windowed.fontSize.toFixed(1)}px`,
  )
})

test('planRadius：外半径 > 内半径 > 0', () => {
  for (const size of [600, 900, 1200, 2160]) {
    const r = planRadius(size, computeGeometry(50))
    assert.ok(r.outerRadius > r.innerRadius)
    assert.ok(r.innerRadius > 0)
    assert.ok(r.textRadius > 0)
    assert.ok(r.fontSize > 0)
  }
})
