/**
 * manifest.json 签名（ECDSA P-256）。
 *
 * ⚠️ 设计变更：签名覆盖 **manifest.json 的原始字节**，
 *    不再做 JSON 规范化。原因：
 *      Node 的 JSON.stringify 与 .NET 的 JsonSerializer 在
 *      数字格式/转义/空白上无法保证逐字节一致，
 *      两侧各自 canonicalize 会产生不同字节 → 验签必然失败（已实测）。
 *
 *    签原始字节则完全确定：manifest.json 写一次，签名一次，
 *    之后任何人不得再格式化/改动该文件（发布流程保证）。
 *
 * 用法：
 *   node scripts/sign-manifest.mjs --gen-key     # 首次生成密钥对
 *   node scripts/sign-manifest.mjs               # 签名 release/manifest.json
 */

import { createPrivateKey, createPublicKey, createSign, createVerify, generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const KEY_DIR = join(homedir(), '.lottery')
const KEY_PATH = join(KEY_DIR, 'update-signing.key')
const MANIFEST = process.argv[2] && !process.argv[2].startsWith('--')
  ? process.argv[2]
  : 'release/manifest.json'
const SIG_OUT = MANIFEST + '.sig'

if (process.argv.includes('--gen-key')) {
  mkdirSync(KEY_DIR, { recursive: true })
  if (existsSync(KEY_PATH)) {
    console.log(`密钥已存在，不覆盖: ${KEY_PATH}`)
  } else {
    const { privateKey, publicKey } = generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    })
    writeFileSync(KEY_PATH, privateKey, { mode: 0o600 })
    console.log(`✓ 私钥已生成: ${KEY_PATH}`)
    console.log('')
    console.log('═══ 公钥（粘贴到 src/Launcher/Keys.cs）═══')
    console.log(publicKey)
    console.log('═══════════════════════════════════════')
    console.log('')
    console.log('⚠️  私钥永不入库！确认 .gitignore 含 *.key')
  }
  process.exit(0)
}

if (!existsSync(KEY_PATH)) {
  console.error(`私钥不存在: ${KEY_PATH}`)
  console.error('先运行: node scripts/sign-manifest.mjs --gen-key')
  process.exit(1)
}
if (!existsSync(MANIFEST)) {
  console.error(`manifest 不存在: ${MANIFEST}`)
  process.exit(1)
}

// ★ 签原始字节（不做任何规范化/重排）
const data = readFileSync(MANIFEST)

const privateKey = createPrivateKey(readFileSync(KEY_PATH, 'utf8'))
const signer = createSign('SHA256')
signer.update(data)
const sig = signer.sign({ key: privateKey, dsaEncoding: 'der' })
writeFileSync(SIG_OUT, sig.toString('base64'), 'utf8')

console.log(`✓ 已签名: ${SIG_OUT}`)
console.log(`  覆盖字节: ${data.length}（manifest.json 原始内容）`)
console.log(`  签名长度: ${sig.length} 字节（DER base64）`)

// 自校验
const publicKey = createPublicKey(privateKey)
const verifier = createVerify('SHA256')
verifier.update(data)
const ok = verifier.verify({ key: publicKey, dsaEncoding: 'der' }, sig)
console.log(`  自校验: ${ok ? '✓ 通过' : '✗ 失败'}`)

if (!ok) process.exit(1)

console.log('')
console.log('⚠️  签名后不要再改动 manifest.json（哪怕是格式化），否则验签失败')
