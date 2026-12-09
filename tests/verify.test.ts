import { test } from 'node:test'
import assert from 'node:assert/strict'
import { draw } from '../src/domain/draw.ts'
import { formatVerifyResult, verifyRecord } from '../src/domain/verify.ts'
import { toHex, sha256 } from '../src/domain/sha256.ts'
import { makePeople } from './helpers.ts'
import type { DrawRecord } from '../src/domain/types.ts'

const fixedSeed = (fill: number): Uint8Array => new Uint8Array(32).fill(fill)
const fixedNonce = (fill: number): Uint8Array => new Uint8Array(16).fill(fill)

function makeRecord(fill = 1, n = 30): DrawRecord {
  return draw(makePeople(n), 'single', 0, {
    seedBytes: fixedSeed(fill),
    nonceBytes: fixedNonce(fill),
    now: 1000,
    id: `r${fill}`,
  }).record
}

test('verifyRecord：合法记录通过全部检查', () => {
  const record = makeRecord()
  const result = verifyRecord(record)
  assert.equal(result.ok, true, formatVerifyResult(result))
  assert.equal(result.checks.length, 6)
  assert.ok(result.checks.every((c) => c.ok))
  assert.equal(result.recomputedChosenId, record.chosenId)
})

test('verifyRecord：100 条不同记录全部通过', () => {
  for (let i = 0; i < 100; i++) {
    const record = makeRecord(i, 45)
    const result = verifyRecord(record)
    assert.equal(result.ok, true, `第 ${i} 条: ${formatVerifyResult(result)}`)
  }
})

test('篡改检测：改动 chosenId 必须被发现', () => {
  const record = makeRecord(5)
  const other = record.eligible.find((id) => id !== record.chosenId)!
  const tampered: DrawRecord = { ...record, chosenId: other }

  const result = verifyRecord(tampered)
  assert.equal(result.ok, false, '篡改结果必须被检出')
  const recalc = result.checks.find((c) => c.name === '结果复算')!
  assert.equal(recalc.ok, false)
  assert.equal(result.recomputedChosenId, record.chosenId, '复算应得回真实结果')
})

test('篡改检测：改动 seed 必须被发现（种子承诺失配）', () => {
  const record = makeRecord(6)
  const tampered: DrawRecord = { ...record, seed: toHex(new Uint8Array(32).fill(0xff)) }

  const result = verifyRecord(tampered)
  assert.equal(result.ok, false)
  const commit = result.checks.find((c) => c.name === '种子承诺')!
  assert.equal(commit.ok, false, '种子与承诺应不匹配')
})

test('篡改检测：改动 nonce 必须被发现（复算不符）', () => {
  const record = makeRecord(7)
  const tampered: DrawRecord = { ...record, nonce: toHex(new Uint8Array(16).fill(0xaa)) }

  const result = verifyRecord(tampered)
  assert.equal(result.ok, false)
  const recalc = result.checks.find((c) => c.name === '结果复算')!
  assert.equal(recalc.ok, false)
})

test('篡改检测：改动 eligible 必须被发现（哈希失配）', () => {
  const record = makeRecord(8, 20)
  const tampered: DrawRecord = { ...record, eligible: record.eligible.slice(0, 10) }

  const result = verifyRecord(tampered)
  assert.equal(result.ok, false)
  const hashCheck = result.checks.find((c) => c.name === '参与池哈希')!
  assert.equal(hashCheck.ok, false)
})

test('篡改检测：打乱 eligible 顺序必须被发现', () => {
  const record = makeRecord(9, 10)
  const shuffled = [...record.eligible].reverse()
  const tampered: DrawRecord = { ...record, eligible: shuffled }

  const result = verifyRecord(tampered)
  assert.equal(result.ok, false)
  const orderCheck = result.checks.find((c) => c.name === '参与池顺序规范化')!
  assert.equal(orderCheck.ok, false, '未排序的参与池应被拒绝')
})

test('篡改检测：改动权重必须被发现（复算不符）', () => {
  const record = makeRecord(10, 15)
  const altered: Record<string, number> = {}
  for (const id of record.eligible) altered[id] = id === record.chosenId ? 1 : 100
  const tampered: DrawRecord = { ...record, weights: altered }

  const result = verifyRecord(tampered)
  assert.equal(result.ok, false)
})

test('篡改检测：chosenId 不在池内必须被发现', () => {
  const record = makeRecord(11, 10)
  const tampered: DrawRecord = { ...record, chosenId: 'not-in-pool' }
  const result = verifyRecord(tampered)
  assert.equal(result.ok, false)
  const inPool = result.checks.find((c) => c.name === '中奖者在池内')!
  assert.equal(inPool.ok, false)
})

test('篡改检测：缺少权重必须被发现', () => {
  const record = makeRecord(12, 10)
  const partial: Record<string, number> = {}
  for (const id of record.eligible.slice(0, 5)) partial[id] = record.weights[id]!
  const tampered: DrawRecord = { ...record, weights: partial }
  const result = verifyRecord(tampered)
  assert.equal(result.ok, false)
  const wc = result.checks.find((c) => c.name === '权重完整性')!
  assert.equal(wc.ok, false)
})

test('篡改检测：非法 hex 种子不崩溃', () => {
  const record = makeRecord(13)
  const tampered: DrawRecord = { ...record, seed: 'zzzz' }
  const result = verifyRecord(tampered)
  assert.equal(result.ok, false, '应优雅失败而不是抛异常')
})

test('formatVerifyResult 输出可读', () => {
  const ok = formatVerifyResult(verifyRecord(makeRecord(14)))
  assert.match(ok, /✓ 验证通过/)
  assert.match(ok, /种子承诺/)

  const record = makeRecord(15)
  const bad = formatVerifyResult(
    verifyRecord({ ...record, chosenId: record.eligible.find((id) => id !== record.chosenId)! }),
  )
  assert.match(bad, /✗ 验证失败/)
})

test('端到端：抽取 → 序列化 → 反序列化 → 验证', () => {
  const record = makeRecord(16, 50)
  const json = JSON.stringify(record)
  const restored = JSON.parse(json) as DrawRecord
  const result = verifyRecord(restored)
  assert.equal(result.ok, true, 'JSON 往返后仍应可验证')
})

test('端到端：篡改序列化数据后验证失败', () => {
  const record = makeRecord(17, 50)
  const obj = JSON.parse(JSON.stringify(record))
  obj.chosenId = obj.eligible[0] === obj.chosenId ? obj.eligible[1] : obj.eligible[0]
  const result = verifyRecord(obj as DrawRecord)
  assert.equal(result.ok, false)
})
