/**
 * 构建 Electron 运行时（electron-builder --dir，含 asar）。
 *
 * 单独拆出来是因为：pack-release.mjs 里内联调用 electron-builder 时，
 * .cmd 在 execFileSync 下的行为不稳定（ENOENT / 静默失败回退到 240MB 版）。
 * 独立脚本手动跑更可靠，pack-release 只负责「检测 + 复用」。
 *
 * 产物：out/electron/win-unpacked/（含 Lottery.exe + resources/app.asar）
 *
 * 用法：node scripts/build-runtime.mjs
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const OUT = 'out/electron'
const UNPACKED = join(OUT, 'win-unpacked')
const ASAR = join(UNPACKED, 'resources', 'app.asar')

/**
 * 检查是否需要重建。
 *
 * ⚠️ 时间戳判断不可靠（实测反复踩到）：
 *   pack-release 会先跑 build-orbit，重写 dist/renderer/index.html，
 *   时间戳永远比 asar 新 → 每次误判「过期」→ 重建 310MB。
 *   而 index.html 其实**不进 asar**（asar 里是 orbit.html 的副本）。
 *
 * 改为内容哈希判断：把进 asar 的文件算哈希，与上次记录比对。
 */
const HASH_FILE = join(OUT, '.build-hash')

function contentHash() {
  const h = createHash('sha256')
  // 只算进 asar 的文件（与 electron-builder.yml 的 files 配置对应）
  for (const f of ['dist/main/main.cjs', 'dist/preload/preload.cjs']) {
    h.update(readFileSync(f))
  }
  return h.digest('hex')
}

function needsRebuild() {
  if (!existsSync(ASAR)) return true
  if (!existsSync(HASH_FILE)) return true
  try {
    return readFileSync(HASH_FILE, 'utf8').trim() !== contentHash()
  } catch {
    return true
  }
}

if (!needsRebuild()) {
  console.log('✓ 运行时已是最新，跳过（asar 比代码新）')
  process.exit(0)
}

console.log('── 构建 Electron 运行时 ──')
if (existsSync(OUT)) {
  console.log('  清除过期产物…')
  rmSync(OUT, { recursive: true, force: true })
}

try {
  /*
   * ⚠️ 不要用 'node_modules/.bin/electron-builder.cmd' + shell:true：
   *   cmd 把正斜杠路径当成参数分隔，报
   *   "'node_modules' is not recognized as an internal or external command"
   *   （实测踩到）。
   *
   *   改用 node 直接执行 electron-builder 的 JS 入口，跨平台且无 shell 转义问题。
   */
  execFileSync(process.execPath, ['node_modules/electron-builder/cli.js', '--win', '--dir'], {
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
} catch (e) {
  console.error('electron-builder 失败')
  process.exit(1)
}

if (!existsSync(ASAR)) {
  console.error('产物缺少 resources/app.asar')
  process.exit(1)
}

const exeSize = statSync(join(UNPACKED, 'Lottery.exe')).size
const asarSize = statSync(ASAR).size
console.log(`✓ 运行时就绪`)
console.log(`  Lottery.exe   ${(exeSize / 1024 / 1024).toFixed(1)} MB`)
console.log(`  app.asar      ${(asarSize / 1024 / 1024).toFixed(2)} MB`)
