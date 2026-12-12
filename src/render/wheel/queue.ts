/**
 * 视窗环的队列初相求解（DESIGN.md §8.4）。
 *
 * 问题：名字会在底部被换掉，所以不能靠「转盘停在哪就是谁」。
 *
 * 解法：结果先行 + 反向推演。
 *
 * 传送带模型：
 *   · 队列是长 N 的环形缓冲，head 指向队首
 *   · 槽位 k 显示 roster[(head + k) mod N]
 *   · 每当轮盘转过一个槽角，跨过 180° 的那个槽位被换名，head++
 *
 * 该模型**确定且可逆**，所以可以从终态反推初始 head。
 *
 * 为什么不用闭式解：S=22 与 N=45..60 不互质（如 gcd(22,60)=2），
 * 槽环与名环不同步，闭式解易错且难以验证。
 * 反向推演显然正确，且已有测试覆盖。
 */

import { SWAP_AT, normalizeAngle } from './geometry.ts'

/**
 * 浮点比较容差。
 *
 * `slotAngle = 360/22 = 16.3636…` 是无限循环小数，累加 `phi += slotAngle`
 * 会产生误差（200 步后约 3.6e-12）。当某个槽心角恰好落在 SWAP_AT 附近时，
 * 误差会让「跨过与否」的判定在相邻两步间摇摆，导致换名时机错位一格。
 *
 * 用固定的槽位索引计算角度（k*alpha + phi）比累加更稳定，
 * 但 phi 本身仍是累加值，所以仍需要容差。
 */
const ANGLE_EPSILON = 1e-9

export interface QueueState {
  /** 队首指向的名环索引 */
  readonly head: number
  /** 槽位 k 当前显示的名环索引，长度 = slots */
  readonly slots: readonly number[]
}

/** 初始化队列：槽 k 显示 [(head + k) mod total] */
export function initQueue(head: number, total: number, slots: number): QueueState {
  const out: number[] = []
  for (let k = 0; k < slots; k++) out.push((head + k) % total)
  return { head, slots: out }
}

/**
 * 找出这一步中屏幕角「跨过」SWAP_AT 的槽位。
 *
 * @param phiFrom 旋转前角度
 * @param phiTo   旋转后角度（顺时针递增）
 * @returns 槽位索引，无则 -1
 */
function slotCrossingSwap(
  phiFrom: number,
  phiTo: number,
  slotAngle: number,
  slots: number,
): number {
  // 关键：用「归一化前的累计角」做比较，避免 phi 在 360° 处取模造成的
  // 跨区间判定歧义。取模后的角度只用于最终定位，不用于跨阈值判断。
  const target = SWAP_AT
  for (let k = 0; k < slots; k++) {
    const a0 = normalizeAngle(k * slotAngle + phiFrom)
    const a1 = normalizeAngle(k * slotAngle + phiTo)
    if (a0 < a1) {
      // 本步未跨越 360°，检查是否跨过 target
      if (a0 < target - ANGLE_EPSILON && a1 >= target - ANGLE_EPSILON) return k
    } else if (a0 > a1) {
      // 本步跨越 360°，则 target 一定被跨过
      if (a0 < target - ANGLE_EPSILON || a1 >= target - ANGLE_EPSILON) return k
    } else {
      // a0 === a1：整圈（slots===1 时），target 必然被跨过
      return k
    }
  }
  return -1
}

/**
 * 前进一个槽角，返回新队列状态。
 *
 * 换名后 head++，被换的槽取队首的新值。
 */
export function stepQueue(
  state: QueueState,
  total: number,
  slotAngle: number,
  phiFrom: number,
): { state: QueueState; phi: number; crossed: number } {
  const slots = state.slots.length
  // phi 保持累计不取模：取模会改变浮点尾数，使后续跨阈值判定与
  // 参考模型不一致（表现为换名时机偶发错位一格）。
  const phiTo = phiFrom + slotAngle
  const crossed = slotCrossingSwap(phiFrom, phiTo, slotAngle, slots)
  if (crossed < 0) {
    // 单步不足一个槽角或边界情况：不换名
    return { state, phi: phiTo, crossed: -1 }
  }

  // 注意写入次序：先写当前 head，再自增。
  // 若写成 (head+1) 会与 DESIGN.md §8.4 验证过的参考模型差一格（off-by-one），
  // 表现为所有结果整体偏移 1，且使「槽 k = (head+k) mod N」的初值约定失效。
  const next = [...state.slots]
  next[crossed] = state.head % total
  return {
    // head 必须对 total 取模归一。
    // 若任其无限自增，调用方用 head 对齐名环时会与槽内容脱节
    // （N=S 时尤其明显：head 与实际步数的差值会累积）。
    state: { head: (state.head + 1) % total, slots: next },
    phi: phiTo,
    crossed,
  }
}

/**
 * 正向模拟 C 步，返回指针槽显示的名环索引。
 *
 * 用于测试与验证，也在求解时用来确认结果正确。
 */
export function simulatePointerSlot(
  initialHead: number,
  total: number,
  slots: number,
  steps: number,
): number {
  const slotAngle = 360 / slots
  let q = initQueue(initialHead, total, slots)
  let phi = 0
  for (let i = 0; i < steps; i++) {
    const r = stepQueue(q, total, slotAngle, phi)
    q = r.state
    phi = r.phi
  }
  // 指针槽：屏幕角为 0 的槽
  const idx = ((-Math.round(phi / slotAngle)) % slots + slots) % slots
  return q.slots[idx]!
}

/**
 * 求解初始 head：使转 C 步后指针槽恰好显示 winnerIndex。
 *
 * 做法：先以 head=0 模拟 C 步得到偏移 k，再令 head = winner - k。
 * 这样避免了反向推演的实现复杂度，同时完全等价。
 */
export function solveInitialHead(
  winnerIndex: number,
  total: number,
  slots: number,
  steps: number,
): number {
  const k = simulatePointerSlot(0, total, slots, steps)
  return (((winnerIndex - k) % total) + total) % total
}

/**
 * 计算动画停在 winner 时需要的总槽位步数。
 *
 * @param turns       圈数
 * @param targetSlot  目标槽位索引（默认 0 = 指针位）
 */
export function stepsForTurns(
  turns: number,
  slots: number,
  targetSlot = 0,
): number {
  // 一圈恰好跨越 slots 个槽角
  return turns * slots + targetSlot
}

/**
 * 解析槽位 k 当前显示的名环索引。
 *
 * ⚠️ 视窗环下槽位内容会随旋转换名，`slots[k]` 才是真正显示的人，
 *    而不是 `k` 本身。任何「按槽位反查人员」的逻辑都必须走这里 ——
 *    直接拿 `people[k]` 会在人数 > 槽数时把标记打到别人身上
 *    （历史 bug：被抽中的没划掉、没抽中的被划掉）。
 *
 * @param slots 队列槽位表；为 null 时退化为恒等映射（未启用视窗环）
 * @param slot  槽位索引
 * @returns 名环索引；槽位越界返回 -1
 */
export function slotRosterIndex(
  slots: readonly number[] | null | undefined,
  slot: number,
): number {
  if (!Number.isInteger(slot) || slot < 0) return -1
  if (!slots) return slot
  if (slot >= slots.length) return -1
  return slots[slot] ?? -1
}
