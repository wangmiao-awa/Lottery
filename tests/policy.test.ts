import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  applyDrawMarks,
  buildPool,
  isEpochComplete,
  resetDrawStats,
  resetModeProgress,
  resetWindow,
  revertDrawMarks,
  startNewEpoch,
} from '../src/domain/policy.ts'
import { makePeople, makePerson } from './helpers.ts'

test('buildPool：single 返回全部启用者', () => {
  const people = makePeople(5)
  people[2]!.enabled = false
  assert.equal(buildPool(people, 'single', 0).length, 4)
})

test('buildPool：single 忽略所有标记', () => {
  const people = makePeople(3)
  people[0]!.windowDrawn = true
  people[1]!.drawnInEpoch = 0
  assert.equal(buildPool(people, 'single', 0).length, 3, '单次模式不看任何标记')
})

test('buildPool：window 排除本窗口已中', () => {
  const people = makePeople(4)
  people[1]!.windowDrawn = true
  const pool = buildPool(people, 'window', 0)
  assert.equal(pool.length, 3)
  assert.ok(!pool.some((p) => p.id === 'p001'))
})

test('buildPool：permanent 只排除本 epoch 已中', () => {
  const people = makePeople(4)
  people[0]!.drawnInEpoch = 0 // 本轮(epoch 0)已中
  people[1]!.drawnInEpoch = 1 // 未来轮次，异常数据但不应影响 epoch 0

  const pool0 = buildPool(people, 'permanent', 0)
  assert.equal(pool0.length, 3)
  assert.ok(!pool0.some((p) => p.id === 'p000'), '本轮已中者应被排除')

  const pool1 = buildPool(people, 'permanent', 1)
  assert.equal(pool1.length, 3)
  assert.ok(pool1.some((p) => p.id === 'p000'), '上一轮中过的人本轮应可再抽')
  assert.ok(!pool1.some((p) => p.id === 'p001'), 'epoch 1 已中者应被排除')

  const pool2 = buildPool(people, 'permanent', 2)
  assert.equal(pool2.length, 4, '新 epoch 全部复活')
})

test('applyDrawMarks：single 不改任何标记（D5 决策）', () => {
  const people = makePeople(3)
  const before = JSON.parse(JSON.stringify(people))
  applyDrawMarks(people, 'p001', 'single', 0, 1000)

  assert.equal(people[1]!.windowDrawn, false, '单次模式不应设置 windowDrawn')
  assert.equal(people[1]!.drawnInEpoch, null, '单次模式不应设置 drawnInEpoch')
  assert.equal(people[1]!.totalDrawn, before[1].totalDrawn + 1, '但应累计次数')
  assert.equal(people[1]!.lastDrawnAt, 1000)
})

test('applyDrawMarks：single 模式可连续抽中同一人', () => {
  const people = makePeople(2)
  for (let i = 0; i < 10; i++) {
    applyDrawMarks(people, 'p000', 'single', 0, i)
  }
  assert.equal(people[0]!.totalDrawn, 10)
  assert.equal(buildPool(people, 'single', 0).length, 2, '池子不应缩小')
})

test('applyDrawMarks：window 设置标记', () => {
  const people = makePeople(3)
  applyDrawMarks(people, 'p001', 'window', 0, 1)
  assert.equal(people[1]!.windowDrawn, true)
  assert.equal(buildPool(people, 'window', 0).length, 2)
})

test('applyDrawMarks：permanent 设置 epoch', () => {
  const people = makePeople(3)
  applyDrawMarks(people, 'p001', 'permanent', 5, 1)
  assert.equal(people[1]!.drawnInEpoch, 5)
  assert.equal(buildPool(people, 'permanent', 5).length, 2)
  assert.equal(buildPool(people, 'permanent', 6).length, 3, '新 epoch 全部复活')
})

test('applyDrawMarks：找不到人时抛错', () => {
  assert.throws(() => applyDrawMarks(makePeople(2), 'nope', 'single', 0, 0), /找不到参与者/)
})

test('revertDrawMarks 能完整撤销', () => {
  const people = makePeople(3)
  const snapshot = JSON.parse(JSON.stringify(people))
  const prevLastDrawnAt = people[1]!.lastDrawnAt

  applyDrawMarks(people, 'p001', 'window', 0, 999)
  revertDrawMarks(people, 'p001', 'window', 0, prevLastDrawnAt)

  assert.deepEqual(people, snapshot, '撤销后应恢复原状')
})

