import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  atomicWriteFile,
  atomicWriteJson,
  cleanupTempFiles,
  drawRecordPath,
  finalizeDraw,
  findPendingDraws,
  pendingSummary,
  pruneBackups,
  readHistory,
  readJsonSafe,
  readLauncherState,
  snapshotBeforeWrite,
  writeLauncherState,
  writePending,
} from '../src/app/persistence.ts'
import { drawBatch } from '../src/domain/draw.ts'
import { applyDrawMarks } from '../src/domain/policy.ts'
import { verifyRecord } from '../src/domain/verify.ts'
import { makePeople } from './helpers.ts'

function withTempDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'lottery-persist-'))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('atomicWriteFile：写入并读取', () => {
  withTempDir((dir) => {
    const f = join(dir, 'a.txt')
    atomicWriteFile(f, 'hello 世界')
    assert.equal(readFileSync(f, 'utf8'), 'hello 世界')
  })
})

test('atomicWriteFile：覆盖已有文件', () => {
  withTempDir((dir) => {
    const f = join(dir, 'a.txt')
    atomicWriteFile(f, 'v1')
    atomicWriteFile(f, 'v2')
    assert.equal(readFileSync(f, 'utf8'), 'v2')
  })
})

test('atomicWriteFile：自动创建父目录', () => {
  withTempDir((dir) => {
    const f = join(dir, 'x', 'y', 'z', 'a.txt')
    atomicWriteFile(f, 'deep')
    assert.ok(existsSync(f))
  })
})

test('atomicWriteFile：不残留 .tmp 文件', () => {
  withTempDir((dir) => {
    atomicWriteFile(join(dir, 'a.txt'), 'x')
    const tmps = readdirSync(dir).filter((f) => f.endsWith('.tmp'))
    assert.equal(tmps.length, 0, `残留临时文件: ${tmps.join(', ')}`)
  })
})

test('atomicWriteFile：连续写入 100 次不残留', () => {
  withTempDir((dir) => {
    const f = join(dir, 'a.txt')
    for (let i = 0; i < 100; i++) atomicWriteFile(f, `value-${i}`)
    assert.equal(readFileSync(f, 'utf8'), 'value-99')
    assert.equal(readdirSync(dir).filter((x) => x.endsWith('.tmp')).length, 0)
  })
})

test('atomicWriteJson / readJsonSafe 往返', () => {
  withTempDir((dir) => {
    const f = join(dir, 'a.json')
    const obj = { a: 1, b: '中文', c: [1, 2, 3], d: null }
    atomicWriteJson(f, obj)
    const { value, error } = readJsonSafe<typeof obj>(f)
    assert.equal(error, null)
    assert.deepEqual(value, obj)
  })
})

test('readJsonSafe：文件不存在返回 null 且无错误', () => {
  withTempDir((dir) => {
    const { value, error } = readJsonSafe(join(dir, 'nope.json'))
    assert.equal(value, null)
    assert.equal(error, null)
  })
})

test('readJsonSafe：损坏 JSON 不抛异常', () => {
  withTempDir((dir) => {
    const f = join(dir, 'bad.json')
    writeFileSync(f, '{ invalid json')
    const { value, error } = readJsonSafe(f)
    assert.equal(value, null)
    assert.ok(error, '应返回错误信息')
  })
})

// ─────────────────────────────────────────────────────────────
// 两阶段提交
// ─────────────────────────────────────────────────────────────

function batchFixture(dir: string, count = 3) {
  const people = makePeople(5)
  const records = drawBatch(people, 'permanent', 8, count, { id: 'batch', now: 1234 }).map((r) => r.record)
  const record = records[0]!
  const { id, at, chosenId, epoch, mode } = record
  const payload = { id, at, chosenId, epoch, mode, record, records }
  const roster = { rosterFile: join(dir, 'roster.json'), backupDir: join(dir, 'backup'), people }
  return { history: join(dir, 'history'), payload, roster }
}

