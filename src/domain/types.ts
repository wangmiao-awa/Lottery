/** 抽奖模式 */
export type Mode = 'single' | 'window' | 'permanent'

/** 抽取记录状态（两阶段提交） */
export type DrawStatus = 'pending' | 'confirmed' | 'voided'

/**
 * 参与者。
 *
 * 用 id 而非姓名做主键：现场一定有同名的人，也一定有人改名。
 * 历史记录必须永远指向同一个人。
 */
export interface Person {
  readonly id: string
  name: string
  /** 整数权重 1–100。扇区等大，权重只影响概率。 */
  weight: number
  tags?: string[]
  /** false = 缺席，不入池 */
  enabled: boolean
  /** 永久模式：在哪个 epoch 被抽中 */
  drawnInEpoch: number | null
  /** 窗口模式标记 */
  windowDrawn: boolean
  totalDrawn: number
  lastDrawnAt: number | null
}

/** 动画规划（纯演出参数，绝不影响结果） */
export interface AnimationPlan {
  profile: 'normal' | 'promax'
  /** 总圈数 */
  turns: number
  /** 总时长 ms */
  durationMs: number
  /** 视窗环队列初相（由渲染层结合总转角求解） */
  queuePhase: number
  /** 可见槽位数 */
  slots: number
  /** 是否贴分界线落点 */
  landAtBoundary: boolean
  /** 分界线偏移，单位：槽角比例 [-0.4, 0.4] */
  boundaryDelta: number
}

/**
 * 一次抽取的完整记录。
 *
 * `chosenId` 必须能由 (seed, nonce, eligible, weights) 完全复现。
 * 这是整个「公平」主张的技术凭据。
 */
export interface DrawRecord {
  readonly id: string
  readonly at: number
  readonly mode: Mode
  readonly epoch: number

  /** 参与池快照，按 id 升序（顺序规范化，保证可复现） */
  readonly eligible: readonly string[]
  /** SHA256(JSON.stringify(eligible)) */
  readonly eligibleHash: string
  /** 当时的权重快照 */
  readonly weights: Readonly<Record<string, number>>

  /** 事前公示：SHA256(seed) */
  readonly seedCommit: string
  /** 事后揭示 */
  readonly seed: string
  readonly nonce: string

  /** 结果 */
  readonly chosenId: string
  readonly animation: AnimationPlan
  status: DrawStatus
}

/** 抽取结果 */
export interface DrawResult {
  readonly record: DrawRecord
  readonly winner: Person
}

/** 验证结果 */
export interface VerifyCheck {
  readonly name: string
  readonly ok: boolean
  readonly detail?: string
}

export interface VerifyResult {
  readonly ok: boolean
  readonly checks: readonly VerifyCheck[]
  readonly recomputedChosenId: string | null
}
