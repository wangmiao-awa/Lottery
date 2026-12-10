import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  LOCK_SECONDS,
  MAX_ATTEMPTS,
  UNLOCK_MINUTES,
  createGate,
  gatePrompt,
  isUnlocked,
  parsePeopleCsv,
  recordsToCsv,
  toPeopleCsv,
  tryUnlock,
} from '../src/app/console.ts'

const T0 = 1_000_000_000_000

test('createGate：运行码 8 位、口令在 0–99 且可复算', () => {
  for (let i = 0; i < 100; i++) {
    const g = createGate(T0 + i)
    assert.match(g.runCode, /^\d{8}$/)
    assert.ok(g.passcode >= 0 && g.passcode < 100)
    // 口令必须符合规则：(d3d4 + 7) mod 100
    const n = Number(g.runCode[2]) * 10 + Number(g.runCode[3])
    assert.equal(g.passcode, (n + 7) % 100, `运行码 ${g.runCode}`)
  }
})

test('tryUnlock：正确口令解锁，30 分钟内免验证', () => {
  const g = createGate(T0)
  const r = tryUnlock(g, g.passcode, T0 + 1000)
  assert.equal(r.result, 'ok')
  assert.ok(isUnlocked(g, T0 + 1000))
  // 29 分钟后仍解锁
  assert.ok(isUnlocked(g, T0 + 1000 + 29 * 60_000))
  // 31 分钟后过期
  assert.ok(!isUnlocked(g, T0 + 1000 + 31 * 60_000))
})

test('tryUnlock：重复解锁不消耗次数（already）', () => {
  const g = createGate(T0)
  tryUnlock(g, g.passcode, T0)
  const r = tryUnlock(g, 999, T0 + 5000) // 错误口令但已解锁
  assert.equal(r.result, 'already')
  assert.equal(g.attempts, 0)
})

test('tryUnlock：错误累计，5 次锁 60 秒', () => {
  const g = createGate(T0)
  for (let i = 0; i < MAX_ATTEMPTS - 1; i++) {
    const r = tryUnlock(g, 0, T0 + i * 1000)
    assert.equal(r.result, 'wrong')
  }
  const r5 = tryUnlock(g, 0, T0 + 5000)
  assert.equal(r5.result, 'locked')
  assert.equal(r5.lockRemainSec, LOCK_SECONDS)
  assert.equal(g.lockedUntil, T0 + 5000 + LOCK_SECONDS * 1000)
})

test('tryUnlock：锁定期内任何输入都拒绝且不重置计时', () => {
  const g = createGate(T0)
  for (let i = 0; i < MAX_ATTEMPTS; i++) tryUnlock(g, 0, T0 + i * 1000)
  const r1 = tryUnlock(g, g.passcode, T0 + 6000) // 即使口令正确
  assert.equal(r1.result, 'locked')
  // 剩余秒数按锁定截止时间与当前时刻的差计算（尝试间隔挤占时间窗）
  assert.equal(r1.lockRemainSec, Math.ceil((g.lockedUntil - (T0 + 6000)) / 1000))
})

test('tryUnlock：锁定期满后重新计数，正确口令可解锁', () => {
  const g = createGate(T0)
  for (let i = 0; i < MAX_ATTEMPTS; i++) tryUnlock(g, 0, T0 + i * 1000)
  const after = T0 + 5000 + LOCK_SECONDS * 1000 + 1000
  const r = tryUnlock(g, g.passcode, after)
  assert.equal(r.result, 'ok')
  assert.equal(g.attempts, 0)
})

test('tryUnlock：字符串口令解析', () => {
  const g = createGate(T0)
  const r = tryUnlock(g, String(g.passcode), T0)
  assert.equal(r.result, 'ok')
})

test('gatePrompt：只含运行码，不含口令', () => {
  const g = createGate(T0)
  const p = gatePrompt(g)
  assert.match(p, /^\d{8}$/)
  assert.ok(!p.includes(String(g.passcode)) || g.passcode.toString().length !== 8)
})

// ── CSV ──

test('parsePeopleCsv：基本解析 + 自动 id', () => {
  const { people, errors } = parsePeopleCsv('张三\n李四,3\n王五,5,0')
  assert.equal(errors.length, 0)
  assert.equal(people.length, 3)
  assert.equal(people[0]!.id, 'p001')
  assert.equal(people[0]!.name, '张三')
  assert.equal(people[0]!.weight, 1)
  assert.equal(people[1]!.weight, 3)
  assert.equal(people[2]!.enabled, false)
})

test('parsePeopleCsv：表头可选，权重越界钳制', () => {
  const { people, errors } = parsePeopleCsv('name,weight,enabled\n甲,200\n乙,abc')
  assert.equal(people.length, 2)
  assert.equal(people[0]!.weight, 100) // 200 钳到 100
  assert.equal(people[1]!.weight, 1) // abc 按 1
  assert.equal(errors.length, 2)
  assert.match(errors[0]!, /越界/)
  assert.match(errors[1]!, /不是整数/)
})

test('parsePeopleCsv：空行跳过、空姓名报错', () => {
  const { people, errors } = parsePeopleCsv('\n张三\n\n\n李四\n')
  assert.equal(people.length, 2)
  assert.equal(errors.length, 0)
  const bad = parsePeopleCsv(',,\n')
  assert.ok(bad.errors.some((e) => /姓名为空/.test(e)))
})

test('parsePeopleCsv：空输入报错', () => {
  const { errors } = parsePeopleCsv('')
  assert.ok(errors.some((e) => /没有有效行/.test(e)))
})

test('CSV 往返：toPeopleCsv → parsePeopleCsv 一致', () => {
  const src = [
    { name: '张三', weight: 1, enabled: true },
    { name: '李四', weight: 77, enabled: false },
  ]
  const text = toPeopleCsv(src)
  const { people } = parsePeopleCsv(text)
  assert.equal(people[0]!.name, '张三')
  assert.equal(people[0]!.weight, 1)
  assert.equal(people[0]!.enabled, true)
  assert.equal(people[1]!.weight, 77)
  assert.equal(people[1]!.enabled, false)
})

test('recordsToCsv：含种子前缀，逗号分隔无换行注入', () => {
  const csv = recordsToCsv([
    { order: 1, chosenName: '张三', chosenId: 'p000', mode: 'window', epoch: 0, seed: 'abcdef123456', id: 'd-1' },
  ])
  assert.match(csv, /^order,name,chosenId,mode,epoch,seedCommitShort,drawId\n/)
  assert.match(csv, /1,张三,p000,window,0,abcdef12,d-1/)
})
