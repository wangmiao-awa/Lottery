#!/usr/bin/env node
/**
 * 离线验证工具 —— 任何人都能用它独立核验一条抽奖记录。
 *
 * 用法：
 *   node --experimental-strip-types scripts/verify-draw.ts <记录文件.json>
 *   node --experimental-strip-types scripts/verify-draw.ts <记录文件.json> --json
 *
 * 退出码：0 = 验证通过，1 = 验证失败，2 = 输入错误
 */

import { readFileSync } from 'node:fs'
import { formatVerifyResult, verifyRecord } from '../src/domain/verify.ts'
import type { DrawRecord } from '../src/domain/types.ts'

function usage(): never {
  console.error('用法: node --experimental-strip-types scripts/verify-draw.ts <记录.json> [--json]')
  process.exit(2)
}

const args = process.argv.slice(2)
if (args.length === 0) usage()

const file = args.find((a) => !a.startsWith('--'))
if (!file) usage()
const asJson = args.includes('--json')

let record: DrawRecord
try {
  const raw = readFileSync(file, 'utf8')
  record = JSON.parse(raw) as DrawRecord
} catch (err) {
  console.error(`无法读取记录文件: ${err instanceof Error ? err.message : String(err)}`)
  process.exit(2)
}

// 基本结构检查
const required = ['id', 'mode', 'epoch', 'eligible', 'weights', 'seed', 'nonce', 'chosenId'] as const
const missing = required.filter((k) => !(k in record))
if (missing.length > 0) {
  console.error(`记录缺少字段: ${missing.join(', ')}`)
  process.exit(2)
}

const result = verifyRecord(record)

if (asJson) {
  console.log(
    JSON.stringify(
      {
        ok: result.ok,
        recordId: record.id,
        mode: record.mode,
        epoch: record.epoch,
        chosenId: record.chosenId,
        recomputedChosenId: result.recomputedChosenId,
        checks: result.checks,
      },
      null,
      2,
    ),
  )
} else {
  console.log(`记录: ${record.id}  (模式 ${record.mode}, 第 ${record.epoch} 轮)`)
  console.log(`参与池: ${record.eligible.length} 人`)
  console.log(`中奖者: ${record.chosenId}`)
  console.log('')
  console.log(formatVerifyResult(result))
}

process.exit(result.ok ? 0 : 1)
