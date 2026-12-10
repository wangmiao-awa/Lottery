/**
 * 打包领域层为浏览器可用的 IIFE（给 orbit.html 注入）。
 *
 * orbit.html 是纯 ES5 单文件、已验证的演出层。
 * 领域层（M1）是 TypeScript + Node 依赖，不能直接 <script> 引入。
 * 这里用 esbuild 打成单个 IIFE，挂 window.LotteryDomain。
 */

import { build } from 'esbuild'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'

mkdirSync('dist/orbit', { recursive: true })
// orbit.html 是 star-orbit 分支的渲染入口：
// 它引用 ../orbit/*.js，因此把 bundle 同时放进 dist/orbit/，
// 再把 orbit.html 复制为 dist/renderer/index.html（主进程加载点不变）。
// xlsx UMD 给 orbit.html 的 Excel 导入用
if (existsSync('node_modules/xlsx/dist/xlsx.mini.min.js')) {
  copyFileSync('node_modules/xlsx/dist/xlsx.mini.min.js', 'dist/orbit/xlsx.mini.min.js')
}
copyFileSync('src/renderer-orbit/orbit.html', 'dist/renderer/index.html')

await build({
  entryPoints: ['src/domain/entry-browser.ts'],
  bundle: true,
  // IIFE：拿到一个全局变量，ES5 环境直接可用
  format: 'iife',
  // 挂到 window.LotteryDomain
  globalName: 'LotteryDomain',
  target: 'es2017',
  outfile: 'dist/orbit/domain-bundle.js',
  sourcemap: false,
  logLevel: 'info',
})

console.log('✓ domain-bundle.js → window.LotteryDomain = { draw, buildPool, ... }')

/*
 * 音频引擎：TickEngine（前瞻调度 + 三段交叉淡化）。
 * 单独打包 —— 页面加载即注入，但 ensureStarted() 必须在用户手势内调用
 * （浏览器自动播放策略），这是 TickEngine 已处理的约束。
 */
await build({
  entryPoints: ['src/audio/synth.ts'],
  bundle: true,
  format: 'iife',
  globalName: 'LotteryAudio',
  target: 'es2017',
  outfile: 'dist/orbit/audio-bundle.js',
  sourcemap: false,
  logLevel: 'info',
})

console.log('✓ audio-bundle.js → window.LotteryAudio = { TickEngine, ... }')
