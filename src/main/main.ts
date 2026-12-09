/**
 * Electron 主进程。
 *
 * 职责（DESIGN.md §4.1）：
 *   · 窗口管理（主屏全屏 / 副屏控制台）
 *   · ROOT 解析（必须在 app.ready 之前完成）
 *   · 单实例锁
 *   · IPC 桥（白名单通道，contextIsolation）
 *
 * 主进程保持「薄」——所有业务逻辑在 renderer 的 domain/app 层。
 */

import { app, BrowserWindow, ipcMain, screen } from 'electron'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { buildPaths, resolveRoot, type Paths } from '../app/paths.ts'
import {
  cleanupTempFiles,
  readLauncherState,
} from '../app/persistence.ts'

/**
 * 产物是 CommonJS（见 scripts/build-main.mjs 的说明），
 * 所以 __dirname 原生可用 —— 不要用 import.meta.url，
 * 它在 CJS 里是 undefined，会导致 fileURLToPath 抛 ERR_INVALID_ARG_TYPE。
 */

/** 全局路径表，ready 前初始化 */
let paths: Paths | null = null
let mainWindow: BrowserWindow | null = null
let consoleWindow: BrowserWindow | null = null

/**
 * 读取应用版本。
 *
 * 开发模式下 app.getVersion() 返回的是 Electron 自身的版本，
 * 所以从 package.json 读。打包后由 electron-builder 注入，用 app.getVersion()。
 */
function readPackageVersion(): string {
  // dist/main/ → 上两级是项目根
  const candidates = [
    join(__dirname, '../../package.json'),
    join(__dirname, '../../../package.json'),
  ]
  for (const p of candidates) {
    try {
      if (!existsSync(p)) continue
      const pkg = JSON.parse(readFileSync(p, 'utf8')) as { version?: string }
      if (pkg.version) return pkg.version
    } catch {
      /* 继续尝试下一个 */
    }
  }
  return '0.0.0'
}

/**
 * ROOT 解析必须在 app.ready 之前完成。
 *
 * 因为 app.setPath('userData', ...) 只在 ready 前有效。
 * 这是绿色版最容易翻车的地方（DESIGN.md §15.2 差异 1）。
 */
function initializeRoot(): Paths {
  // exe 所在目录 —— 绝不用 process.cwd()
  const exeDir = app.isPackaged
    ? dirname(app.getPath('exe'))
    : process.cwd()

  const rootInfo = resolveRoot({ exeDir })
  console.log(`[root] ${rootInfo.mode} @ ${rootInfo.root}  (依据: ${rootInfo.reason})`)

  // 读 state.json 获取数据目录重定向
  const stateFile = join(rootInfo.root, 'state.json')
  const launcherState = readLauncherState(stateFile)
  const dataRoot = launcherState?.dataRoot
  if (dataRoot) console.log(`[root] 数据目录重定向到 ${dataRoot}`)

  const p = buildPaths(rootInfo.root, dataRoot)

  // 把 Electron 的 userData 指向我们自己的 data 目录
  // 否则 Electron 会写到 %APPDATA%\<productName>，绿色版就「数据丢了」
  app.setPath('userData', p.dataDir)
  app.setPath('sessionData', join(p.dataDir, '.cache'))

  // 确保目录存在
  for (const dir of [p.dataDir, p.historyDir, p.backupDir, p.updatesDir, p.inboxDir]) {
    mkdirSync(dir, { recursive: true })
  }

  return p
}

// ─────────────────────────────────────────────────────────────
// 单实例锁：防止误双击开两个实例写坏数据
// ─────────────────────────────────────────────────────────────
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  console.warn('[app] 已有实例在运行，退出')
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
}

// 禁用硬件加速时可通过环境变量控制（排障用）
if (process.env.LOTTERY_DISABLE_GPU === '1') {
  app.disableHardwareAcceleration()
}

app.whenReady().then(() => {
  paths = initializeRoot()

  // 清理上次被强杀留下的临时文件
  const cleaned = cleanupTempFiles(paths.dataDir)
  if (cleaned > 0) console.log(`[cleanup] 清理了 ${cleaned} 个残留临时文件`)

  registerIpc()
  createMainWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })
})

app.on('window-all-closed', () => {
  // Windows 上关窗即退出
  if (process.platform !== 'darwin') app.quit()
})

// ─────────────────────────────────────────────────────────────
// 窗口
// ─────────────────────────────────────────────────────────────

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1600,
    height: 900,
    show: false,
    backgroundColor: '#0a0a12',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/preload.cjs'),
      // 安全基线：渲染进程不得直接访问 Node
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
  })

  loadRenderer(mainWindow)

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

/**
 * 加载渲染进程。
 *
 * 开发模式走 Vite dev server，生产模式走打包文件。
 * 注意 VITE_DEV_SERVER_URL 由 npm script 注入。
 */
function loadRenderer(win: BrowserWindow): void {
  const devUrl = process.env.VITE_DEV_SERVER_URL
  if (devUrl) {
    win.loadURL(devUrl)
    win.webContents.openDevTools({ mode: 'detach' })
    return
  }

  // __dirname = dist/main/，渲染产物在 dist/renderer/
  const indexPath = join(__dirname, '../renderer/index.html')
  if (!existsSync(indexPath)) {
    throw new Error(`渲染进程入口不存在: ${indexPath}`)
  }
  win.loadFile(indexPath)
}

// ─────────────────────────────────────────────────────────────
// IPC（白名单通道 + 输入校验）
// ─────────────────────────────────────────────────────────────

function registerIpc(): void {
  if (!paths) throw new Error('paths 未初始化')
  const p = paths

  /** 只读：运行时信息 */
  ipcMain.handle('app:info', () => ({
    // app.getVersion() 在未打包时读的是 Electron 的版本，
    // 所以开发模式下显式用 package.json 的 version
    version: app.isPackaged ? app.getVersion() : readPackageVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    root: p.root,
    dataDir: p.dataDir,
    isPackaged: app.isPackaged,
    platform: process.platform,
  }))

  /** 只读：显示器列表（双屏模式用） */
  ipcMain.handle('app:displays', () => {
    return screen.getAllDisplays().map((d) => ({
      id: d.id,
      bounds: d.bounds,
      workArea: d.workArea,
      scaleFactor: d.scaleFactor,
      primary: d.id === screen.getPrimaryDisplay().id,
    }))
  })

  /** 窗口控制：全屏切换 */
  ipcMain.handle('window:setFullscreen', (_e, value: unknown) => {
    if (typeof value !== 'boolean') throw new Error('参数必须是 boolean')
    mainWindow?.setFullScreen(value)
    return mainWindow?.isFullScreen() ?? false
  })

  /** 打开控制台窗口（副屏或独立窗口） */
  ipcMain.handle('window:openConsole', () => {
    if (consoleWindow && !consoleWindow.isDestroyed()) {
      consoleWindow.focus()
      return true
    }
    consoleWindow = new BrowserWindow({
      width: 1100,
      height: 760,
      backgroundColor: '#111118',
      autoHideMenuBar: true,
      webPreferences: {
        preload: join(__dirname, '../preload/preload.cjs'),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    })
    const devUrl = process.env.VITE_DEV_SERVER_URL
    if (devUrl) consoleWindow.loadURL(`${devUrl}#/console`)
    else consoleWindow.loadFile(join(__dirname, '../renderer/index.html'), { hash: 'console' })

    consoleWindow.on('closed', () => {
      consoleWindow = null
    })
    return true
  })
}
