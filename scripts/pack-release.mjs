/**
 * M6 发布打包：三类产物，各自职责分明。
 *
 *   release/
 *     ota/
 *       Lottery-full.zip          ← OTA 载荷：**只含应用代码**（main/preload/renderer/orbit + package.json）
 *       manifest.json             ← OTA 清单
 *       manifest.json.sig         ← ECDSA 签名
 *     full/
 *       Lottery-<ver>-portable-win64.zip   ← 整包：启动器 + app/<ver>/（含 Electron 运行时）
 *     app/
 *       <ver>/                    ← 版本化应用目录（integrity.json 在此）
 *
 * ══ 为什么 OTA 包不含 Electron 运行时 ══
 *
 *   1. 用户机器上已有运行时（由整包首次安装提供）
 *   2. 启动器不参与 OTA 更新 —— 它是「砖机保险」，必须稳定，
 *      一旦启动器自身坏了就没有任何东西能修复它
 *   3. Electron 运行时 ~240MB，而应用代码只有几 MB
 *      → 每次更新下 240MB 是巨大的浪费
 *
 *   例外：Electron 大版本升级时，manifest 里 needsRuntime=true，
 *        此时 OTA 包退化为完整包（见 buildOta 的 runtimeChanged 分支）。
 *
 * 用法：
 *   node scripts/pack-release.mjs               # 完整发布（OTA + 整包）
 *   node scripts/pack-release.mjs --ota-only    # 只出 OTA 包（日常更新）
 *   node scripts/pack-release.mjs --full-only   # 只出整包（首发）
 *   node scripts/pack-release.mjs 1.4.2         # 指定版本
 */

import { createHash } from 'node:crypto'
import {
  copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync,
  rmSync, statSync, writeFileSync,
} from 'node:fs'
import { join, relative, sep } from 'node:path'
import { execFileSync } from 'node:child_process'

// ── 参数 ──
const argv = process.argv.slice(2)
const otaOnly = argv.includes('--ota-only')
const fullOnly = argv.includes('--full-only')
const version = argv.find((a) => /^\d+\.\d+\.\d+/.test(a))
  ?? JSON.parse(readFileSync('package.json', 'utf8')).version

const RELEASE = 'release'
const APP_STAGE = join(RELEASE, 'app', version)
const OTA_DIR = join(RELEASE, 'ota')
const FULL_DIR = join(RELEASE, 'full')

console.log(`═══ 打包 ${version} ${otaOnly ? '(仅 OTA)' : fullOnly ? '(仅整包)' : '(OTA + 整包)'} ═══`)
console.log('')

// ── 0. 清理（保留其他版本目录，只清本次）──
rmSync(OTA_DIR, { recursive: true, force: true })
rmSync(FULL_DIR, { recursive: true, force: true })
rmSync(APP_STAGE, { recursive: true, force: true })
mkdirSync(APP_STAGE, { recursive: true })
mkdirSync(OTA_DIR, { recursive: true })
mkdirSync(FULL_DIR, { recursive: true })

// ── 1. 构建 ──
console.log('[1/6] 构建渲染层与主进程…')
execFileSync('node', ['scripts/build-orbit.mjs'], { stdio: 'inherit' })
execFileSync('node', ['scripts/build-main.mjs'], { stdio: 'inherit' })

// ── 2. 组装应用代码（OTA 包的全部内容）──
console.log('[2/6] 组装应用代码…')
const APP_ITEMS = [
  ['dist/main', 'main'],
  ['dist/preload', 'preload'],
  ['dist/renderer', 'renderer'],
  ['dist/orbit', 'orbit'],
]
// 生产包排除 source map（占 72% 体积且无运行时用途）
const EXCLUDE = new Set(['.map'])
for (const [src, dst] of APP_ITEMS) {
  if (!existsSync(src)) { console.warn(`  ⚠ 跳过（不存在）: ${src}`); continue }
  cpSync(src, join(APP_STAGE, dst), {
    recursive: true,
    filter: (s) => !EXCLUDE.has(s.slice(s.lastIndexOf('.'))),
  })
}

// package.json：Electron 靠它定位入口（main 字段）
writeFileSync(join(APP_STAGE, 'package.json'), JSON.stringify({
  name: 'lottery',
  version,
  main: 'main/main.cjs',
}, null, 2) + '\n', 'utf8')

// ── 3. integrity.json ──
console.log('[3/6] 生成完整性清单…')
function walk(dir, base = dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, base, out)
    else out.push(full)
  }
  return out
}

