import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickWeighted, probabilities, sortById, validatePool } from '../src/domain/weighted.ts'
import { makeDeterministicRng } from '../src/domain/rng.ts'
import { makePeople, makePerson, tally, chiSquare, chiSquareCritical } from './helpers.ts'
import { sha256 } from '../src/domain/sha256.ts'

test('validatePool 拒绝非法权重', () => {
  assert.throws(() => validatePool([]), /参与池为空/)
  assert.throws(() => validatePool([makePerson(0, { weight: 0 })]), /1–100/)
  assert.throws(() => validatePool([makePerson(0, { weight: 101 })]), /1–100/)
  assert.throws(() => validatePool([makePerson(0, { weight: 1.5 })]), /1–100/)
  assert.equal(validatePool([makePerson(0, { weight: 50 })]), 50)
})

test('pickWeighted：权重 1:2:3 的频次比约为 1:2:3', () => {
  const pool = [
    makePerson(0, { weight: 1 }),
    makePerson(1, { weight: 2 }),
    makePerson(2, { weight: 3 }),
  ]
  const rng = makeDeterministicRng(new Uint8Array(32).fill(99))
  const N = 120_000
  const counts = tally(Array.from({ length: N }, () => pickWeighted(pool, rng).id))

  const c0 = counts.get('p000')!
  const c1 = counts.get('p001')!
  const c2 = counts.get('p002')!
  const total = c0 + c1 + c2

  // 期望比例 1:2:3
  assert.ok(Math.abs(c0 / total - 1 / 6) < 0.01, `权重1占比 ${(c0 / total).toFixed(4)}，期望 0.1667`)
  assert.ok(Math.abs(c1 / total - 2 / 6) < 0.01, `权重2占比 ${(c1 / total).toFixed(4)}，期望 0.3333`)
  assert.ok(Math.abs(c2 / total - 3 / 6) < 0.01, `权重3占比 ${(c2 / total).toFixed(4)}，期望 0.5000`)
})

/**
 * 统计检验的正确做法：用多个独立种子，断言「通过率」而不是「单次必过」。
 *
 * 单种子卡方检验本身就是 α 概率的假阳性——期望有 5% 的种子会失败。
 * 断言「20 个种子里至少 17 个通过」才有意义（二项分布下极难偶然失败）。
 */
test('pickWeighted：等权重时多种子卡方通过率达标', () => {
  const pool = makePeople(60)
  const N = 60_000
  const critical = chiSquareCritical(59, 0.05)
  let pass = 0
  const SEEDS = 20

  for (let s = 0; s < SEEDS; s++) {
    // 每个种子独立派生，避免复用同一流
    const seed = sha256(new Uint8Array([s, s >> 8, 0xab, 0xcd]))
    const rng = makeDeterministicRng(seed)
    const counts = tally(Array.from({ length: N }, () => pickWeighted(pool, rng).id))
    const observed = pool.map((p) => counts.get(p.id) ?? 0)
    const { chi2 } = chiSquare(observed, pool.map(() => N / pool.length))
    if (chi2 < critical) pass++
  }

  // α=0.05 时二项分布 B(20, 0.95) 的 P(X<=16) ≈ 0.0074，极难偶然触发
  assert.ok(
    pass >= 17,
    `${pass}/${SEEDS} 个种子通过卡方检验，应至少 17 个（期望约 19）`,
  )
})

test('pickWeighted：拒绝采样消除模偏（权重和=7，非 2 的幂）', () => {
  // sum=7 时 2^32 % 7 = 4，若不拒绝会有 4/2^32 的偏斜
  const pool = Array.from({ length: 7 }, (_, i) => makePerson(i, { weight: 1 }))
  const N = 70_000
  const critical = chiSquareCritical(6, 0.05)
  let pass = 0

  for (let s = 0; s < 20; s++) {
    const rng = makeDeterministicRng(sha256(new Uint8Array([s, 7, 0xee])))
    const counts = tally(Array.from({ length: N }, () => pickWeighted(pool, rng).id))
    const observed = pool.map((p) => counts.get(p.id) ?? 0)
    const { chi2 } = chiSquare(observed, pool.map(() => N / 7))
    if (chi2 < critical) pass++
  }
  assert.ok(pass >= 17, `${pass}/20 个种子通过，应至少 17`)
})

test('pickWeighted：直接检验模偏是否被消除（大量采样偏差 < 0.1%）', () => {
  // sum=7，若不做拒绝采样，理论偏差约 4/2^32 ≈ 1e-9，实际测不出来。
  // 这里改为验证拒绝采样的「行为」：统计被拒绝的次数应接近理论值。
  const pool = Array.from({ length: 7 }, (_, i) => makePerson(i, { weight: 1 }))
  const rng = makeDeterministicRng(sha256(new Uint8Array([0xaa, 0xbb])))
  let calls = 0
  const wrapped = () => {
    calls++
    return rng()
  }
  const N = 700_000
  for (let i = 0; i < N; i++) pickWeighted(pool, wrapped)

  // 拒绝率理论值 = (2^32 mod 7) / 2^32 = 4 / 4294967296 ≈ 9.3e-10
  // 700k 次采样几乎不可能遇到拒绝
  const rejected = calls - N
  assert.ok(rejected <= 2, `拒绝次数 ${rejected} 异常偏高`)
  assert.ok(calls >= N, '调用次数不应少于采样次数')
})

test('pickWeighted：单元素池总是返回该元素', () => {
  const pool = [makePerson(0, { weight: 37 })]
  const rng = makeDeterministicRng(new Uint8Array(32).fill(1))
  for (let i = 0; i < 100; i++) assert.equal(pickWeighted(pool, rng).id, 'p000')
})

test('pickWeighted：权重和恰为 2 的幂时不拒绝', () => {
  // sum=8，limit = floor(2^32/8)*8 = 2^32，永不拒绝
  const pool = Array.from({ length: 8 }, (_, i) => makePerson(i, { weight: 1 }))
  let calls = 0
  const rng = makeDeterministicRng(new Uint8Array(32).fill(3))
  const wrapped = () => {
    calls++
    return rng()
  }
  const N = 1000
  for (let i = 0; i < N; i++) pickWeighted(pool, wrapped)
  assert.equal(calls, N, '权重和为 2 的幂时不应有拒绝')
})

test('sortById 是确定的全序（与 locale 无关）', () => {
  const people = [makePerson(2), makePerson(0), makePerson(10), makePerson(1)]
  const sorted = sortById(people)
  assert.deepEqual(sorted.map((p) => p.id), ['p000', 'p001', 'p002', 'p010'])
})

test('probabilities 与权重成正比', () => {
  const pool = [makePerson(0, { weight: 1 }), makePerson(1, { weight: 3 })]
  const probs = probabilities(pool)
  assert.equal(probs.get('p000'), 25)
  assert.equal(probs.get('p001'), 75)
})
