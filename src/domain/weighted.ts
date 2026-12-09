/**
 * 加权抽样 —— 拒绝采样，消除模偏。
 *
 * ❌ 错误做法：`Math.floor(Math.random() * sum)`
 *    浮点分布不均 + 取整，会系统性扭曲权重。
 *
 * ❌ 次错做法：`rand32() % sum`
 *    当 2³² 不能被 sum 整除时，靠前的权重会获得略多概率（模偏）。
 *
 * ✅ 正确做法：拒绝采样
 *    只接受落在 [0, floor(2³²/sum)·sum) 区间内的随机数，
 *    丢弃会导致偏斜的尾部，剩余区间可整除，分布严格均匀。
 */

import type { Person } from './types.ts'

const TWO_POW_32 = 0x1_0000_0000

/** 校验池与权重，非法输入尽早失败。返回权重总和。 */
export function validatePool(pool: readonly Person[]): number {
  if (pool.length === 0) throw new Error('参与池为空')
  let sum = 0
  for (const p of pool) {
    if (!Number.isInteger(p.weight) || p.weight < 1 || p.weight > 100) {
      throw new Error(`权重必须是 1–100 的整数，${p.name || p.id} 的权重为 ${p.weight}`)
    }
    sum += p.weight
  }
  if (sum > TWO_POW_32) throw new Error(`权重总和 ${sum} 超出 32 位上限`)
  return sum
}

/**
 * 从池中按权重抽取一人。
 *
 * @param pool 已按 id 升序排列（顺序必须规范化，否则不可复现）
 * @param rand32 返回 [0, 2³²) 均匀整数的函数
 */
export function pickWeighted(
  pool: readonly Person[],
  rand32: () => number,
): Person {
  const sum = validatePool(pool)

  // 可整除的安全区间上限；超出部分会引入模偏，必须丢弃
  const limit = Math.floor(TWO_POW_32 / sum) * sum

  let r: number
  do {
    r = rand32()
  } while (r >= limit)

  let acc = r % sum
  for (const p of pool) {
    if (acc < p.weight) return p
    acc -= p.weight
  }
  // 数学上不可达：acc < sum 且权重和为 sum
  throw new Error('pickWeighted: 不可达分支')
}

/** 按 id 升序排序（码点序，与 locale 无关） */
export function sortById(people: readonly Person[]): Person[] {
  return [...people].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/**
 * 计算每个人在当前池中的实际概率（百分比）。
 * 用于控制台展示 —— 这是数据，不是可视化。
 */
export function probabilities(pool: readonly Person[]): Map<string, number> {
  const sum = validatePool(pool)
  const out = new Map<string, number>()
  for (const p of pool) out.set(p.id, (p.weight / sum) * 100)
  return out
}
