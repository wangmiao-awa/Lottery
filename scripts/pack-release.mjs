/**
 * M6 打包脚本：生成可发布的版本化目录结构。
 *
 * 产物：
 *   release/
 *     app/<version>/               ← Electron 应用（主进程 + renderer + orbit bundle）
 *       integrity.json             ← 文件清单 + SHA256（启动器校验用）
 *     Lottery-<version>-full.zip   ← 离线更新包（zip 根 = app/<version> 内容）
 *     manifest.json                ← OTA 清单（不含签名，签名由 sign-manifest.mjs 生成）
 *
 * 用法：
 *   node scripts/pack-release.mjs            # 用 package.json 的 version
 *   node scripts/pack-release.mjs 1.4.2      # 指定版本
 */

import { createHash } from 'node:crypto'
import {
  copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync,
  rmSync, statSync, writeFileSync,
} from 'node:fs'
import { join, relative, sep } from 'node:path'
import { execFileSync } from 'node:child_process'

const version = process.argv[2] ?? JSON.parse(readFileSync('package.json', 'utf8')).version
const RELEASE = 'release'
const STAGE = join(RELEASE, 'app', version)
const OUT_ZIP = join(RELEASE, `Lottery-${version}-full.zip`)

console.log(`═══ 打包版本 ${version} ═══`)

// ── 0. 清理 ──
rmSync(RELEASE, { recursive: true, force: true })
mkdirSync(STAGE, { recursive: true })

// ── 1. 构建（顺序敏感：build-orbit 已固化 vite → orbit 覆盖）──
console.log('[1/5] 构建渲染层与主进程…')
execFileSync('node', ['scripts/build-orbit.mjs'], { stdio: 'inherit' })
execFileSync('node', ['scripts/build-main.mjs'], { stdio: 'inherit' })

// ── 2. 组装 app/<ver>/ ──
console.log('[2/5] 组装应用目录…')
const items = [
  ['dist/main', 'main'],
  ['dist/preload', 'preload'],
  ['dist/renderer', 'renderer'],
  ['dist/orbit', 'orbit'],
]
for (const [src, dst] of items) {
  if (!existsSync(src)) { console.warn(`  跳过（不存在）: ${src}`); continue }
  cpSync(src, join(STAGE, dst), { recursive: true })
}

// Electron 运行时：开发态用 node_modules 里的 electron 目录
// （生产发布应替换为 electron-packager 产物；此处保持简单可跑）
const electronDist = 'node_modules/electron/dist'
if (existsSync(electronDist)) {
  console.log('  复制 Electron 运行时（~240MB，耗时较长）…')
  cpSync(electronDist, STAGE, { recursive: true })
  // electron.exe 改名为主程序名，启动器优先找 Lottery.exe
  const exe = join(STAGE, 'electron.exe')
  if (existsSync(exe)) copyFileSync(exe, join(STAGE, 'Lottery.exe'))
  // Electron 需要 package.json 定位入口
  writeFileSync(join(STAGE, 'package.json'), JSON.stringify({
    name: 'lottery',
    version,
    main: 'main/main.cjs',
  }, null, 2), 'utf8')
}

// ── 3. 生成 integrity.json ──
console.log('[3/5] 生成完整性清单…')
function walk(dir, base = dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) walk(full, base, out)
    else out.push(full)
  }
  return out
}

const files = {}
let total = 0
for (const full of walk(STAGE)) {
  const rel = relative(STAGE, full).split(sep).join('/')
  if (rel === 'integrity.json') continue // 清单自身不入清单
  const buf = readFileSync(full)
  files[rel] = createHash('sha256').update(buf).digest('hex')
  total += buf.length
}
writeFileSync(join(STAGE, 'integrity.json'), JSON.stringify({ version, files }, null, 2), 'utf8')
console.log(`  ${Object.keys(files).length} 个文件，${(total / 1024 / 1024).toFixed(1)} MB`)

// ── 4. 打离线包 ──
console.log('[4/5] 打包 zip…')
execFileSync('powershell', [
  '-NoProfile', '-Command',
  `Compress-Archive -Path '${STAGE}\\*' -DestinationPath '${OUT_ZIP}' -CompressionLevel Optimal -Force`,
], { stdio: 'inherit' })
const zipSize = statSync(OUT_ZIP).size
console.log(`  ${OUT_ZIP}  ${(zipSize / 1024 / 1024).toFixed(1)} MB`)

// ── 5. 生成 manifest（未签名）──
console.log('[5/5] 生成 OTA 清单…')
const manifest = {
  schema: 1,
  channel: 'stable',
  version,
  minLauncher: '1.0.0',
  releasedAt: new Date().toISOString(),
  notes: '',
  package: {
    // 恒定资产名（DESIGN.md §14.9）：版本号不进 URL
    url: `https://github.com/wangmiao-awa/Lottery/releases/latest/download/Lottery-full.zip`,
    size: zipSize,
    sha256: createHash('sha256').update(readFileSync(OUT_ZIP)).digest('hex'),
  },
}
writeFileSync(join(RELEASE, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')

// 同时产出恒定名的 zip（release 资产用）
copyFileSync(OUT_ZIP, join(RELEASE, 'Lottery-full.zip'))

console.log('')
console.log('✓ 打包完成')
console.log(`  release/app/${version}/          应用目录`)
console.log(`  release/Lottery-${version}-full.zip   离线包（版本化名）`)
console.log(`  release/Lottery-full.zip              离线包（恒定名，OTA 用）`)
console.log(`  release/manifest.json                 OTA 清单（待签名）`)
console.log('')
console.log('下一步：node scripts/sign-manifest.mjs')
