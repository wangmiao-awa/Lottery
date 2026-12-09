/**
 * 随机数：两类，用途严格区分。
 *
 * 1. CSPRNG（randomBytes / randomUint32）
 *    用于生成种子。这是「真随机」的工程答案 —— OS 熵池。
 *
 * 2. 确定性 RNG（makeDeterministicRng）
 *    由种子派生，用于实际抽取。这是「可复现」的保证。
 *    同一个种子永远得到同一串随机数，任何人可离线复算。
 *
 * 关键设计：抽取用确定性 RNG，而不是 CSPRNG。
 *   因为记录里存的是 seed，验证者必须能由 seed 重演出同一结果。
 */

import { concatBytes, sha256 } from './sha256.ts'

/** 取 n 字节密码学安全随机数（OS 熵源） */
export function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n)
  crypto.getRandomValues(out)
  return out
}

/** 取一个 32 位无符号随机整数 */
export function randomUint32(): number {
  const buf = new Uint32Array(1)
  crypto.getRandomValues(buf)
  return buf[0]!
}

/**
 * 由种子派生确定性随机流：SHA256(seed || counter_be32)
 *
 * 每次填充产生 32 字节，拆成 8 个 uint32，避免频繁哈希。
 * 计数器用大端 32 位，保证跨平台一致。
 */
export function makeDeterministicRng(seed: Uint8Array): () => number {
  let counter = 0
  let block = new Uint8Array(0)
  let offset = 32 // 初始等于块长，首次调用触发填充

  return (): number => {
    if (offset + 4 > block.length) {
      const ctr = new Uint8Array(4)
      new DataView(ctr.buffer).setUint32(0, counter, false)
      counter += 1
      block = sha256(concatBytes(seed, ctr))
      offset = 0
    }
    const v = new DataView(block.buffer, block.byteOffset + offset, 4).getUint32(0, false)
    offset += 4
    return v
  }
}

/**
 * 生成 8 位十进制运行码（用于控制台动态口令）。
 *
 * ⚠️ 只用于「显示」和「算口令」，绝不参与抽奖。
 * 用拒绝采样保证 0–99999999 均匀分布。
 */
export function generateRunCode(): string {
  const limit = Math.floor(0x1_0000_0000 / 100_000_000) * 100_000_000
  let r: number
  do {
    r = randomUint32()
  } while (r >= limit)
  return (r % 100_000_000).toString().padStart(8, '0')
}

/**
 * 由运行码计算控制台口令。
 *
 * 规则（DESIGN.md §13.2）：
 *   运行码 = "1.0.XXXXXXXX"，取 8 位随机块的**第 3、4 位**
 *   N = d₃×10 + d₄
 *   口令 = (N + 7) mod 100
 *
 * ⚠️ 必须是「8 位随机块内」的第 3、4 位。
 *    若按整个字符串 "1.0.74920183" 数，得到的是 "0" 和 "."，恒定不变。
 */
export function computePasscode(runCode: string): number {
  const digits = runCode.startsWith('1.0.') ? runCode.slice(4) : runCode
  if (!/^\d{8}$/.test(digits)) {
    throw new Error(`运行码格式错误，期望 1.0.XXXXXXXX，收到: ${runCode}`)
  }
  const n = Number(digits[2]) * 10 + Number(digits[3])
  return (n + 7) % 100
}