test('revertDrawMarks 还原非空的 lastDrawnAt', () => {
  const people = makePeople(2)
  people[0]!.lastDrawnAt = 500
  people[0]!.totalDrawn = 3

  applyDrawMarks(people, 'p000', 'single', 0, 1000)
  assert.equal(people[0]!.lastDrawnAt, 1000)
  assert.equal(people[0]!.totalDrawn, 4)

  revertDrawMarks(people, 'p000', 'single', 0, 500)
  assert.equal(people[0]!.lastDrawnAt, 500, '应还原为抽取前的值')
  assert.equal(people[0]!.totalDrawn, 3)
})

test('revertDrawMarks：不误清其他 epoch 的标记', () => {
  const people = makePeople(2)
  people[0]!.drawnInEpoch = 3
  revertDrawMarks(people, 'p000', 'permanent', 4) // 撤销 epoch 4，但标记属于 3
  assert.equal(people[0]!.drawnInEpoch, 3, '不应清掉其他 epoch 的标记')
})

test('resetWindow 清空窗口标记但不碰 epoch', () => {
  const people = makePeople(3)
  people[0]!.windowDrawn = true
  people[1]!.drawnInEpoch = 2
  resetWindow(people)
  assert.equal(people[0]!.windowDrawn, false)
  assert.equal(people[1]!.drawnInEpoch, 2, '不应影响永久模式标记')
})

test('startNewEpoch 只清永久模式标记，不影响窗口进度', () => {
  const people = makePeople(3)
  people[0]!.drawnInEpoch = 2
  people[1]!.windowDrawn = true
  startNewEpoch(people)
  assert.ok(people.every((p) => p.drawnInEpoch === null))
  assert.equal(people[1]!.windowDrawn, true, '开新轮不应复活窗口模式的已抽名单')
})

test('resetModeProgress 只清当前模式的进度', () => {
  const makeMarked = () => {
    const people = makePeople(3)
    for (const p of people) {
      p.windowDrawn = true
      p.drawnInEpoch = 4
      p.totalDrawn = 7
    }
    return people
  }

  const windowReset = makeMarked()
  resetModeProgress(windowReset, 'window')
  assert.ok(windowReset.every((p) => !p.windowDrawn), '窗口标记应清空')
  assert.ok(windowReset.every((p) => p.drawnInEpoch === 4), '永久标记必须保留')

  const permanentReset = makeMarked()
  resetModeProgress(permanentReset, 'permanent')
  assert.ok(permanentReset.every((p) => p.drawnInEpoch === null), '永久标记应清空')
  assert.ok(permanentReset.every((p) => p.windowDrawn), '窗口标记必须保留')

  const singleReset = makeMarked()
  resetModeProgress(singleReset, 'single')
  assert.ok(singleReset.every((p) => p.windowDrawn && p.drawnInEpoch === 4), '单次模式无状态，不得改动任何标记')

  for (const people of [windowReset, permanentReset, singleReset]) {
    assert.ok(people.every((p) => p.totalDrawn === 7), '统计次数不参与进度重置')
  }
})

test('resetDrawStats 只清累计统计，不动各模式进度', () => {
  const people = makePeople(3)
  for (const p of people) {
    p.totalDrawn = 5
    p.lastDrawnAt = 1234
    p.windowDrawn = true
    p.drawnInEpoch = 2
  }
  resetDrawStats(people)
  assert.ok(people.every((p) => p.totalDrawn === 0 && p.lastDrawnAt === null))
  assert.ok(people.every((p) => p.windowDrawn && p.drawnInEpoch === 2), '进度标记必须保留')
})

test('isEpochComplete 正确判定', () => {
  const people = makePeople(3)
  assert.equal(isEpochComplete(people, 0), false)
  for (const p of people) p.drawnInEpoch = 0
  assert.equal(isEpochComplete(people, 0), true)
  assert.equal(isEpochComplete(people, 1), false, '新 epoch 应未完成')
})

test('isEpochComplete 忽略缺席者', () => {
  const people = makePeople(3)
  people[0]!.drawnInEpoch = 0
  people[1]!.drawnInEpoch = 0
  people[2]!.enabled = false // 缺席，不需要抽
  assert.equal(isEpochComplete(people, 0), true)
})

test('isEpochComplete 空名单返回 false', () => {
  assert.equal(isEpochComplete([], 0), false)
  assert.equal(isEpochComplete([makePerson(0, { enabled: false })], 0), false)
})
