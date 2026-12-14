/**
 * 抽取编排 —— 领域层的核心。
 *
 * 流程（DESIGN.md §2.3 与附录 B.1）：
 *   ① 构建参与池
 *   ② 生成种子并公示承诺
 *   ③ 用种子派生的确定性 RNG 抽取（可复现）
 *   ④ 规划动画（不影响结果）
 *   ⑤ 两阶段落盘（由调用方完成）
 */

import { computePasscode, generateRunCode, makeDeterministicRng, randomBytes } from './rng.ts'
import { concatBytes, fromHex, sha256, toHex } from './sha256.ts'
import { buildPool } from './policy.ts'
import { pickWeighted, sortById, validatePool } from './weighted.ts'
import type { AnimationPlan, DrawRecord, DrawResult, Mode, Person } from './types.ts'

/** 可见槽位数上限（视窗环）。见 DESIGN.md §8.3 */
export const MAX_SLOTS = 22

export interface DrawOptions {
  /** 注入种子（测试用）。生产环境省略。 */
  readonly seedBytes?: Uint8Array
  readonly nonceBytes?: Uint8Array
  /** 注入时钟（测试用） */
  readonly now?: number
  /** 注入记录 id（测试用） */
  readonly id?: string
  readonly promax?: boolean
  /** 注入动画随机参数（测试用），返回 [0,1) */
  readonly animRand?: () => number
}

/** 计算参与池哈希。eligible 必须已排序。 */
export function hashEligible(eligible: readonly string[]): string {
  return toHex(sha256(new TextEncoder().encode(JSON.stringify(eligible))))
}

/**
 * 由种子复现抽取结果 —— 验证器的核心，与 draw() 使用同一段逻辑。
 *
 * @param seedHex 种子（hex）
 * @param nonceHex 随机数（hex）
 * @param eligible 已排序的参与池 id
 * @param weights 权重表
 */
export function reproduceChosenId(
  seedHex: string,
  nonceHex: string,
  eligible: readonly string[],
  weights: Readonly<Record<string, number>>,
): string {
  const seed = fromHex(seedHex)
  const nonce = fromHex(nonceHex)
  const rng = makeDeterministicRng(concatBytes(seed, nonce))

  const pool: Person[] = eligible.map((id) => ({
    id,
    name: '',
    weight: weights[id] ?? 1,
    enabled: true,
    drawnInEpoch: null,
    windowDrawn: false,
    totalDrawn: 0,
    lastDrawnAt: null,
  }))

  // eligible 已是排序状态，直接使用；不重新排序以保证与 draw() 完全一致
  return pickWeighted(pool, rng).id
}

/**
 * 规划动画参数。
 *
 * ⚠️ 这里产生的任何数字都不影响 chosenId。
 *    它们只描述「怎么演」，不描述「演谁」。
 */
export function planAnimation(
  poolSize: number,
  winnerIndex: number,
  promax: boolean,
  rand: () => number,
): AnimationPlan {
  const slots = Math.min(poolSize, MAX_SLOTS)
  const turns = 3 + Math.floor(rand() * 2) // 3 或 4 圈

  // 贴分界线：偏移在 [-0.4, 0.4] 槽角内随机
  const landAtBoundary = promax
  const boundaryDelta = landAtBoundary ? rand() * 0.8 - 0.4 : 0

  const durationMs = promax ? 6100 : 4800

  return {
    profile: promax ? 'promax' : 'normal',
    turns,
    durationMs,
    // 队列初相由渲染层结合总转角求解（DESIGN.md §8.4）
    queuePhase: 0,
    slots,
    landAtBoundary,
    boundaryDelta,
  }
}

/**
 * 执行一次抽取。
 *
 * 本函数不修改 people，只返回结果与记录。
 * 标记更新由 applyDrawMarks 在两阶段提交的 confirm 阶段完成。
 */
export function draw(
  people: readonly Person[],
  mode: Mode,
  epoch: number,
  options: DrawOptions = {},
): DrawResult {
  const pool = buildPool(people, mode, epoch)
  if (pool.length === 0) {
    throw new Error(
      mode === 'permanent'
        ? '本轮已全部抽完，请开启新一轮'
        : '没有可抽取的人员（全部缺席或本窗口已抽完）',
    )
  }
  validatePool(pool)

  // ② 种子与承诺
  const seed = options.seedBytes ?? randomBytes(32)
  const nonce = options.nonceBytes ?? randomBytes(16)
  const seedHex = toHex(seed)
  const nonceHex = toHex(nonce)
  const seedCommit = toHex(sha256(seed))

  // ③ 顺序规范化后确定性抽取
  const sorted = sortById(pool)
  const rng = makeDeterministicRng(concatBytes(seed, nonce))
  const winner = pickWeighted(sorted, rng)

  // ④ 动画规划（独立随机流，不消耗抽取用的 rng）
  const animRand = options.animRand ?? Math.random
  const winnerIndex = sorted.findIndex((p) => p.id === winner.id)
  const animation = planAnimation(sorted.length, winnerIndex, options.promax ?? false, animRand)

  const eligible = sorted.map((p) => p.id)
  const weights: Record<string, number> = {}
  for (const p of sorted) weights[p.id] = p.weight

  const now = options.now ?? Date.now()
  const record: DrawRecord = {
    id: options.id ?? `draw-${now.toString(36)}-${toHex(randomBytes(4))}`,
    at: now,
    mode,
    epoch,
    eligible,
    eligibleHash: hashEligible(eligible),
    weights,
    seedCommit,
    seed: seedHex,
    nonce: nonceHex,
    chosenId: winner.id,
    animation,
    // 单次模式无状态，可直接确认；窗口/永久需主持人确认
    status: mode === 'single' ? 'confirmed' : 'pending',
  }

  return { record, winner }
}

/** 同一批内按剩余权重依次无放回抽取。跨批次的参与资格仍由各模式决定。 */
export function drawBatch(
  people: readonly Person[],
  mode: Mode,
  epoch: number,
  count: number,
  options: DrawOptions = {},
): DrawResult[] {
  if (!Number.isInteger(count) || count < 1 || count > 3) {
    throw new Error('每次抽取人数必须为 1、2 或 3')
  }

  // 首位与单抽完全一致，包括空池提示。所有结果先算好，确认后才改名单。
  const first = draw(people, mode, epoch, options)
  const results = [first]
  if (count === 1) return results

  let remaining = buildPool(people, mode, epoch)
  if (new Set(first.record.eligible).size !== remaining.length) throw new Error('参与者 id 重复')
  for (let i = 1; i < count && remaining.length > 1; i++) {
    const chosenId = results[i - 1]!.record.chosenId
    remaining = remaining.filter((person) => person.id !== chosenId)
    // 生产环境由 draw 为每人独立生成种子和 nonce。测试注入时分序号派生，避免复用随机流。
    const index = Uint8Array.of(i)
    results.push(draw(remaining, mode, epoch, {
      ...options,
      id: `${first.record.id}-${i + 1}`,
      now: first.record.at,
      seedBytes: options.seedBytes && sha256(concatBytes(options.seedBytes, index)),
      nonceBytes: options.nonceBytes && sha256(concatBytes(options.nonceBytes, index)).slice(0, 16),
    }))
  }
  return results
}

export { generateRunCode, computePasscode }
