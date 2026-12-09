import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  computePasscode,
  generateRunCode,
  makeDeterministicRng,
  randomBytes,
  randomUint32,
} from '../src/domain/rng.ts'

test('确定性 RNG：同种子产生同序列', () => {
  const seed = new Uint8Array(32).fill(42)
  const a = makeDeterministicRng(seed)
  const b = makeDeterministicRng(seed)
  for (let i = 0; i < 1000; i++) assert.equal(a(), b(), `第 ${i} 个数`)
})

test('确定性 RNG：不同种子产生不同序列', () => {
  const a = makeDeterministicRng(new Uint8Array(32).fill(1))
  const b = makeDeterministicRng(new Uint8Array(32).fill(2))
  let same = 0
  for (let i = 0; i < 100; i++) if (a() === b()) same++
  assert.ok(same < 5, `不同种子应有不同输出，实际相同 ${same} 次`)
})

test('确定性 RNG：输出覆盖完整 uint32 范围', () => {
  const rng = makeDeterministicRng(new Uint8Array(32).fill(7))
  let min = Infinity
  let max = -Infinity
  const buckets = new Array(16).fill(0)
  const N = 20000
  for (let i = 0; i < N; i++) {
    const v = rng()
    assert.ok(Number.isInteger(v) && v >= 0 && v <= 0xffffffff, `越界: ${v}`)
    min = Math.min(min, v)
    max = Math.max(max, v)
    buckets[Math.floor((v / 0x1_0000_0000) * 16)]! += 1
  }
  assert.ok(min < 0x1_0000_0000 / 16, `最小值 ${min} 应落在第一个桶`)
  assert.ok(max > 0x1_0000_0000 * (15 / 16), `最大值 ${max} 应落在最后一个桶`)
  // 16 个桶，期望各 N/16，允许 ±25% 偏差
  const exp = N / 16
  for (let i = 0; i < 16; i++) {
    assert.ok(
      Math.abs(buckets[i]! - exp) < exp * 0.25,
      `桶 ${i}: ${buckets[i]} 偏离期望 ${exp}`,
    )
  }
})

test('randomBytes 长度正确且非全零', () => {
  const b = randomBytes(32)
  assert.equal(b.length, 32)
  assert.ok(b.some((x) => x !== 0))
  const c = randomBytes(32)
  assert.notDeepEqual(b, c, '两次取值应不同')
})

test('randomUint32 在合法范围', () => {
  for (let i = 0; i < 1000; i++) {
    const v = randomUint32()
    assert.ok(Number.isInteger(v) && v >= 0 && v <= 0xffffffff)
  }
})

test('运行码格式：8 位十进制，均匀分布', () => {
  const seen = new Set<string>()
  const firstDigits = new Array(10).fill(0)
  const N = 5000
  for (let i = 0; i < N; i++) {
    const code = generateRunCode()
    assert.match(code, /^\d{8}$/, `非法运行码: ${code}`)
    seen.add(code)
    firstDigits[Number(code[0])]! += 1
  }
  assert.ok(seen.size > N * 0.95, `重复过多: ${seen.size}/${N}`)
  const exp = N / 10
  for (let d = 0; d < 10; d++) {
    assert.ok(
      Math.abs(firstDigits[d]! - exp) < exp * 0.3,
      `首位 ${d} 频次 ${firstDigits[d]} 偏离 ${exp}`,
    )
  }
})

test('口令算法：DESIGN.md 中的示例', () => {
  // 运行码 1.0.74920183 → 第 3、4 位 = 9,2 → N=92 → (92+7)%100 = 99
  assert.equal(computePasscode('1.0.74920183'), 99)
})

test('口令算法：全 100 种取值都能算且落在 0–99', () => {
  const seen = new Set<number>()
  for (let d3 = 0; d3 <= 9; d3++) {
    for (let d4 = 0; d4 <= 9; d4++) {
      const code = `1.0.00${d3}${d4}0000`
      const p = computePasscode(code)
      assert.ok(p >= 0 && p < 100, `口令越界: ${p}`)
      seen.add(p)
    }
  }
  // (N+7)%100 对 N=0..99 是双射，应得到全部 100 个值
  assert.equal(seen.size, 100, `应覆盖 100 种口令，实际 ${seen.size}`)
})

test('口令算法：拒绝非法格式', () => {
  assert.throws(() => computePasscode('1.0.123'), /格式错误/)
  assert.throws(() => computePasscode('2.0.12345678'), /格式错误/)
  assert.throws(() => computePasscode('abc'), /格式错误/)
})

test('口令只取决于第 3、4 位', () => {
  // 其余位任意变化，口令不变
  const base = computePasscode('1.0.00920000')
  for (const code of ['1.0.11921111', '1.0.88929999', '1.0.55925555']) {
    assert.equal(computePasscode(code), base, code)
  }
})