test('批次确认：只写一个历史文件，漏标拒绝提交，完整名单与逐人凭据可恢复', () => {
  withTempDir((dir) => {
    const { history, payload, roster } = batchFixture(dir)
    writePending(history, payload.id, payload)
    assert.deepEqual(readdirSync(history), ['batch.json'])
    const pending = findPendingDraws(history)
    assert.equal(pending.length, 1)
    const item = pendingSummary(pending[0]!.draw)
    assert.deepEqual(item.chosenIds, payload.records.map((r) => r.chosenId))
    assert.equal(item.chosenId, item.chosenIds[0])
    assert.equal(item.epoch, 8)
    assert.equal(item.mode, 'permanent')
    applyDrawMarks(roster.people, item.chosenId, item.mode, item.epoch, item.at)
    assert.throws(() => finalizeDraw(history, item.id, 'confirmed', roster), /标记不完整/)
    assert.equal(existsSync(roster.rosterFile), false)
    assert.equal(findPendingDraws(history).length, 1)
    for (const id of item.chosenIds.slice(1)) applyDrawMarks(roster.people, id, item.mode, item.epoch, item.at)
    finalizeDraw(history, item.id, 'confirmed', roster)
    const saved = readJsonSafe<typeof roster & { lastConfirmedDrawId: string }>(roster.rosterFile).value!
    assert.deepEqual(saved.people, roster.people)
    assert.equal(saved.lastConfirmedDrawId, item.id)
    const confirmed = readHistory(history)[0]!.draw
    assert.equal(confirmed.status, 'confirmed')
    assert.equal(confirmed.records?.length, 3)
    assert.ok(confirmed.records?.every((record) => record.status === 'confirmed' && verifyRecord(record).ok))
    assert.deepEqual(confirmed.record, confirmed.records?.[0])

    // 模拟进程在名单 rename 成功、历史 rename 之前退出，恢复不能再次应用中奖计数。
    atomicWriteJson(drawRecordPath(history, item.id), pending[0]!.draw)
    assert.deepEqual(findPendingDraws(history, saved.lastConfirmedDrawId), [])
    assert.deepEqual(readHistory(history)[0]!.draw, confirmed)
    assert.deepEqual(readJsonSafe(roster.rosterFile).value, saved)
  })
})

test('整批作废不修改名单，单人仍保持原记录格式', () => {
  withTempDir((dir) => {
    const { history, payload, roster } = batchFixture(dir, 2)
    writePending(history, payload.id, payload)
    writePending(history, payload.id, payload)
    finalizeDraw(history, payload.id, 'voided')
    assert.throws(() => writePending(history, payload.id, payload), /已存在/)
    const entry = readHistory(history)[0]!.draw
    assert.equal(entry.status, 'voided')
    assert.equal(entry.records?.length, 2)
    assert.ok(entry.records?.every((record) => record.status === 'voided' && verifyRecord(record).ok))
    assert.equal(existsSync(roster.rosterFile), false)
    assert.deepEqual(findPendingDraws(history), [])
    const single = { id: 'solo', at: 3, mode: 'window', epoch: 0, chosenId: 'p1', record: {} }
    writePending(history, single.id, single)
    const legacy = findPendingDraws(history)[0]!.draw
    assert.deepEqual(legacy, { ...single, status: 'pending' })
    assert.deepEqual(pendingSummary(legacy).chosenIds, ['p1'])
  })
})

test('批次校验：不接受篡改凭据或把同一初始池的两次抽取拼成一批', () => {
  withTempDir((dir) => {
    const { history, payload } = batchFixture(dir)
    const first = payload.record
    const altered = { ...payload.records[1]!, seedCommit: 'invalid' }
    for (const records of [[first, altered], [first, { ...first, id: 'other' }]]) {
      assert.throws(() => writePending(history, payload.id, { ...payload, records }), /批次/)
    }
    assert.deepEqual(readHistory(history), [])
  })
})

