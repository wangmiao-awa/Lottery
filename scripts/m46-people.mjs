// people.ts: default weight 10 for imports
import fs from 'node:fs'
const file = 'src/app/people.ts'
let t = fs.readFileSync(file, 'utf8')
let fail = 0
const apply = (name, from, to) => {
  if (!t.includes(from)) { console.log(`MISS ${name}`); fail++; return }
  t = t.replace(from, to)
  console.log(`OK ${name}`)
}

apply(
  'buildRosterFromNames 默认权重 10',
  `/** 由纯名单数组构建完整 people（覆盖式：全部重置为未抽/权重 1/在场） */
export function buildRosterFromNames(names: string[]): ManagedPerson[] {
  const ids = assignIds(names.length)
  return names.map((n, i) => makePerson(ids[i]!, n))
}`,
  `/**
 * 由纯名单数组构建完整 people（覆盖式：全部重置为未抽/在场）。
 * 默认权重 10（用户确认：导入后的默认权重设置为 10）。
 */
export function buildRosterFromNames(names: string[], defaultWeight = 10): ManagedPerson[] {
  const ids = assignIds(names.length)
  return names.map((n, i) => makePerson(ids[i]!, n, defaultWeight))
}`,
)

fs.writeFileSync(file, t, 'utf8')
console.log(fail === 0 ? 'people.ts 完成' : fail + ' 处未命中')
