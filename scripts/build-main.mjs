/**
 * 打包主进程与 preload。
 *
 * 为什么不用 Vite：
 *   · 主进程运行在 Node 环境，需要 external: ['electron']
 *   · preload 必须打包成 CJS（Electron 的 sandbox preload 不支持 ESM）
 *   · 产物路径必须与 main.ts 中的 join(__dirname, ...) 对应
 */

import { build } from 'esbuild'
import { rmSync, mkdirSync } from 'node:fs'

const watch = process.argv.includes('--watch')

rmSync('dist/main', { recursive: true, force: true })
rmSync('dist/preload', { recursive: true, force: true })
mkdirSync('dist/main', { recursive: true })
mkdirSync('dist/preload', { recursive: true })

/**
 * ⚠️ 关键约束：主进程与 preload 都必须打成 **CommonJS**。
 *
 * 原因：`electron` 包是 CJS 模块，且 Electron 的加载器不提供 ESM 具名导出。
 * 打成 ESM 会报：
 *   SyntaxError: The requested module 'electron' does not provide an export named 'BrowserWindow'
 *
 * 而 package.json 有 `"type": "module"`，所以 .js 默认按 ESM 解析。
 * 解决办法：产物扩展名用 `.cjs`，Node 会强制按 CommonJS 解析。
 */
const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  external: ['electron'],
  logLevel: 'info',
  format: 'cjs',
}

await build({
  ...common,
  entryPoints: ['src/main/main.ts'],
  outfile: 'dist/main/main.cjs',
})

await build({
  ...common,
  entryPoints: ['src/preload/preload.ts'],
  outfile: 'dist/preload/preload.cjs',
})

console.log('✓ 主进程与 preload 打包完成')