const files = {}
let appBytes = 0
for (const full of walk(APP_STAGE)) {
  const rel = relative(APP_STAGE, full).split(sep).join('/')
  if (rel === 'integrity.json') continue
  const buf = readFileSync(full)
  files[rel] = createHash('sha256').update(buf).digest('hex')
  appBytes += buf.length
}
writeFileSync(join(APP_STAGE, 'integrity.json'),
  JSON.stringify({ version, files }, null, 2) + '\n', 'utf8')
console.log(`  ${Object.keys(files).length} 个文件，${(appBytes / 1024 / 1024).toFixed(2)} MB`)

// ── 4. OTA 包：只有应用代码 ──
if (!fullOnly) {
  console.log('[4/6] 打 OTA 包（仅应用代码）…')
  const otaZip = join(OTA_DIR, 'Lottery-full.zip')
  compressDir(APP_STAGE, otaZip)
  const size = statSync(otaZip).size
  console.log(`  Lottery-full.zip  ${(size / 1024 / 1024).toFixed(2)} MB`)
  console.log(`  （对比整包：省掉 Electron 运行时 ~240MB）`)

  // manifest
  const manifest = {
    schema: 1,
    channel: 'stable',
    version,
    minLauncher: '1.0.0',
    releasedAt: new Date().toISOString(),
    needsRuntime: false,   // ← OTA 包不含运行时
    notes: '',
    package: {
      // 恒定资产名（DESIGN.md §14.9）：版本号不进 URL
      url: 'https://github.com/wangmiao-awa/Lottery/releases/latest/download/Lottery-full.zip',
      size,
      sha256: createHash('sha256').update(readFileSync(otaZip)).digest('hex'),
    },
  }
  writeFileSync(join(OTA_DIR, 'manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  console.log('  manifest.json（needsRuntime=false）')
}

// ── 5. 整包：启动器 + 应用（含 Electron 运行时）──
if (!otaOnly) {
  console.log('[5/6] 打整包（含 Electron 运行时）…')
  const fullStage = join(FULL_DIR, `Lottery-${version}-portable-win64`)
  mkdirSync(fullStage, { recursive: true })

  // ① 启动器
  const launcherExe = findLauncherExe()
  if (launcherExe) {
    copyFileSync(launcherExe, join(fullStage, 'Lottery.exe'))
    console.log(`  启动器: ${(statSync(launcherExe).size / 1024).toFixed(0)} KB`)
  } else {
    console.warn('  ⚠ 未找到启动器 exe，先运行 dotnet build')
  }

  // ② 应用代码
  cpSync(APP_STAGE, join(fullStage, 'app', version), { recursive: true })

  // ③ Electron 运行时（electron-builder 精简版）
  const runtime = ensureElectronRuntime(version)
  if (runtime) {
    cpSync(runtime, join(fullStage, 'app', version), { recursive: true })
    console.log(`  Electron 运行时已合入 app/${version}/`)
  }

  // ④ 绿色版标记 + 说明
  writeFileSync(join(fullStage, 'portable.flag'), '', 'utf8')
  writeFileSync(join(fullStage, 'README.txt'), [
    `Lottery ${version} 绿色版`,
    '',
    '双击 Lottery.exe 启动。',
    '',
    '目录说明：',
    '  Lottery.exe      启动器（版本管理 / 更新 / 回滚）',
    '  app/<ver>/       应用本体（每个版本一个目录）',
    '  data/            你的数据（名单 / 记录 / 设置）',
    '  updates/inbox/   把更新包放这里，启动时自动安装',
    '  portable.flag    绿色版标记（数据跟着 exe 走）',
    '',
    '更新方式：',
    '  1. 联网：应用内「检查更新」',
    '  2. 离线：把 Lottery-full.zip 放进 updates/inbox/',
  ].join('\r\n'), 'utf8')

  // ⑤ 打 zip
  const fullZip = join(FULL_DIR, `Lottery-${version}-portable-win64.zip`)
  compressDir(fullStage, fullZip)
  const fullSize = statSync(fullZip).size
  console.log(`  Lottery-${version}-portable-win64.zip  ${(fullSize / 1024 / 1024).toFixed(1)} MB`)

  // ⑥ checksums
  writeFileSync(join(FULL_DIR, 'checksums.txt'),
    `${createHash('sha256').update(readFileSync(fullZip)).digest('hex')}  Lottery-${version}-portable-win64.zip\n`,
    'utf8')

  // ⑦ 清理暂存目录（只留 zip）
  rmSync(fullStage, { recursive: true, force: true })
}

// ── 6. 汇总 ──
console.log('[6/6] 完成')
console.log('')
console.log('═══ 产物 ═══')
if (!fullOnly) {
  console.log(`  release/ota/Lottery-full.zip        ${(statSync(join(OTA_DIR, 'Lottery-full.zip')).size / 1024 / 1024).toFixed(2)} MB  ← OTA`)
  console.log(`  release/ota/manifest.json`)
}
if (!otaOnly) {
  const z = join(FULL_DIR, `Lottery-${version}-portable-win64.zip`)
  if (existsSync(z)) {
    console.log(`  release/full/Lottery-${version}-portable-win64.zip  ${(statSync(z).size / 1024 / 1024).toFixed(1)} MB  ← 整包`)
  }
}
console.log('')
console.log('下一步：')
if (!fullOnly) console.log('  node scripts/sign-manifest.mjs release/ota/manifest.json')
console.log('  发布：gh release create v' + version + ' release/ota/* release/full/*')

// ═══════════════════════════════════════════════════════
// helpers
// ═══════════════════════════════════════════════════════

/** 用 PowerShell Compress-Archive 压缩目录内容（zip 根 = 目录内容）。 */
function compressDir(srcDir, outZip) {
  rmSync(outZip, { force: true })
  execFileSync('powershell', [
    '-NoProfile', '-Command',
    `Compress-Archive -Path '${srcDir}\\*' -DestinationPath '${outZip}' -CompressionLevel Optimal -Force`,
  ], { stdio: 'pipe' })
}

/** 找启动器 exe（Release 优先，其次 Debug）。 */
function findLauncherExe() {
  const candidates = [
    'src/Launcher/bin/Release/net10.0/win-x64/publish/LotteryLauncher.exe',
    'src/Launcher/bin/Release/net10.0/LotteryLauncher.exe',
    'src/Launcher/bin/Debug/net10.0/LotteryLauncher.exe',
  ]
  for (const c of candidates) {
    if (existsSync(c)) return c
  }
  return null
}

/**
 * 准备精简版 Electron 运行时。
 *
 * 优先用 electron-builder 的 --dir 产物（已裁剪 locales/pdb，asar 打包）；
 * 失败则回退到 node_modules/electron/dist（带警告）。
 *
 * @returns 运行时目录（要复制进 app/<ver>/ 的内容），或 null
 */
function ensureElectronRuntime(ver) {
  const outDir = 'out/electron'
  // electron-builder --dir 的产物在 win-unpacked/ 下（不是 outDir 根）
  const winUnpackedDir = join(outDir, 'win-unpacked')
  const marker = join(winUnpackedDir, 'Lottery.exe')
  if (existsSync(marker)) {
    console.log('  复用已构建的 Electron 运行时 out/electron/win-unpacked/')
    return winUnpackedDir
  }

  // electron-builder 需要一个 build 配置
  const builderCfg = 'electron-builder.yml'
  if (!existsSync(builderCfg)) {
    writeFileSync(builderCfg, [
      'appId: com.wangmiao.lottery',
      'productName: Lottery',
      'directories:',
      '  output: out/electron',
      '  buildResources: build',
      'files:',
      '  - dist/**/*',
      '  - package.json',
      'asar: true',
      'win:',
      '  target: dir',
      '  artifactName: Lottery',
      'electronLanguages:',
      '  - zh-CN',
      '  - en-US',
    ].join('\n') + '\n', 'utf8')
  }

  try {
    console.log('  构建精简 Electron 运行时（electron-builder）…')
    execFileSync('node_modules/.bin/electron-builder.cmd', ['--win', '--dir'], {
      stdio: 'inherit',
      env: {
        ...process.env,
        // 国内网络：electron 与 builder 工具链走 npmmirror 镜像
        // （直连 github 会 ECONNRESET，实测）
        ELECTRON_MIRROR: 'https://npmmirror.com/mirrors/electron/',
        ELECTRON_BUILDER_BINARIES_MIRROR: 'https://npmmirror.com/mirrors/electron-builder-binaries/',
        ELECTRON_CACHE: join(process.env.LOCALAPPDATA ?? '', 'electron', 'Cache'),
        CSC_IDENTITY_AUTO_DISCOVERY: 'false',
      },
    })
    const winUnpacked = join(outDir, 'win-unpacked')
    if (existsSync(winUnpacked)) {
      console.log(`  运行时: ${winUnpacked}`)
      return winUnpacked
    }
    if (existsSync(marker)) return outDir
  } catch (e) {
    console.warn('  ⚠ electron-builder 失败，回退到 node_modules/electron/dist')
  }

  const fallback = 'node_modules/electron/dist'
  if (existsSync(fallback)) {
    console.warn(`  ⚠ 使用未精简运行时（~240MB）: ${fallback}`)
    return fallback
  }
  return null
}
