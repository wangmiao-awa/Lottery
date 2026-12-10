/**
 * 控制台门禁 —— 纯逻辑，可单元测试（DESIGN.md §13）。
 *
 * 规则（用户确认的最终版）：
 *   运行码 = "1.0.XXXXXXXX"（每次启动随机 8 位）
 *   取 8 位随机块的**第 3、4 位** d₃d₄
 *   口令 = (d₃×10 + d₄ + 7) mod 100
 *
 * 防护：5 次错误锁 60 秒；解锁后 30 分钟内免验证（会话内解锁）。
 * 定位：防手滑、防路人 —— 不是安全边界（DESIGN.md §13.3）。
 */

import { computePasscode, generateRunCode } from '../domain/rng.ts'

export const MAX_ATTEMPTS = 5
export const LOCK_SECONDS = 60
export const UNLOCK_MINUTES = 30

export interface GateState {
  /** 本次启动的运行码（显示用） */
  readonly runCode: string
  /** 正确口令（不暴露给 UI 渲染，仅比对用） */
  readonly passcode: number
  /** 已失败次数 */
  attempts: number
  /** 锁定截止时间戳（ms），0 = 未锁 */
  lockedUntil: number
  /** 上次解锁时间戳（ms），0 = 未解锁 */
  unlockedAt: number
}

/** 创建门禁（运行码每次启动随机） */
export function createGate(now: number): GateState {
  const runCode = generateRunCode()
  return {
    runCode,
    passcode: computePasscode(runCode),
    attempts: 0,
    lockedUntil: 0,
    unlockedAt: 0,
  }
}

export type GateResult = 'ok' | 'wrong' | 'locked' | 'already'

/** 尝试解锁。返回结果与剩余锁定秒数（locked 时）。 */
export function tryUnlock(
  gate: GateState,
  input: string | number,
  now: number,
): { result: GateResult; lockRemainSec: number; unlockValidUntil: number } {
  // 已解锁且未过期 → 直接放行（重复输入不消耗次数）
  if (gate.unlockedAt > 0 && now - gate.unlockedAt < UNLOCK_MINUTES * 60_000) {
    return { result: 'already', lockRemainSec: 0, unlockValidUntil: gate.unlockedAt + UNLOCK_MINUTES * 60_000 }
  }
  // 锁定中
  if (gate.lockedUntil > now) {
    return {
      result: 'locked',
      lockRemainSec: Math.ceil((gate.lockedUntil - now) / 1000),
      unlockValidUntil: 0,
    }
  }

  const value = typeof input === 'number' ? input : Number.parseInt(input, 10)
  const ok = Number.isInteger(value) && value === gate.passcode

  if (ok) {
    gate.attempts = 0
    gate.lockedUntil = 0
    gate.unlockedAt = now
    return { result: 'ok', lockRemainSec: 0, unlockValidUntil: now + UNLOCK_MINUTES * 60_000 }
  }

  gate.attempts += 1
  if (gate.attempts >= MAX_ATTEMPTS) {
    gate.lockedUntil = now + LOCK_SECONDS * 1000
    gate.attempts = 0 // 锁定期满后重新计数
    return { result: 'locked', lockRemainSec: LOCK_SECONDS, unlockValidUntil: 0 }
  }
  return { result: 'wrong', lockRemainSec: 0, unlockValidUntil: 0 }
}

/** 门禁是否放行（进入控制台时检查） */
export function isUnlocked(gate: GateState, now: number): boolean {
  return gate.unlockedAt > 0 && now - gate.unlockedAt < UNLOCK_MINUTES * 60_000
}

/** 口令提示（供 UI 显示运行码，不含答案） */
export function gatePrompt(gate: GateState): string {
  return gate.runCode
}

// ─────────────────────────────────────────────────────────────
// CSV 导入导出（人员名单）
// ─────────────────────────────────────────────────────────────

export interface CsvPerson {
  id: string
  name: string
  weight: number
  enabled: boolean
}

/**
 * 解析人员 CSV。
 *
 * 格式：name[,weight[,enabled]] —— 首行表头可选。
 * id 自动生成（p001…pNNN）。权重缺省 1，越界钳到 1–100。
 * 同名允许（用 UUID 语义的 id 区分，DESIGN.md §6.1）。
 */
export function parsePeopleCsv(text: string): { people: CsvPerson[]; errors: string[] } {
  const people: CsvPerson[] = []
  const errors: string[] = []
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  let n = 0
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!.trim()
    if (raw === '') continue
    if (i === 0 && /^(name|姓名)\s*(,|$)/i.test(raw)) continue // 表头
    const parts = raw.split(',')
    const name = (parts[0] ?? '').trim()
    if (!name) {
      errors.push(`第 ${i + 1} 行：姓名为空`)
      continue
    }
    if (name.includes('"') || name.includes('\n')) {
      errors.push(`第 ${i + 1} 行：姓名含非法字符`)
      continue
    }
    let weight = 1
    if (parts[1] !== undefined && parts[1].trim() !== '') {
      const w = Number.parseInt(parts[1], 10)
      if (Number.isNaN(w)) {
        errors.push(`第 ${i + 1} 行：权重 "${parts[1]}" 不是整数，已按 1 处理`)
      } else if (w < 1 || w > 100) {
        errors.push(`第 ${i + 1} 行：权重 ${w} 越界，已钳制到 1–100`)
        weight = Math.min(100, Math.max(1, w))
      } else {
        weight = w
      }
    }
    let enabled = true
    if (parts[2] !== undefined && parts[2].trim() !== '') {
      enabled = !/^(0|false|no|缺席|absent)$/i.test(parts[2].trim())
    }
    n += 1
    people.push({ id: `p${String(n).padStart(3, '0')}`, name, weight, enabled })
  }
  if (people.length === 0 && errors.length === 0) errors.push('没有有效行')
  return { people, errors }
}

/** 序列化人员 CSV（导出格式与导入对齐） */
export function toPeopleCsv(people: readonly { name: string; weight: number; enabled: boolean }[]): string {
  const lines = ['name,weight,enabled']
  for (const p of people) {
    lines.push(`${p.name},${p.weight},${p.enabled ? 1 : 0}`)
  }
  return lines.join('\n') + '\n'
}

/** 序列化抽取记录为 CSV（含种子，可离线验证） */
export function recordsToCsv(
  records: readonly { order?: number; chosenName?: string; mode?: string; epoch?: number; seed?: string; chosenId?: string; id?: string }[],
): string {
  const lines = ['order,name,chosenId,mode,epoch,seedCommitShort,drawId']
  for (const r of records) {
    lines.push([
      String(r.order ?? ''),
      r.chosenName ?? '',
      r.chosenId ?? '',
      r.mode ?? '',
      String(r.epoch ?? ''),
      (r.seed ?? '').slice(0, 8),
      r.id ?? '',
    ].join(','))
  }
  return lines.join('\n') + '\n'
}
