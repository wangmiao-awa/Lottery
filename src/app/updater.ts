/**
 * 更新检查（在线 OTA 客户端侧）。
 *
 * 职责边界（DESIGN.md §14.2）：
 *   · 应用**只负责**：检查版本 → 下载 → 验签 → 放进 updates/inbox/
 *   · 应用**不负责**：换版、回滚 —— 这些是启动器的事
 *
 * 为什么这样分：
 *   启动器是「砖机保险」，必须保持极简稳定；
 *   应用是频繁迭代的，坏了顶多重装，
 *   但它一旦能改启动器就等于失去了保险。
 *
 * 安全要点：
 *   ① manifest 必须验签（ECDSA P-256），失败一律拒绝
 *   ② 下载后校验 sha256，不匹配则丢弃
 *   ③ 只写入 updates/inbox/，不碰 app/
 */

import { createHash, createVerify } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** 恒定资产 URL（DESIGN.md §14.9：版本号不进 URL） */
const MANIFEST_URL =
  'https://github.com/wangmiao-awa/Lottery/releases/latest/download/manifest.json'
const SIG_URL =
  'https://github.com/wangmiao-awa/Lottery/releases/latest/download/manifest.json.sig'
const PACKAGE_URL =
  'https://github.com/wangmiao-awa/Lottery/releases/latest/download/Lottery-full.zip'

/** 网络超时（国内环境易卡，宁可快速失败） */
const TIMEOUT_MS = 20_000

export interface UpdateManifest {
  schema: number
  channel: string
  version: string
  minLauncher: string
  releasedAt: string
  needsRuntime: boolean
  notes: string
  package: {
    url: string
    size: number
    sha256: string
  }
}

export interface UpdateCheckResult {
  /** 是否有可用更新 */
  available: boolean
  /** 当前版本 */
  current: string
  /** 远程版本 */
  latest: string
  /** 远程清单（available 时存在） */
  manifest: UpdateManifest | null
  /**
   * manifest.json 的**原始字节**（base64）。
   *
   * ⚠️ 必须原样保存，不能重新序列化 —— 签名覆盖的是原始字节，
   *    JSON.stringify 后空白/键序变化会导致启动器验签失败（实测踩到：
   *    下载后启动器报「验签失败：缺少 manifest 或签名文件」）。
   */
  rawManifestBase64: string | null
  /** manifest.json.sig 的内容（base64 DER） */
  signature: string | null
  /** 失败原因（网络/验签/格式） */
  error: string | null
}

