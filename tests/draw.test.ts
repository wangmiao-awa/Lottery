import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_SLOTS, draw, drawBatch, hashEligible, planAnimation, reproduceChosenId } from '../src/domain/draw.ts'
import { verifyRecord } from '../src/domain/verify.ts'
import { applyDrawMarks, buildPool } from '../src/domain/policy.ts'
import { sha256, toHex } from '../src/domain/sha256.ts'
import { makeDeterministicRng } from '../src/domain/rng.ts'
import { makePeople, makePerson, tally } from './helpers.ts'
import type { DrawRecord, Person } from '../src/domain/types.ts'

const fixedSeed = (fill: number): Uint8Array => new Uint8Array(32).fill(fill)
const fixedNonce = (fill: number): Uint8Array => new Uint8Array(16).fill(fill)

test('drawBatch：一人等价于 draw，非法人数和空池仍提示错误', () => {
  const people = makePeople(4)
  const options = { id: 'first', now: 5, seedBytes: fixedSeed(3), nonceBytes: fixedNonce(1), animRand: () => 0 }
  const first = draw(people, 'window', 1, options)
  assert.deepEqual(drawBatch(people, 'window', 1, 1, options), [first])
  assert.deepEqual(drawBatch(people, 'window', 1, 3, options)[0], first)
  for (const count of [0, 1.5, 4, NaN]) {
    assert.throws(() => drawBatch(people, 'window', 1, count), /人数/)
  }
  assert.throws(() => drawBatch([], 'permanent', 1, 3), /本轮已全部抽完/)
})

test('drawBatch：三种模式只从可用池抽取，每人独立复算，同批不重复、不改原名单', () => {
  const people = [makePerson(3, { weight: 40 }), makePerson(2, { enabled: false }),
    makePerson(1, { windowDrawn: true }), makePerson(0, { drawnInEpoch: 7 })]
  const snapshot = structuredClone(people)
  for (const mode of ['single', 'window', 'permanent'] as const) {
    const options = { seedBytes: fixedSeed(18), nonceBytes: fixedNonce(7), id: 'batch', now: 101 }
    const results = drawBatch(people, mode, 7, 3, options)
    let pool = buildPool(people, mode, 7)
    assert.equal(results.length, pool.length)
    assert.equal(new Set(results.map(({ record }) => record.seed)).size, pool.length)
    assert.equal(new Set(results.map(({ record }) => record.id)).size, pool.length)
    for (const { record, winner } of results) {
      assert.equal(record.status, mode === 'single' ? 'confirmed' : 'pending')
      assert.equal(record.chosenId, winner.id)
      assert.deepEqual(record.eligible, pool.map((p) => p.id).sort())
      assert.deepEqual(record.weights, Object.fromEntries(pool.map((p) => [p.id, p.weight])))
      assert.ok(verifyRecord(record).ok)
      pool = pool.filter((p) => p.id !== winner.id)
    }
    const otherAnimation = drawBatch([...people].reverse(), mode, 7, 3, { ...options, promax: true })
    assert.deepEqual(otherAnimation.map((r) => r.winner.id), results.map((r) => r.winner.id))
  }
  assert.deepEqual(people, snapshot)
  assert.equal(drawBatch(people.slice(0, 2), 'single', 1, 3).length, 1)
})

test('drawBatch：首位按 6/10 抽取，选中后第二位按剩余权重 3/4 抽取', () => {
  const people = [makePerson(0, { weight: 6 }), makePerson(1, { weight: 3 }), makePerson(2)]
  let first = 0
  let second = 0
  const trials = 3000
  for (let i = 0; i < trials; i++) {
    const batch = drawBatch(people, 'single', 0, 2, {
      id: `batch-${i}`, seedBytes: fixedSeed(i & 255), nonceBytes: fixedNonce(i >> 8),
    })
    if (batch[0]!.winner.id === 'p000') {
      first++
      if (batch[1]!.winner.id === 'p001') second++
    }
  }
  assert.ok(Math.abs(first / trials - 0.6) < 0.04)
  assert.ok(Math.abs(second / first - 0.75) < 0.04)
})

test('draw：基本流程产出合法记录', () => {
  const people = makePeople(50)
  const { record, winner } = draw(people, 'single', 0, {
    seedBytes: fixedSeed(1),
    nonceBytes: fixedNonce(1),
    now: 1000,
    id: 'test-1',
  })

  assert.equal(record.id, 'test-1')
  assert.equal(record.mode, 'single')
  assert.equal(record.epoch, 0)
  assert.equal(record.chosenId, winner.id)
  assert.equal(record.eligible.length, 50)
  assert.equal(record.status, 'confirmed', '单次模式应直接确认')
  assert.equal(record.seedCommit, toHex(sha256(fixedSeed(1))))
})

test('draw：同种子同输入 → 同结果（确定性）', () => {
  const people = makePeople(60)
  const opts = { seedBytes: fixedSeed(42), nonceBytes: fixedNonce(42), now: 1, id: 'x' }
  const a = draw(people, 'single', 0, opts)
  const b = draw(people, 'single', 0, opts)
  assert.equal(a.record.chosenId, b.record.chosenId)
  assert.deepEqual(a.record.eligible, b.record.eligible)
})

