/**
 * star-orbit 分支统一构建入口。
 *
 * ⚠️ 顺序敏感：vite build 的 emptyOutDir 会清空 dist/renderer，
 * 把自己的 index.html 写进去。orbit.html 必须在 vite 之后复制覆盖，
 * 否则主进程加载到的是旧 Pixi 版渲染层（实测踩过：
 *   只跑 vite build 后控制台 DOM 全部缺失，页面静默回退）。
 *
 * 产物布局：
 *   dist/renderer/index.html          ← orbit.html（主进程入口）
 *   dist/orbit/domain-bundle.js       ← 领域层+控制台逻辑
 *   dist/orbit/audio-bundle.js        ← 音频引擎
 *   dist/main/main.cjs                ← 主进程（build-main.mjs 独立跑）
 */

import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync } from 'node:fs'

function run(cmd, args) {
  execFileSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' })
}

console.log('── 1/3 领域层 + 音频 bundle ──')
run('node', ['scripts/build-domain.mjs'])

console.log('── 2/3 Vite 渲染层（旧 Pixi 版，作为 fallback 保留在 assets） ──')
run('node', ['node_modules/vite/bin/vite.js', 'build'])

console.log('── 3/3 orbit.html 覆盖为渲染入口 ──')
copyFileSync('src/renderer-orbit/orbit.html', 'dist/renderer/index.html')
mkdirSync('dist/renderer', { recursive: true })

console.log('✓ star-orbit 渲染层构建完成（orbit 版入口）')
