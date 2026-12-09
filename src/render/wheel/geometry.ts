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
 * 计算字号与排版参数（**水平排版**）。
 *
 * 排版决策（2026-12 调整）：
 *   名字改为「水平排列」而非「沿半径书写」。这更符合阅读习惯，
 *   也让转盘视觉更干净。
 *
 * 代价与约束：水平排列时，文字沿**切向**展开，
 *   所以「最长名字的宽度」必须小于该半径处的槽弧长，否则相邻名字相撞。
 *
 *   槽角 16.364°、中径 297px 时弧长仅 84.8px：
 *     2 字 → 37.3px    3 字 → 24.9px
 *     4 字 → 18.7px    5 字 → 14.9px
 *
 *   这就是「字号必须调小」的根本原因 —— 不是审美选择，是几何必然。
 *   径向排版能到 46.8px（5 字），但会牺牲阅读方向。
 *
 * @param canvasSize 画布边长
 * @param geo        几何参数（需含 maxNameChars）
 * @param horizontal 是否水平排版（默认 true）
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
    // 水平排版：文字宽度（≈字数 × 字号 × 0.92，中文近 1em）必须 < 弧长
    // 0.88 为槽间留白系数
    fontSize = Math.max(9, (arcAtMid * 0.88) / maxNameChars)
  } else {
    // 径向排版（保留作备选）：字数 × 字号必须 < 径向长度
    fontSize = Math.max(9, textRadius / (maxNameChars + 0.6))
  }

  return { outerRadius, innerRadius, textRadius, fontSize }
}
