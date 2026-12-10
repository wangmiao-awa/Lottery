/**
 * 构建启动器（NativeAOT 单文件，约 3 MB）。
 *
 * ⚠️ 为什么必须 AOT / self-contained：
 *   框架依赖的 dotnet build 只产出 LotteryLauncher.dll + 一个 apphost exe，
 *   后者运行时需要同目录的 .dll。只把 exe 复制进发行包会导致：
 *     "The application to execute does not exist: LotteryLauncher.dll"
 *   —— 用户拿到包根本启动不了（实测踩到）。
 *
 *   AOT 产出真正的单文件原生 exe（3.16 MB），零 .NET 运行时依赖。
 *
 * 用法：
 *   node scripts/build-launcher.mjs
 */

import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

const OUT = 'out/launcher'

console.log('── 构建启动器（NativeAOT）──')

// 清理旧产物
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })

try {
  execFileSync('dotnet', [
    'publish', 'src/Launcher/Launcher.csproj',
    '-c', 'Release',
    '-r', 'win-x64',
    '-p:PublishAot=true',
    '-p:StripSymbols=true',
    // 关掉 JSON 的 AOT 警告（我们用反射式序列化，实测运行正常；
    // 若将来需要严格 AOT 安全，改用 JsonSerializerContext 源生成）
    '-p:SuppressTrimAnalysisWarnings=true',
    '-p:IlcGenerateCompleteTypeMetadata=true',
    '-o', OUT,
  ], { stdio: 'inherit' })
} catch (e) {
  console.error('AOT 构建失败。可能缺少 C++ 工具链（VS「使用 C++ 的桌面开发」）。')
  console.error('回退方案：用 self-contained 单文件（约 70 MB）')
  process.exit(1)
}

// 删除 pdb（调试符号，13 MB）
const files = readdirSync(OUT)
for (const f of files) {
  if (f.endsWith('.pdb')) rmSync(join(OUT, f), { force: true })
}

const exe = join(OUT, 'LotteryLauncher.exe')
if (!existsSync(exe)) {
  console.error('构建产物缺失 LotteryLauncher.exe')
  process.exit(1)
}

const size = statSync(exe).size
console.log(`✓ 启动器 ${(size / 1024 / 1024).toFixed(2)} MB（单文件，无 .NET 依赖）`)

// 自检：确认是真正的单文件（同目录不应有 .dll）
const leftover = readdirSync(OUT).filter((f) => f.endsWith('.dll'))
if (leftover.length > 0) {
  console.warn(`⚠ 同目录仍有 dll: ${leftover.join(', ')}`)
  console.warn('  AOT 应该产出纯单文件，请检查配置')
}
