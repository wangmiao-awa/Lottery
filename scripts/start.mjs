/**
 * 启动已构建的应用。
 *
 * 为什么需要这个脚本而不是直接 `electron dist/main/main.cjs`：
 *   · 环境变量 ELECTRON_RUN_AS_NODE 若被继承会导致 electron 模块为空对象
 *     （表现为 Cannot read properties of undefined (reading 'requestSingleInstanceLock')）
 *   · 需要解析 electron 二进制路径（开发时在 node_modules，打包后不同）
 */

import { spawn } from 'node:child_process'
import electronPath from 'electron'

const env = { ...process.env }
// 关键：清掉这个变量，否则 Electron 以纯 Node 模式运行
delete env.ELECTRON_RUN_AS_NODE

const child = spawn(electronPath, ['dist/main/main.cjs'], {
  stdio: 'inherit',
  env,
})

child.on('close', (code) => {
  process.exit(code ?? 0)
})

process.on('SIGINT', () => {
  child.kill()
})
