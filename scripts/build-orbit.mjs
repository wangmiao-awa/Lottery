/**
 * star-orbit 分支统一构建入口。
 *
 * 产物布局：
 *   dist/renderer/index.html           ← orbit.html（主进程入口，自包含单文件）
 *   dist/orbit/domain-bundle.js        ← 领域层 + 控制台逻辑 + xlsx-lite
 *   dist/orbit/audio-bundle.js         ← 音频引擎
 *   dist/main/main.cjs                 ← 主进程（build-main.mjs 独立跑）
 *
 * ══ 为什么不再跑 vite build ══
 *
 *   orbit.html 是完全自包含的单文件皮肤（180 KB，含全部 CSS+JS），
 *   不依赖任何 npm 模块。而旧的 PixiJS 版渲染层（src/renderer/）
 *   早已废弃 —— vite build 出来的 assets/*.js 从未被 index.html 引用。
 *
 *   实测：那 11 个 PixiJS 文件占 596.7 KB（OTA 包的 56%），
 *        纯死代码。移除 vite 步骤后：
 *          · 构建更快（省掉 rollup 打包）
 *          · OTA 包从 1.06 MB 降到 0.46 MB
 *          · 不再有「必须记得在 vite 之后覆盖 index.html」的顺序陷阱
 *
 *   如果将来要恢复 PixiJS 渲染层，把 vite 步骤加回来即可
 *   （但注意 emptyOutDir 会清空 dist/renderer，orbit.html 必须在其后复制）。
 */

import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

function run(cmd, args) {
  execFileSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' })
}

console.log('── 1/3 领域层 + 音频 bundle ──')
run('node', ['scripts/build-domain.mjs'])

console.log('── 2/3 清理废弃的 PixiJS 渲染层产物 ──')
const rendererDir = 'dist/renderer'
const assetsDir = join(rendererDir, 'assets')
if (existsSync(assetsDir)) {
  // 统计一下删了多少（便于确认死代码消失）
  let bytes = 0
  for (const name of readdirSync(assetsDir)) {
    const p = join(assetsDir, name)
    if (statSync(p).isFile()) bytes += statSync(p).size
  }
  rmSync(assetsDir, { recursive: true, force: true })
  console.log(`  已移除 PixiJS 死代码 ${(bytes / 1024).toFixed(1)} KB`)
} else {
  console.log('  无残留')
}

console.log('── 3/3 orbit.html 写入渲染入口 ──')
mkdirSync(rendererDir, { recursive: true })
copyFileSync('src/renderer-orbit/orbit.html', join(rendererDir, 'index.html'))
for (const asset of ['terminal.css', 'terminal-panels.css', 'terminal-motion.js', 'terminal-record.js', 'terminal-facility.js']) {
  copyFileSync(join('src/renderer-orbit', asset), join(rendererDir, asset))
}
const endfieldDir = join(rendererDir, 'endfield')
mkdirSync(endfieldDir, { recursive: true })
for (const asset of ['LICENSE', 'EndfieldByButan.ttf', 'theme.css', 'theme.js', 'contour.js', 'sequence.js', 'sequence.css']) {
  copyFileSync(join('src/renderer-orbit/endfield', asset), join(endfieldDir, asset))
}

const size = statSync(join(rendererDir, 'index.html')).size
console.log(`  index.html ${(size / 1024).toFixed(1)} KB`)

console.log('✓ star-orbit 渲染层构建完成（orbit 版入口）')
