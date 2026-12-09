import { defineConfig } from 'vite'
import { resolve } from 'node:path'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))

/**
 * Vite 配置 —— 只负责渲染进程。
 *
 * 主进程与 preload 用 esbuild 单独打包（见 scripts/build-main.mjs），
 * 因为 Electron 主进程需要 CommonJS/ESM 的特定处理，且必须外部化 electron 模块。
 */
export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  base: './', // 关键：打包后用 file:// 加载，必须相对路径
  build: {
    outDir: resolve(__dirname, 'dist/renderer'),
    emptyOutDir: true,
    target: 'chrome130',
    sourcemap: true,
    rollupOptions: {
      input: resolve(__dirname, 'src/renderer/index.html'),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  resolve: {
    // 允许 .ts 扩展名导入（与领域层保持一致）
    extensions: ['.ts', '.js', '.json'],
  },
})
