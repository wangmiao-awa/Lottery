/**
 * 开发模式：Vite dev server + Electron 热加载。
 *
 * 主进程改动需要手动重启（esbuild watch 会重编，但 Electron 不会自动重启）。
 */

import { spawn } from 'node:child_process'
import { createServer } from 'vite'
import electronPath from 'electron'
import { build } from 'esbuild'

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

// 1. 先打包主进程与 preload
await import('./build-main.mjs')

// 2. 启动 Vite dev server
const server = await createServer({
  configFile: 'vite.config.ts',
  server: { port: 5173, strictPort: true },
})
await server.listen()
const info = server.config.server
const url = `http://localhost:${info.port}`
console.log(`[dev] Vite dev server: ${url}`)

// 3. 启动 Electron，注入 dev server 地址
const child = spawn(electronPath, ['dist/main/main.cjs'], {
  stdio: 'inherit',
  env: { ...env, VITE_DEV_SERVER_URL: url },
})

child.on('close', async (code) => {
  await server.close()
  process.exit(code ?? 0)
})

process.on('SIGINT', async () => {
  child.kill()
  await server.close()
  process.exit(0)
})