test('draw：不同种子 → 不同结果（高概率）', () => {
  const people = makePeople(50)
  const results = new Set<string>()
  for (let s = 0; s < 50; s++) {
    const { record } = draw(people, 'single', 0, {
      seedBytes: fixedSeed(s),
      nonceBytes: fixedNonce(0),
      now: 1,
      id: `d${s}`,
    })
    results.add(record.chosenId)
  }
  assert.ok(results.size >= 20, `50 个种子应产生至少 20 种结果，实际 ${results.size}`)
})

test('draw：参与池按 id 升序规范化', () => {
  // 故意乱序传入
  const people = [makePerson(5), makePerson(1), makePerson(3)]
  const { record } = draw(people, 'single', 0, {
    seedBytes: fixedSeed(1),
    nonceBytes: fixedNonce(1),
  })
  const sorted = [...record.eligible].sort()
  assert.deepEqual(record.eligible, sorted, 'eligible 必须已排序')
})

test('draw：空池抛错', () => {
  assert.throws(() => draw([], 'single', 0), /没有可抽取的人员/)
  assert.throws(() => draw([makePerson(0, { enabled: false })], 'single', 0), /没有可抽取的人员/)
})

test('draw：permanent 本轮抽完时抛错', () => {
  const people = makePeople(3)
  for (const p of people) p.drawnInEpoch = 0
  assert.throws(() => draw(people, 'permanent', 0), /本轮已全部抽完/)
  // 新 epoch 可以继续
  assert.doesNotThrow(() => draw(people, 'permanent', 1, { seedBytes: fixedSeed(1), nonceBytes: fixedNonce(1) }))
})

test('draw：window 模式状态为 pending', () => {
  const { record } = draw(makePeople(5), 'window', 0, {
    seedBytes: fixedSeed(1),
    nonceBytes: fixedNonce(1),
  })
  assert.equal(record.status, 'pending', '窗口模式需主持人确认')
})

test('draw：permanent 模式状态为 pending', () => {
  const { record } = draw(makePeople(5), 'permanent', 0, {
    seedBytes: fixedSeed(1),
    nonceBytes: fixedNonce(1),
  })
  assert.equal(record.status, 'pending')
})

test('draw：不修改传入的人员数组', () => {
  const people = makePeople(10)
  const snapshot = JSON.parse(JSON.stringify(people))
  draw(people, 'permanent', 0, { seedBytes: fixedSeed(1), nonceBytes: fixedNonce(1) })
  assert.deepEqual(people, snapshot, 'draw 不应有副作用')
})

test('draw：权重快照完整', () => {
  const people = makePeople(5)
  people[2]!.weight = 37
  const { record } = draw(people, 'single', 0, {
    seedBytes: fixedSeed(1),
    nonceBytes: fixedNonce(1),
  })
  for (const id of record.eligible) {
    assert.ok(id in record.weights, `缺少 ${id} 的权重`)
  }
  assert.equal(record.weights['p002'], 37)
})

test('draw：eligibleHash 与 eligible 一致', () => {
  const { record } = draw(makePeople(10), 'single', 0, {
    seedBytes: fixedSeed(1),
    nonceBytes: fixedNonce(1),
  })
  assert.equal(record.eligibleHash, hashEligible(record.eligible))
})

test('I2 不变量：动画参数不影响结果（1000 组随机动画）', () => {
  const people = makePeople(60)
  const seed = fixedSeed(7)
  const nonce = fixedNonce(7)

  const baseline = draw(people, 'single', 0, { seedBytes: seed, nonceBytes: nonce }).record.chosenId

  for (let i = 0; i < 1000; i++) {
    // 每次换一组随机的动画参数
    const { record } = draw(people, 'single', 0, {
      seedBytes: seed,
      nonceBytes: nonce,
      promax: i % 2 === 0,
      animRand: Math.random,
    })
    assert.equal(record.chosenId, baseline, `第 ${i} 次：动画参数改变了结果！`)
  }
})

test('I2 不变量：promax 开关不影响结果', () => {
  const people = makePeople(45)
  const opts = { seedBytes: fixedSeed(3), nonceBytes: fixedNonce(3) }
  const normal = draw(people, 'single', 0, { ...opts, promax: false }).record.chosenId
  const promax = draw(people, 'single', 0, { ...opts, promax: true }).record.chosenId
  assert.equal(normal, promax)
})

test('planAnimation：slots 不超过 MAX_SLOTS', () => {
  for (const n of [1, 10, 22, 23, 45, 60, 100]) {
    const plan = planAnimation(n, 0, false, Math.random)
    assert.equal(plan.slots, Math.min(n, MAX_SLOTS), `n=${n}`)
  }
})

test('planAnimation：turns 在 3–4 之间', () => {
  for (let i = 0; i < 100; i++) {
    const plan = planAnimation(50, 0, false, Math.random)
    assert.ok(plan.turns === 3 || plan.turns === 4, `turns=${plan.turns}`)
  }
})

