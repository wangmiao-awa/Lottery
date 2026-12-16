/**
 * 视窗环几何（DESIGN.md §8.2）。
 *
 * 核心概念：
 *   · 环上固定 S 个槽位，槽角 alpha = 360 / S
 *   · 指针固定在屏幕 12 点（0°）
 *   · 底部 60°（150°–210°）是隐藏区：径向文字在这里会倒着读，
 *     所以它既是「不可读区」，也是天然的「换名回收区」
 *   · 换名阈值取隐藏区中点 180°，不是出口 210°
 *     （若在 210° 换名，新名字会在刚露出遮罩的瞬间突变，产生 pop-in）
 *
 * 全部使用「屏幕角度」而非「轮盘角度」，避免加减 phi 时的符号混乱。
 */

/** 可见槽位数上限 */
export const MAX_SLOTS = 22

/** 指针所在角度（屏幕 12 点方向） */
export const POINTER_ANGLE = 0

/** 隐藏区起点（屏幕角度，顺时针） */
export const HIDDEN_START = 150
/** 隐藏区终点 */
export const HIDDEN_END = 210

/** 换名阈值：隐藏区中点 */
export const SWAP_AT = 180
/** 换名后到遮罩边界的余量（度） */
export const SWAP_MARGIN = SWAP_AT - HIDDEN_END + 60 // = 30

/** 固定指针占用的槽位。按实际槽角取整，避开视窗环底部的换名区。 */
export function drawPointerSlots(slots: number, count: number): number[] {
  const size = Math.min(slots, count)
  if (size < 1) return []
  if (size === 1) return [0]
  const side = Math.round(slots / 3)
  return size === 2 ? [0, side] : [0, side, slots - side]
}

/** 角度规范化到 [0, 360) */
export function normalizeAngle(deg: number): number {
  const m = deg % 360
  return m < 0 ? m + 360 : m
}

/** 角度差的最小表示，返回 (-180, 180] */
export function angleDelta(from: number, to: number): number {
  let d = normalizeAngle(to - from)
  if (d > 180) d -= 360
  return d
}

/** 判断角度是否落在隐藏区（含边界） */
export function isHidden(angle: number): boolean {
  const a = normalizeAngle(angle)
  return a >= HIDDEN_START && a <= HIDDEN_END
}

/**
 * 隐藏区内的透明度。
 *
 * 150° 处为 1（刚进入遮罩，还未开始淡出）
 * 180° 处为 0（完全不可见，此刻换名）
 * 210° 处为 1（离开遮罩，新名字完全显现）
 *
 * 注意：这里返回的是「可见度」而非「透明度」，
 * 调用方用 alpha = 1 - visibility 的语义会更直观，但本函数返回 alpha。
 */
export function hiddenAlpha(angle: number): number {
  const a = normalizeAngle(angle)
  if (a < HIDDEN_START || a > HIDDEN_END) return 1

  const half = (HIDDEN_END - HIDDEN_START) / 2 // 30
  const distFromCenter = Math.abs(a - SWAP_AT) // 0..30
  // 中心 0，两侧线性到 1
  return distFromCenter / half
}

/**
 * 单个槽位的局部透明度（屏幕空间）。
 *
 * 一个槽有角宽 alpha，其中心角决定整体 alpha，
 * 再用径向渐变让它平滑过渡，避免相邻槽的 alpha 跳变。
 */
export function slotAlpha(centerAngle: number, slotAngle: number): number {
  // 采样槽的三点，取最小 alpha（最不可见处决定整体）
  const a0 = hiddenAlpha(centerAngle - slotAngle / 2)
  const a1 = hiddenAlpha(centerAngle)
  const a2 = hiddenAlpha(centerAngle + slotAngle / 2)
  return Math.min(a0, a1, a2)
}

/** 视窗环几何参数 */
export interface WheelGeometry {
  /** 参与人数 */
  readonly total: number
  /** 环上槽位数 = min(total, MAX_SLOTS) */
  readonly slots: number
  /** 槽角（度） */
  readonly slotAngle: number
  /** 同时可见的槽数（扣除隐藏区） */
  readonly visibleSlots: number
  /** 是否启用视窗环（false 时退化为普通转盘） */
  readonly windowed: boolean
  /** 最长名字的字符数（用于计算字号；未提供时按 4 估） */
  readonly maxNameChars?: number
}

/**
 * 计算几何参数。
 *
 * | N    | slots | 行为 |
 * |------|-------|------|
 * | ≤ 22 | N     | 队列为空，不换名，普通转盘 |
 * | > 22 | 22    | 视窗环，底部换名 |
 */