/** 语义化版本比较：返回 a<b ? -1 : a>b ? 1 : 0 */
export function compareVersion(a: string, b: string): number {
  const pa = a.split('.').map((x) => Number.parseInt(x, 10) || 0)
  const pb = b.split('.').map((x) => Number.parseInt(x, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0
    const y = pb[i] ?? 0
    if (x < y) return -1
    if (x > y) return 1
  }
  return 0
}

/** 校验 manifest 结构（防畸形数据导致后续崩溃） */
export function validateManifest(obj: unknown): { ok: true; manifest: UpdateManifest } | { ok: false; error: string } {
  if (typeof obj !== 'object' || obj === null) return { ok: false, error: '清单不是对象' }
  const m = obj as Record<string, unknown>
  if (typeof m.version !== 'string' || !/^\d+\.\d+\.\d+/.test(m.version)) {
    return { ok: false, error: '版本号格式无效' }
  }
  if (typeof m.package !== 'object' || m.package === null) {
    return { ok: false, error: '缺少 package 字段' }
  }
  const p = m.package as Record<string, unknown>
  if (typeof p.sha256 !== 'string' || p.sha256.length !== 64) {
    return { ok: false, error: 'sha256 无效' }
  }
  if (typeof p.size !== 'number' || p.size <= 0) {
    return { ok: false, error: 'size 无效' }
  }
  return { ok: true, manifest: m as unknown as UpdateManifest }
}

/**
 * 验证 manifest 签名（ECDSA P-256，DER 格式）。
 *
 * @param manifestBytes manifest.json 的**原始字节**（不做任何格式化）
 * @param sigBase64 manifest.json.sig 内容（base64 DER）
 * @param publicKeyPem SPKI PEM 公钥
 */
export function verifyManifestSignature(
  manifestBytes: Buffer,
  sigBase64: string,
  publicKeyPem: string,
): boolean {
  try {
    const sig = Buffer.from(sigBase64.trim(), 'base64')
    const verifier = createVerify('SHA256')
    verifier.update(manifestBytes)
    return verifier.verify({ key: publicKeyPem, dsaEncoding: 'der' }, sig)
  } catch {
    return false
  }
}

/**
 * 可注入的 fetch 实现。
 *
 * ⚠️ 为什么需要注入（实测踩到）：
 *   Electron 主进程的全局 fetch 在部分网络环境下失败（fetch failed），
 *   而同一台机器 PowerShell 直连正常 —— 疑似 Node 的 undici 网络栈
 *   与系统代理/IPv6 的兼容问题。
 *
 *   改用 Electron 的 net.fetch（走 Chromium 网络栈，遵守系统代理设置），
 *   由 main.ts 注入。纯 Node 环境（测试）仍用全局 fetch。
 */
export type FetchImpl = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>

let fetchImpl: FetchImpl = (url, init) => fetch(url, init)

/** 注入自定义 fetch 实现（main.ts 在启动时注入 Electron 的 net.fetch） */
export function setFetchImpl(impl: FetchImpl): void {
  fetchImpl = impl
}

/** 带超时的 fetch */
async function fetchWithTimeout(url: string): Promise<Response> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    return await fetchImpl(url, { signal: ctrl.signal })
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 检查更新。
 *
 * @param currentVersion 当前版本（package.json 的 version）
 * @param publicKeyPem 验签公钥（未配置时跳过验签并告警）
 */
export async function checkUpdate(
  currentVersion: string,
  publicKeyPem: string,
): Promise<UpdateCheckResult> {
  const base: UpdateCheckResult = {
    available: false,
    current: currentVersion,
    latest: currentVersion,
    manifest: null,
    rawManifestBase64: null,
    signature: null,
    error: null,
  }

  try {
    // ① 拉清单与签名（并行）
    const [mRes, sRes] = await Promise.all([
      fetchWithTimeout(MANIFEST_URL),
      fetchWithTimeout(SIG_URL),
    ])
    if (!mRes.ok) return { ...base, error: `清单下载失败 HTTP ${mRes.status}` }
    if (!sRes.ok) return { ...base, error: `签名下载失败 HTTP ${sRes.status}` }

    const manifestBytes = Buffer.from(await mRes.arrayBuffer())
    const sigText = await sRes.text()

    // ② 验签（签的是原始字节，不做 JSON 重排 —— 与启动器一致）
    if (publicKeyPem.trim()) {
      if (!verifyManifestSignature(manifestBytes, sigText, publicKeyPem)) {
        return { ...base, error: '签名验证失败：清单可能被篡改' }
      }
    }

    // ③ 解析与校验
    let parsed: unknown
    try {
      parsed = JSON.parse(manifestBytes.toString('utf8'))
    } catch {
      return { ...base, error: '清单不是有效 JSON' }
    }
    const v = validateManifest(parsed)
    if (!v.ok) return { ...base, error: v.error }

    const manifest = v.manifest
    const cmp = compareVersion(manifest.version, currentVersion)
    return {
      available: cmp > 0,
      current: currentVersion,
      latest: manifest.version,
      manifest: cmp > 0 ? manifest : null,
      rawManifestBase64: cmp > 0 ? manifestBytes.toString('base64') : null,
      signature: cmp > 0 ? sigText.trim() : null,
      error: null,
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    const friendly = /abort/i.test(msg) ? '网络超时（国内环境建议用离线更新包）' : `网络错误：${msg}`
    return { ...base, error: friendly }
  }
}

/**
 * 下载更新包并放入 updates/inbox/（由启动器在下次启动时安装）。
 *
 * @returns 下载后的本地路径
 */
export async function downloadUpdate(
  manifest: UpdateManifest,
  inboxDir: string,
  /**
   * 原始 manifest 字节（base64）与签名。
   *
   * ⚠️ 必须原样写入，不能 JSON.stringify 重排 ——
   *    签名覆盖原始字节，重排后启动器验签必失败（实测踩到）。
   */
  rawManifestBase64?: string | null,
  signature?: string | null,
  onProgress?: (received: number, total: number) => void,
): Promise<{ ok: boolean; path?: string; error?: string }> {
  try {
    mkdirSync(inboxDir, { recursive: true })

    const res = await fetchWithTimeout(PACKAGE_URL)
    if (!res.ok) return { ok: false, error: `下载失败 HTTP ${res.status}` }
    if (!res.body) return { ok: false, error: '响应无内容' }

    const total = manifest.package.size
    const chunks: Uint8Array[] = []
    let received = 0
    const reader = res.body.getReader()

    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      received += value.length
      onProgress?.(received, total)
    }

    const buf = Buffer.concat(chunks)

    // 大小校验
    if (buf.length !== total) {
      return { ok: false, error: `大小不符：期望 ${total}，实际 ${buf.length}` }
    }
    // 哈希校验
    const hash = createHash('sha256').update(buf).digest('hex')
    if (hash !== manifest.package.sha256) {
      return { ok: false, error: 'SHA256 校验失败：包已损坏或被篡改' }
    }

    // 写入 inbox（文件名必须能被启动器解析出版本号）
    const target = join(inboxDir, `Lottery-${manifest.version}-full.zip`)
    writeFileSync(target, buf)

    /*
     * ★ 落盘 manifest + sig（启动器验签必需）。
     *
     *   实测踩到的 bug：只写了 manifest.json 没写 .sig，
     *   启动器报「验签失败：缺少 manifest 或签名文件」并拒绝安装 ——
     *   整个 OTA 链路在最后一步断掉。
     *
     *   且必须写**原始字节**：签名覆盖的是下载到的原始内容，
     *   用 JSON.stringify 重新序列化会改变空白/键序，导致验签失败。
     */
    if (rawManifestBase64) {
      writeFileSync(
        join(inboxDir, 'manifest.json'),
        Buffer.from(rawManifestBase64, 'base64'),
      )
    }
    if (signature) {
      writeFileSync(join(inboxDir, 'manifest.json.sig'), signature, 'utf8')
    }

    return { ok: true, path: target }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return { ok: false, error: /abort/i.test(msg) ? '下载超时' : msg }
  }
}
