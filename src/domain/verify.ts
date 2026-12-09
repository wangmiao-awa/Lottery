/**
 * 离线验证器 —— 「公平」的技术凭据。
 *
 * 任何人拿到一条 DrawRecord，都能独立验证：
 *   ① seedCommit 确实是 SHA256(seed)
 *   ② eligibleHash 与 eligible 一致
 *   ③ eligible 已按 id 升序（顺序规范化是复现的前提）
 *   ④ chosenId 在参与池内
 *   ⑤ 权重覆盖全部参与者
 *   ⑥ 由 (seed, nonce, eligible, weights) 复算出的 chosenId 与记录一致
 *
 * 第 ⑥ 条是关键：如果抽奖是作弊的，复算一定对不上。
 */

import { sha256, toHex } from './sha256.ts'
import { hashEligible, reproduceChosenId } from './draw.ts'
import type { DrawRecord, VerifyCheck, VerifyResult } from './types.ts'

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^[0-9a-f]*$/.test(hex) || hex.length % 2 !== 0) return null
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return out
}

export function verifyRecord(record: DrawRecord): VerifyResult {
  const checks: VerifyCheck[] = []

  // ① seedCommit == SHA256(seed)
  {
    const seedBytes = hexToBytes(record.seed)
    if (!seedBytes) {
      checks.push({ name: '种子格式', ok: false, detail: `非法 hex: ${record.seed.slice(0, 16)}…` })
    } else {
      const actual = toHex(sha256(seedBytes))
      checks.push({
        name: '种子承诺',
        ok: actual === record.seedCommit,
        detail: actual === record.seedCommit ? undefined : `期望 ${record.seedCommit}，实得 ${actual}`,
      })
    }
  }

  // ② eligibleHash 与 eligible 一致
  {
    const actual = hashEligible(record.eligible)
    checks.push({
      name: '参与池哈希',
      ok: actual === record.eligibleHash,
      detail: actual === record.eligibleHash ? undefined : `期望 ${record.eligibleHash}，实得 ${actual}`,
    })
  }

  // ③ eligible 已按 id 升序
  {
    const sorted = [...record.eligible].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    const ok =
      sorted.length === record.eligible.length &&
      sorted.every((v, i) => v === record.eligible[i])
    checks.push({
      name: '参与池顺序规范化',
      ok,
      detail: ok ? undefined : 'eligible 未按 id 升序排列，复现结果不可信',
    })
  }

  // ④ chosenId 在池内
  {
    const ok = record.eligible.includes(record.chosenId)
    checks.push({
      name: '中奖者在池内',
      ok,
      detail: ok ? undefined : `chosenId ${record.chosenId} 不在 eligible 中`,
    })
  }

  // ⑤ 权重覆盖全部参与者
  {
    const missing = record.eligible.filter((id) => !(id in record.weights))
    checks.push({
      name: '权重完整性',
      ok: missing.length === 0,
      detail: missing.length === 0 ? undefined : `缺少权重: ${missing.join(', ')}`,
    })
  }

  // ⑥ 复算 chosenId
  let recomputed: string | null = null
  {
    try {
      recomputed = reproduceChosenId(record.seed, record.nonce, record.eligible, record.weights)
      checks.push({
        name: '结果复算',
        ok: recomputed === record.chosenId,
        detail:
          recomputed === record.chosenId
            ? undefined
            : `复算得 ${recomputed}，记录为 ${record.chosenId}`,
      })
    } catch (err) {
      checks.push({
        name: '结果复算',
        ok: false,
        detail: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return {
    ok: checks.every((c) => c.ok),
    checks,
    recomputedChosenId: recomputed,
  }
}

/** 格式化验证结果为可读文本 */
export function formatVerifyResult(result: VerifyResult): string {
  const lines = result.checks.map(
    (c) => `  ${c.ok ? '✓' : '✗'} ${c.name}${c.detail ? ` — ${c.detail}` : ''}`,
  )
  return [result.ok ? '✓ 验证通过' : '✗ 验证失败', ...lines].join('\n')
}
