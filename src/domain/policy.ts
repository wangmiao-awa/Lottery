/**
 * 三种模式的参与池策略。
 *
 * 关键设计：不是三份名单，而是「一份人员表 + 一个轮次」。
 * 否则数据必然打架。
 */

import type { Mode, Person } from './types.ts'

/**
 * 构建参与池。
 *
 * | 模式       | 参与池                    | 抽中后动作             |
 * |-----------|--------------------------|----------------------|
 * | single    | 全员（enabled）           | 不改任何标记           |
 * | window    | 全员 − 本窗口已中          | windowDrawn = true    |
 * | permanent | 全员 − 本轮已中            | drawnInEpoch = epoch  |
 */
export function buildPool(
  people: readonly Person[],
  mode: Mode,
  epoch: number,
): Person[] {
  const base = people.filter((p) => p.enabled)
  switch (mode) {
    case 'single':
      return base
    case 'window':
      return base.filter((p) => !p.windowDrawn)
    case 'permanent':
      return base.filter((p) => p.drawnInEpoch !== epoch)
  }
}

/**
 * 应用抽取结果到人员标记（原地修改）。
 *
 * ⚠️ 单次模式不做任何修改 —— 这是 D5 决策。
 */
export function applyDrawMarks(
  people: Person[],
  winnerId: string,
  mode: Mode,
  epoch: number,
  now: number,
): void {
  const p = people.find((x) => x.id === winnerId)
  if (!p) throw new Error(`找不到参与者: ${winnerId}`)

  p.totalDrawn += 1
  p.lastDrawnAt = now

  switch (mode) {
    case 'single':
      // 刻意什么都不做：单次模式完全无状态
      break
    case 'window':
      p.windowDrawn = true
      break
    case 'permanent':
      p.drawnInEpoch = epoch
      break
  }
}

/**
 * 撤销一次抽取对标记的影响。
 *
 * @param prevLastDrawnAt 撤销前的 lastDrawnAt（用于精确还原）。
 *   调用方应保存 applyDrawMarks 之前的快照值。
 */
export function revertDrawMarks(
  people: Person[],
  winnerId: string,
  mode: Mode,
  epoch: number,
  prevLastDrawnAt: number | null = null,
): void {
  const p = people.find((x) => x.id === winnerId)
  if (!p) throw new Error(`找不到参与者: ${winnerId}`)

  p.totalDrawn = Math.max(0, p.totalDrawn - 1)
  p.lastDrawnAt = prevLastDrawnAt

  switch (mode) {
    case 'single':
      break
    case 'window':
      p.windowDrawn = false
      break
    case 'permanent':
      if (p.drawnInEpoch === epoch) p.drawnInEpoch = null
      break
  }
}

/** 清空窗口标记（新开窗口） */
export function resetWindow(people: Person[]): void {
  for (const p of people) p.windowDrawn = false
}

/**
 * 开启新一轮：只清空本轮（永久模式）标记。
 *
 * ⚠️ 不要顺手清 windowDrawn —— 三种模式各记各的进度，
 *    永久模式开新轮不应让窗口模式的已抽名单复活。
 */
export function startNewEpoch(people: Person[]): void {
  for (const p of people) p.drawnInEpoch = null
}

/**
 * 清空指定模式的进度标记（重置只影响当前模式）。
 *
 * 统计次数 totalDrawn 不在清理范围内：它跨模式累计，只由统计面板单独重置。
 */
export function resetModeProgress(people: Person[], mode: Mode): void {
  for (const p of people) {
    if (mode === 'window') p.windowDrawn = false
    else if (mode === 'permanent') p.drawnInEpoch = null
    // single 模式无状态，不碰任何标记
  }
}

/** 清空全部累计统计次数 */
export function resetDrawStats(people: Person[]): void {
  for (const p of people) {
    p.totalDrawn = 0
    p.lastDrawnAt = null
  }
}

/** 本轮是否已全部抽完（永久模式用） */
export function isEpochComplete(
  people: readonly Person[],
  epoch: number,
): boolean {
  const enabled = people.filter((p) => p.enabled)
  if (enabled.length === 0) return false
  return enabled.every((p) => p.drawnInEpoch === epoch)
}