test('两阶段提交：pending → confirmed', () => {
  withTempDir((dir) => {
    const history = join(dir, 'history')
    writePending(history, 'draw-1', {
      id: 'draw-1',
      at: 1000,
      mode: 'permanent',
      epoch: 0,
      chosenId: 'p000',
      record: { chosenId: 'p000' },
    })

    assert.equal(findPendingDraws(history).length, 1, '应有一条 pending')

    finalizeDraw(history, 'draw-1', 'confirmed')

    assert.equal(findPendingDraws(history).length, 0, '确认后不应再有 pending')
    const history2 = readHistory(history)
    assert.equal(history2.length, 1)
    assert.equal(history2[0]!.draw.status, 'confirmed')
  })
})

test('两阶段提交：pending → voided', () => {
  withTempDir((dir) => {
    const history = join(dir, 'history')
    writePending(history, 'draw-2', {
      id: 'draw-2', at: 1, mode: 'window', epoch: 0, chosenId: 'p001', record: {},
    })
    finalizeDraw(history, 'draw-2', 'voided')
    assert.equal(readHistory(history)[0]!.draw.status, 'voided')
  })
})

test('两阶段提交：确认不存在的记录抛错', () => {
  withTempDir((dir) => {
    assert.throws(() => finalizeDraw(join(dir, 'h'), 'nope', 'confirmed'), /记录不存在/)
  })
})

test('崩溃恢复：断电时 pending 记录仍可检出', () => {
  withTempDir((dir) => {
    const history = join(dir, 'history')
    // 模拟：写了 pending，但进程在确认前被杀
    for (let i = 0; i < 3; i++) {
      writePending(history, `draw-${i}`, {
        id: `draw-${i}`, at: i, mode: 'permanent', epoch: 0,
        chosenId: `p00${i}`, record: {},
      })
    }
    const pending = findPendingDraws(history)
    assert.equal(pending.length, 3, '三条都应被检出为 pending')
    assert.ok(pending.every((p) => p.draw.status === 'pending'))
  })
})

test('崩溃恢复：已确认记录不会被误判为 pending', () => {
  withTempDir((dir) => {
    const history = join(dir, 'history')
    writePending(history, 'a', { id: 'a', at: 1, mode: 'permanent', epoch: 0, chosenId: 'p1', record: {} })
    writePending(history, 'b', { id: 'b', at: 2, mode: 'permanent', epoch: 0, chosenId: 'p2', record: {} })
    finalizeDraw(history, 'a', 'confirmed')
    const pending = findPendingDraws(history)
    assert.equal(pending.length, 1)
    assert.equal(pending[0]!.draw.id, 'b')
  })
})

test('readHistory：空目录返回空数组', () => {
  withTempDir((dir) => {
    assert.deepEqual(readHistory(join(dir, 'nope')), [])
  })
})

test('drawRecordPath：非法字符被替换（防路径穿越）', () => {
  const dir = 'C:\\h'
  for (const evil of [
    '../../etc/passwd',
    '..\\..\\windows\\system32',
    'a/../../b',
    '..',
    '.',
    '',
    'x\u0000y',
    'CON',
    'a:b:c',
  ]) {
    const p = drawRecordPath(dir, evil)
    assert.ok(!p.includes('..'), `路径含 ..: ${p}`)
    assert.ok(p.startsWith(dir), `逃出目录: ${p}`)
    assert.match(p, /\.json$/)
  }
})

test('drawRecordPath：合法 id 保持不变', () => {
  const p = drawRecordPath('C:\\h', 'draw-mxga403w-d0acc5f8')
  assert.match(p, /draw-mxga403w-d0acc5f8\.json$/)
})

// ─────────────────────────────────────────────────────────────
// 备份
// ─────────────────────────────────────────────────────────────

test('snapshotBeforeWrite：文件不存在时跳过', () => {
  withTempDir((dir) => {
    snapshotBeforeWrite(join(dir, 'backup'), join(dir, 'nope.json'))
    assert.ok(!existsSync(join(dir, 'backup')) || readdirSync(join(dir, 'backup')).length === 0)
  })
})

