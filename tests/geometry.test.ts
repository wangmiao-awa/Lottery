import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  HIDDEN_END,
  HIDDEN_START,
  MAX_SLOTS,
  SWAP_AT,
  angleDelta,
  computeGeometry,
  computeGeometryWithNames,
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

test('planRadius：水平排版字号受弧长约束', () => {
  const size = 900
  // 真实场景：22 槽（45–60 人），名字 3 字
  const names = Array.from({ length: 22 }, () => '三字名')
  const geo = computeGeometryWithNames(names)
  assert.equal(geo.slots, 22)
  assert.equal(geo.maxNameChars, 3)
  const r = planRadius(size, geo)
  // 槽角 16.364°、中径 297px → 弧长 84.8px，3 字时字号 ≈ 84.8×0.88/3 ≈ 24.9px
  assert.ok(r.fontSize > 15 && r.fontSize < 30, `3 字字号 ${r.fontSize.toFixed(1)} 应在 15–30`)
})

test('planRadius：人数少时槽角大，字号自然更大', () => {
  const size = 900
  // 5 人 → 5 槽，槽角 72°，弧长很大
  const few = Array.from({ length: 5 }, () => '三字名')
  const rFew = planRadius(size, computeGeometryWithNames(few))
  // 22 槽
  const many = Array.from({ length: 22 }, () => '三字名')
  const rMany = planRadius(size, computeGeometryWithNames(many))
  assert.ok(rFew.fontSize > rMany.fontSize, `${rFew.fontSize.toFixed(1)} 应大于 ${rMany.fontSize.toFixed(1)}`)
})

test('planRadius：水平排版字数越多字号越小', () => {
  const size = 900
  let prev = Infinity
  for (const n of [2, 3, 4, 5, 6]) {
    const names = Array.from({ length: 22 }, () => '字'.repeat(n))
    const r = planRadius(size, computeGeometryWithNames(names))
    assert.ok(r.fontSize < prev, `${n} 字字号 ${r.fontSize.toFixed(1)} 应小于 ${n - 1} 字`)
    prev = r.fontSize
  }
})

test('planRadius：水平排版 vs 径向排版（径向字号更大但会倒置）', () => {
  const size = 900
  const names = Array.from({ length: 22 }, () => '五个字名字')
  const geo = computeGeometryWithNames(names)
  const h = planRadius(size, geo, true)
  const v = planRadius(size, geo, false)
  assert.ok(v.fontSize > h.fontSize, `径向 ${v.fontSize.toFixed(1)} 应大于水平 ${h.fontSize.toFixed(1)}`)
  // 水平排版 5 字约 14.9px
  assert.ok(h.fontSize > 12 && h.fontSize < 18, `5 字水平字号 ${h.fontSize.toFixed(1)} 应在 12–18`)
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