test('planAnimation：promax 时 boundaryDelta 在 [-0.4, 0.4]', () => {
  for (let i = 0; i < 500; i++) {
    const plan = planAnimation(50, 0, true, Math.random)
    assert.equal(plan.landAtBoundary, true)
    assert.ok(
      plan.boundaryDelta >= -0.4 && plan.boundaryDelta <= 0.4,
      `boundaryDelta=${plan.boundaryDelta} 越界`,
    )
  }
})

test('planAnimation：非 promax 时贴线参数为中性', () => {
  const plan = planAnimation(50, 0, false, Math.random)
  assert.equal(plan.landAtBoundary, false)
  assert.equal(plan.boundaryDelta, 0)
})

test('reproduceChosenId 与 draw 结果一致', () => {
  const people = makePeople(60)
  for (let s = 0; s < 20; s++) {
    const { record } = draw(people, 'single', 0, {
      seedBytes: fixedSeed(s),
      nonceBytes: fixedNonce(s),
    })
    const recomputed = reproduceChosenId(record.seed, record.nonce, record.eligible, record.weights)
    assert.equal(recomputed, record.chosenId, `种子 ${s}`)
  }
})

test('reproduceChosenId：权重确实影响结果（统计验证）', () => {
  // 单一案例可能碰巧选中同一人，必须跨多个种子统计
  const people = makePeople(10)
  let changed = 0
  const TRIALS = 200

  for (let s = 0; s < TRIALS; s++) {
    const { record } = draw(people, 'single', 0, {
      seedBytes: fixedSeed(s & 0xff),
      nonceBytes: fixedNonce((s >> 8) & 0xff),
    })
    // 把某个非中奖者权重提到 100，其余保持 1
    const target = record.eligible.find((id) => id !== record.chosenId)!
    const altered: Record<string, number> = {}
    for (const id of record.eligible) altered[id] = id === target ? 100 : 1

    const recomputed = reproduceChosenId(record.seed, record.nonce, record.eligible, altered)
    if (recomputed !== record.chosenId) changed++
  }

  // 权重从 (1,1,…,1) 变成 (100,1,…,1)，中奖者改变的概率应显著高于偶然
  assert.ok(changed > TRIALS * 0.6, `200 次中仅 ${changed} 次改变，权重似乎未生效`)
})

test('单次模式：可连续抽中同一人（有放回）', () => {
  const people = makePeople(3)
  const wins = tally(
    Array.from({ length: 300 }, (_, i) =>
      draw(people, 'single', 0, {
        seedBytes: fixedSeed(i % 50),
        nonceBytes: fixedNonce(i % 50),
      }).record.chosenId,
    ),
  )
  // 有放回时 3 人各自都会被多次抽中
  assert.equal(wins.size, 3, '单次模式应能抽到所有人')
  for (const [id, c] of wins) assert.ok(c > 10, `${id} 只被抽中 ${c} 次`)
})

test('窗口模式：抽完所有人后池为空', () => {
  const people = makePeople(8)
  const drawn = new Set<string>()
  for (let i = 0; i < 8; i++) {
    const { record, winner } = draw(people, 'window', 0, {
      seedBytes: fixedSeed(i + 100),
      nonceBytes: fixedNonce(i),
    })
    assert.ok(!drawn.has(winner.id), `第 ${i} 次抽到了重复的 ${winner.name}`)
    drawn.add(winner.id)
    applyDrawMarks(people, winner.id, 'window', 0, i)
    assert.equal(record.status, 'pending')
  }
  assert.equal(drawn.size, 8)
  assert.throws(() => draw(people, 'window', 0), /没有可抽取的人员/)
})

test('永久模式：一轮内不重复，开新轮后全部复活', () => {
  const people = makePeople(10)
  const drawn = new Set<string>()
  for (let i = 0; i < 10; i++) {
    const { winner } = draw(people, 'permanent', 0, {
      seedBytes: fixedSeed(i + 200),
      nonceBytes: fixedNonce(i),
    })
    assert.ok(!drawn.has(winner.id), `本轮重复抽中 ${winner.name}`)
    drawn.add(winner.id)
    applyDrawMarks(people, winner.id, 'permanent', 0, i)
  }
  assert.throws(() => draw(people, 'permanent', 0), /本轮已全部抽完/)
  assert.equal(buildPool(people, 'permanent', 1).length, 10, '新轮全部复活')
})

test('抽取的公平性：50 人等权，结果分布均匀', () => {
  const people = makePeople(50)
  const N = 25_000
  const counts = new Map<string, number>()
  for (let i = 0; i < N; i++) {
    const { record } = draw(people, 'single', 0, {
      seedBytes: fixedSeed(i & 0xff),
      nonceBytes: fixedNonce((i >> 8) & 0xff),
    })
    counts.set(record.chosenId, (counts.get(record.chosenId) ?? 0) + 1)
  }
  assert.equal(counts.size, 50, '应覆盖全部 50 人')
  const exp = N / 50
  let maxDev = 0
  for (const [, c] of counts) maxDev = Math.max(maxDev, Math.abs(c - exp) / exp)
  assert.ok(maxDev < 0.35, `最大偏差 ${(maxDev * 100).toFixed(1)}% 过大`)
})