test('snapshotBeforeWrite：创建备份副本', () => {
  withTempDir((dir) => {
    const f = join(dir, 'data.json')
    writeFileSync(f, '{"v":1}')
    const backup = join(dir, 'backup')
    snapshotBeforeWrite(backup, f)
    const files = readdirSync(backup)
    assert.equal(files.length, 1)
    assert.match(files[0]!, /^data\.json\./)
    assert.equal(readFileSync(join(backup, files[0]!), 'utf8'), '{"v":1}')
  })
})

test('pruneBackups：超出份数时删除最旧的', () => {
  withTempDir((dir) => {
    const backup = join(dir, 'backup')
    mkdirSync(backup, { recursive: true })
    for (let i = 0; i < 10; i++) {
      writeFileSync(join(backup, `data.json.2026-01-0${i}`), `v${i}`)
    }
    pruneBackups(backup, 'data.json', 3)
    const left = readdirSync(backup).sort()
    assert.equal(left.length, 3, `应保留 3 份，实际 ${left.length}`)
    assert.ok(left[0]!.endsWith('2026-01-07'), `最旧的应被删除，实际保留: ${left.join(', ')}`)
  })
})

test('pruneBackups：不误删其他文件的备份', () => {
  withTempDir((dir) => {
    const backup = join(dir, 'backup')
    mkdirSync(backup, { recursive: true })
    writeFileSync(join(backup, 'a.json.2026-01-01'), 'a')
    writeFileSync(join(backup, 'b.json.2026-01-01'), 'b')
    writeFileSync(join(backup, 'b.json.2026-01-02'), 'b')
    pruneBackups(backup, 'a.json', 1)
    const left = readdirSync(backup)
    assert.equal(left.filter((f) => f.startsWith('a.json')).length, 1)
    assert.equal(left.filter((f) => f.startsWith('b.json')).length, 2, 'b 的备份不应受影响')
  })
})

// ─────────────────────────────────────────────────────────────
// 临时文件清理
// ─────────────────────────────────────────────────────────────

test('cleanupTempFiles：清理旧的 .tmp，保留新的', () => {
  withTempDir((dir) => {
    const oldTmp = join(dir, 'old.tmp')
    const newTmp = join(dir, 'new.tmp')
    writeFileSync(oldTmp, 'x')
    writeFileSync(newTmp, 'y')
    // 把 old.tmp 的修改时间设到 10 分钟前
    utimesSync(oldTmp, new Date(Date.now() - 600_000), new Date(Date.now() - 600_000))

    const removed = cleanupTempFiles(dir, 60_000)
    assert.equal(removed, 1)
    assert.ok(!existsSync(oldTmp), '旧临时文件应被删除')
    assert.ok(existsSync(newTmp), '新临时文件应保留')
  })
})

test('cleanupTempFiles：目录不存在返回 0', () => {
  withTempDir((dir) => {
    assert.equal(cleanupTempFiles(join(dir, 'nope')), 0)
  })
})

// ─────────────────────────────────────────────────────────────
// state.json
// ─────────────────────────────────────────────────────────────

test('launcher state 读写往返', () => {
  withTempDir((dir) => {
    const f = join(dir, 'state.json')
    const state = { active: '1.4.2', previous: '1.4.1', bootAttempts: 0, launcherVersion: '1.0.0' }
    writeLauncherState(f, state)
    assert.deepEqual(readLauncherState(f), state)
  })
})

test('launcher state：不存在时返回 null', () => {
  withTempDir((dir) => {
    assert.equal(readLauncherState(join(dir, 'nope.json')), null)
  })
})

test('launcher state：支持数据目录重定向字段', () => {
  withTempDir((dir) => {
    const f = join(dir, 'state.json')
    writeLauncherState(f, {
      active: '1.0.0', previous: null, bootAttempts: 0,
      launcherVersion: '1.0.0', dataRoot: 'E:\\LotteryData',
    })
    assert.equal(readLauncherState(f)?.dataRoot, 'E:\\LotteryData')
  })
})
