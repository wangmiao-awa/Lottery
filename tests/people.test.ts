import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildRosterFromNames,
  deleteConfirmMessage,
  makePerson,
  parseNamesRows,
  parseNamesTxt,
  rosterStats,
} from '../src/app/people.ts'

test('parseNamesTxt：回车与空格混合分隔', () => {
  const { names, errors } = parseNamesTxt('张三 李四\n王五\t赵六  孙七')
  assert.equal(errors.length, 0)
  assert.deepEqual(names, ['张三', '李四', '王五', '赵六', '孙七'])
})

test('parseNamesTxt：全角空格也是分隔符', () => {
  const { names } = parseNamesTxt('张三\u3000李四')
  assert.deepEqual(names, ['张三', '李四'])
})

test('parseNamesTxt：超长项跳过并报错', () => {
  const long = '这是一个明显超过二十个字符的句子它不是人名而是一段被误粘贴的文字内容'
  const { names, errors } = parseNamesTxt(`张三 ${long} 李四`)
  assert.equal(names.length, 2)
  assert.equal(errors.length, 1)
  assert.match(errors[0]!, /超过 20 字符/)
})

test('parseNamesTxt：空输入报错', () => {
  const { errors } = parseNamesTxt('   \n  ')
  assert.ok(errors.some((e) => /没有解析到/.test(e)))
})

test('parseNamesRows：取非空单元格最多的列', () => {
  const rows = [
    ['张三', '备注甲', 1],
    ['李四', '备注乙', 2],
    ['王五', null, 3],
  ]
  const { names } = parseNamesRows(rows)
  assert.deepEqual(names, ['张三', '李四', '王五'])
})

test('parseNamesRows：数字单元格转字符串', () => {
  const rows = [[1], [2], [3]]
  const { names } = parseNamesRows(rows)
  assert.deepEqual(names, ['1', '2', '3'])
})

test('parseNamesRows：空表报错', () => {
  const { errors } = parseNamesRows([])
  assert.ok(errors.some((e) => /表格为空/.test(e)))
})

test('parseNamesRows：全空列报错', () => {
  const { errors } = parseNamesRows([['', ''], [null, null]])
  assert.ok(errors.some((e) => /没有找到/.test(e)))
})

test('buildRosterFromNames：id 顺序分配，状态归零', () => {
  const people = buildRosterFromNames(['甲', '乙', '丙'])
  assert.equal(people.length, 3)
  assert.equal(people[0]!.id, 'p001')
  assert.equal(people[2]!.id, 'p003')
  assert.equal(people[0]!.windowDrawn, false)
  assert.equal(people[0]!.drawnInEpoch, null)
  assert.equal(people[0]!.weight, 10)
  assert.equal(people[0]!.enabled, true)
})

test('deleteConfirmMessage：有历史警示更长', () => {
  const withHist = deleteConfirmMessage('张三', true)
  const without = deleteConfirmMessage('李四', false)
  assert.match(withHist, /抽中历史/)
  assert.ok(withHist.length > without.length)
})

test('rosterStats：window 模式统计已抽/剩余', () => {
  const people = [
    makePerson('p001', '甲'),
    makePerson('p002', '乙'),
    makePerson('p003', '丙', 1, false), // 缺席
  ]
  people[0]!.windowDrawn = true
  const s = rosterStats(people, 'window', 0, 1)
  assert.equal(s.total, 3)
  assert.equal(s.enabled, 2)
  assert.equal(s.drawn, 1)
  assert.equal(s.remain, 1)
})

test('rosterStats：permanent 按 epoch 判定', () => {
  const people = [makePerson('p001', '甲'), makePerson('p002', '乙')]
  people[0]!.drawnInEpoch = 0
  const s = rosterStats(people, 'permanent', 0, 1)
  assert.equal(s.drawn, 1)
  assert.equal(s.remain, 1)
  // 新 epoch：全部复活
  const s2 = rosterStats(people, 'permanent', 1, 1)
  assert.equal(s2.remain, 2)
})

test('rosterStats：single 模式剩余=在场（无放回不适用）', () => {
  const people = [makePerson('p001', '甲'), makePerson('p002', '乙')]
  people[0]!.windowDrawn = true
  const s = rosterStats(people, 'single', 0, 5)
  assert.equal(s.remain, 2)
  assert.equal(s.drawn, 5) // single 显示抽的次数
})

test('rosterStats：平均概率 = 100/可抽池', () => {
  const people = Array.from({ length: 4 }, (_, i) => makePerson(`p00${i + 1}`, `P${i}`))
  const s = rosterStats(people, 'window', 0, 0)
  assert.ok(Math.abs(s.avgProb - 25) < 1e-9)
})

test('makePerson：默认权重 1 在场', () => {
  const p = makePerson('p001', '张三')
  assert.equal(p.weight, 1)
  assert.equal(p.enabled, true)
})
