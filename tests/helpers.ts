import type { Person } from '../src/domain/types.ts'

/** 构造测试用参与者 */
export function makePerson(
  i: number,
  overrides: Partial<Person> = {},
): Person {
  return {
    id: `p${String(i).padStart(3, '0')}`,
    name: `人员${i + 1}`,
    weight: 1,
    enabled: true,
    drawnInEpoch: null,
    windowDrawn: false,
    totalDrawn: 0,
    lastDrawnAt: null,
    ...overrides,
  }
}

/** 构造 n 个等权参与者 */
export function makePeople(n: number): Person[] {
  return Array.from({ length: n }, (_, i) => makePerson(i))
}

/**
 * 卡方检验。返回 { chi2, df, critical }。
 * critical 取 α=0.05 的临界值（近似，够用）。
 */
export function chiSquare(
  observed: readonly number[],
  expected: readonly number[],
): { chi2: number; df: number } {
  let chi2 = 0
  for (let i = 0; i < observed.length; i++) {
    const e = expected[i]!
    chi2 += ((observed[i]! - e) ** 2) / e
  }
  return { chi2, df: observed.length - 1 }
}

/**
 * 卡方分布临界值的 Wilson–Hilferty 近似。
 * @param alpha 显著性水平，默认 0.05
 */
export function chiSquareCritical(df: number, alpha = 0.05): number {
  // 标准正态上分位（常用值）
  const z =
    alpha === 0.05 ? 1.6448536269514722
    : alpha === 0.01 ? 2.3263478740408408
    : alpha === 0.001 ? 3.090232306167813
    : alpha === 0.1 ? 1.2815515655446004
    : 1.6448536269514722
  const h = 2 / (9 * df)
  return df * Math.pow(1 - h + z * Math.sqrt(h), 3)
}

/** 兼容旧名 */
export const chiSquareCritical005 = (df: number): number => chiSquareCritical(df, 0.05)

/** 统计频次 */
export function tally(ids: readonly string[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const id of ids) m.set(id, (m.get(id) ?? 0) + 1)
  return m
}