export function computeGeometry(total: number): WheelGeometry {
  if (total <= 0) throw new Error('参与人数必须大于 0')
  const slots = Math.min(total, MAX_SLOTS)
  const slotAngle = 360 / slots
  // 隐藏区 60° 覆盖多少个槽
  const hiddenSpanSlots = (HIDDEN_END - HIDDEN_START) / slotAngle
  return {
    total,
    slots,
    slotAngle,
    visibleSlots: slots - hiddenSpanSlots,
    windowed: total > MAX_SLOTS,
  }
}

/** 带名字长度信息的几何计算（渲染时用这个，字号才准） */
export function computeGeometryWithNames(names: readonly string[]): WheelGeometry {
  const base = computeGeometry(names.length)
  let maxLen = 0
  for (const n of names) maxLen = Math.max(maxLen, [...n].length)
  return { ...base, maxNameChars: Math.max(2, maxLen) }
}

/**
 * 槽位索引 → 屏幕中心角。
 *
 * 槽 0 的中心对准指针（0°），槽 k 在 k*alpha。
 * 注意：这是「轮盘未旋转时」的布局。
 */
export function slotCenterAngle(slotIndex: number, slotAngle: number): number {
  return normalizeAngle(slotIndex * slotAngle)
}

/**
 * 找出指针所指的槽位索引。
 *
 * @param phi 轮盘旋转角（度）。轮盘顺时针旋转时 phi 递增
 */
export function pointerSlot(phi: number, slotAngle: number, slots: number): number {
  if (!Number.isFinite(phi) || slotAngle <= 0) throw new Error('非法几何参数')
  const steps = Math.round(normalizeAngle(-phi) / slotAngle)
  return ((steps % slots) + slots) % slots
}

/**
 * 半径与字号建议。
 *
 * 依据 DESIGN.md §8.1：60 人全环时字号只有 15–16px 不可读，
 * 视窗环 22 槽可做到 26–28px。
 */
export interface RadiusPlan {
  readonly outerRadius: number
  readonly innerRadius: number
  /** 文字可用径向长度 */
  readonly textRadius: number
  /** 推荐字号 */
  readonly fontSize: number
}

/**
 * 计算字号与排版参数（**切向排版 + 随位置旋转**）。
 *
 * 参考视觉（用户指定）：
 *   文字沿圆周切向排布，随位置旋转朝向 ——
 *   顶部水平、右侧竖排、底部倒置、左侧竖排。
 *   这是经典轮盘的做法。
 *
 * 唯一的绑定约束是**切向**：
 *   一个槽位的弧长 = (slotAngle · π/180) · R
 *   最长名字的宽度（字数 × 字号）必须小于该弧长，
 *   否则相邻槽位的名字会连成一片、失去间隔。
 *
 * 中径 297px、22 槽 → 弧长 84.8px：
 *   3 字 → 84.8 × 0.86 / 3 ≈ 24.3px
 *   5 字 → 84.8 × 0.86 / 5 ≈ 14.6px
 *
 * 这就是「字号必须跟着字数走」的根本原因。
 */
export function planRadius(
  canvasSize: number,
  geo: WheelGeometry,
  horizontal = true,
): RadiusPlan {
  const outerRadius = canvasSize * 0.46
  const innerRadius = canvasSize * 0.20
  const textRadius = outerRadius - innerRadius

  const midRadius = (outerRadius + innerRadius) / 2
  const arcAtMid = ((geo.slotAngle * Math.PI) / 180) * midRadius

  const maxNameChars = geo.maxNameChars ?? 4

  let fontSize: number
  if (horizontal) {
    /*
     * 切向排版（默认）：宽度受弧长限制。
     * 0.68 为槽间留白系数 —— 留 32% 空隙让相邻名字分明。
     *
     * 为什么不是 0.86：那是按「弧长」算的，但文字块的**实际视觉边界**
     * 比理论宽度大（字形左右各有留白、汉字又与数字宽度不同）。
     * 0.86 实测只有 12px 间隙，字与字几乎贴在一起；
     * 0.68 后间隙约 27px，视觉上每个名字清晰独立。
     */
    fontSize = Math.max(9, (arcAtMid * 0.68) / maxNameChars)
  } else {
    // 径向排版（备选）：宽度受环带径向长度限制
    const byRadial = (textRadius * 0.78) / maxNameChars
    const byArc = arcAtMid * 0.78
    fontSize = Math.max(9, Math.min(byRadial, byArc))
  }

  return { outerRadius, innerRadius, textRadius, fontSize }
}
