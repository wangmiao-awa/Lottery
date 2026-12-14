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

import { app, BrowserWindow, ipcMain, net, screen } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { buildPaths, resolveRoot, type Paths } from '../app/paths.ts'
import { endfieldOptions } from '../app/endfield.ts'
import { terminalOptions } from '../app/terminal.ts'
import { checkUpdate, downloadUpdate, setFetchImpl } from '../app/updater.ts'
import type { DrawRecord, Person } from '../domain/types.ts'

/**
 * 更新包验签公钥（ECDSA P-256 SPKI PEM）。
 * 与 src/Launcher/Keys.cs 中的是同一把 —— 两处必须保持一致，
 * 否则应用验过的包启动器会拒绝（或反之）。
 */
const UPDATE_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEzUQqqKikWkPt73X6cb8Hq2jcu3qO
Wz4HPVzXCZ8f4ANmi8ycyqXKH+9gfp4D9QXDwprbmHrHTYTh91kKT2cylA==
-----END PUBLIC KEY-----`
import {
  cleanupTempFiles,
  readLauncherState,
  atomicWriteFile,
  atomicWriteJson,
  readJsonSafe,
  snapshotBeforeWrite,
  writePending,
  finalizeDraw,
  findPendingDraws,
  pendingSummary,
  readHistory,
  drawRecordPath,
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
  if (app.isPackaged) return app.getVersion()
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
  /*
   * ★ 注入 Electron 的 net.fetch 给更新模块。
   *   主进程全局 fetch 在部分网络环境失败（fetch failed），
   *   而 net.fetch 走 Chromium 网络栈，遵守系统代理设置，更可靠。
   */
  setFetchImpl((url, init) => net.fetch(url, init as never))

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
    const readyFile = process.env.LOTTERY_WINDOW_READY_FILE
    if (readyFile) {
      try {
        writeFileSync(readyFile, '', { flag: 'wx' })
      } catch (error) {
        console.warn('[launcher] 无法写入窗口就绪标记', error)
      }
    }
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
  void win.loadFile(indexPath).catch((error: unknown) => {
    if (win.isDestroyed()) return
    console.error('[app] 加载主窗口失败', error)
    app.exit(1)
  })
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

  // ───────────────────────────────────────────────────────
  // M4：数据持久化通道（白名单 + 输入校验）
  // ───────────────────────────────────────────────────────

  /** 人员名单的形状校验（宽度有限，拒绝可疑结构即可） */
  function validatePeople(people: unknown): people is Person[] {
    if (!Array.isArray(people) || people.length === 0 || people.length > 2000) return false
    return people.every((p) => {
      if (typeof p !== 'object' || p === null) return false
      const o = p as Record<string, unknown>
      return typeof o.id === 'string' && typeof o.name === 'string' &&
        Number.isInteger(o.weight) && typeof o.enabled === 'boolean'
    })
  }

  /** 读运行时状态：名单 + 设置 + 本轮标记（启动时渲染层调用一次） */
  ipcMain.handle('state:load', () => {
    const roster = readJsonSafe<{ schema: number; epoch: number; people: unknown[]; lastConfirmedDrawId?: string }>(p.rosterFile)
    const settings = readJsonSafe<Record<string, unknown>>(p.settingsFile)
    const pending = findPendingDraws(p.historyDir, roster.value?.lastConfirmedDrawId)
    return {
      roster: roster.value ?? { schema: 1, epoch: 0, people: [] },
      settings: settings.value ?? null,
      pendingCount: pending.length,
      pending: pending.map((e) => pendingSummary(e.draw)),
      paths: { dataDir: p.dataDir, historyDir: p.historyDir },
    }
  })

  /** 保存名单（写前快照 + 原子写） */
  ipcMain.handle('roster:save', (_e, payload: unknown) => {
    if (typeof payload !== 'object' || payload === null) throw new Error('载荷必须是对象')
    const o = payload as { epoch?: unknown; people?: unknown }
    if (!Number.isInteger(o.epoch) || (o.epoch as number) < 0) throw new Error('epoch 必须是非负整数')
    if (!validatePeople(o.people)) throw new Error('人员数据形状非法')
    snapshotBeforeWrite(p.backupDir, p.rosterFile)
    atomicWriteJson(p.rosterFile, { schema: 1, epoch: o.epoch, people: o.people })
    return { ok: true, count: (o.people as unknown[]).length }
  })

  /** 保存设置 */
  ipcMain.handle('settings:save', (_e, payload: unknown) => {
    if (typeof payload !== 'object' || payload === null) throw new Error('载荷必须是对象')
    const o = payload as Record<string, unknown>
    const allowed = ['mode', 'promax', 'celebrate', 'nameDrift', 'particleIntensity', 'skin', 'soundPack', 'volume', 'muted', 'tickSound', 'revealSound', 'wheelScale', 'drawCount', 'brakeSeconds', 'multiPointer']
    const out: Record<string, unknown> = {}
    for (const k of allowed) if (k in o) out[k] = o[k]
    if ('endfield' in o) out.endfield = endfieldOptions(o.endfield)
    if ('terminal' in o) out.terminal = terminalOptions(o.terminal)
    if (typeof out.volume !== 'undefined' && (typeof out.volume !== 'number' || out.volume < 0 || out.volume > 1)) {
      throw new Error('volume 必须在 0–1')
    }
    for (const key of ['promax', 'celebrate', 'nameDrift', 'multiPointer']) {
      if (key in out && typeof out[key] !== 'boolean') throw new Error(`${key} 必须是 boolean`)
    }
    const drawCount = out.drawCount
    if ('drawCount' in out && (typeof drawCount !== 'number' || !Number.isInteger(drawCount) || drawCount < 1 || drawCount > 3)) {
      throw new Error('每次抽取人数必须是 1–3 之间的整数')
    }
    const brakeSeconds = out.brakeSeconds
    if ('brakeSeconds' in out && (typeof brakeSeconds !== 'number' || !Number.isFinite(brakeSeconds) || brakeSeconds < 1 || brakeSeconds > 8)) {
      throw new Error('首次停转用时必须在 1–8 秒之间')
    }
    const intensity = out.particleIntensity
    if ('particleIntensity' in out && (typeof intensity !== 'number' || !Number.isInteger(intensity) || intensity < 0 || intensity > 200)) {
      throw new Error('粒子强度必须是 0–200 之间的整数')
    }
    const { value: current } = readJsonSafe<Record<string, unknown>>(p.settingsFile)
    snapshotBeforeWrite(p.backupDir, p.settingsFile)
    atomicWriteJson(p.settingsFile, { ...current, ...out, schema: 1 })
    return { ok: true }
  })

  /** 正常揭晓和重启后确认共用同一条名单与历史写入路径。 */
  function confirmRecord(id: string, people: unknown, epoch: unknown): void {
    if (people !== undefined && !validatePeople(people)) throw new Error('人员数据形状非法')
    if (epoch !== undefined && (typeof epoch !== 'number' || !Number.isInteger(epoch) || epoch < 0)) {
      throw new Error('epoch 必须是非负整数')
    }
    finalizeDraw(p.historyDir, id, 'confirmed', { rosterFile: p.rosterFile, backupDir: p.backupDir, people, epoch })
  }

  /**
   * 两阶段提交：抽中先写 pending（动画开始前调），
   * 揭晓后 confirm（改 confirmed 并应用标记落盘）。
   */
  ipcMain.handle('record:save', (_e, payload: unknown) => {
    if (typeof payload !== 'object' || payload === null) throw new Error('载荷必须是对象')
    const o = payload as {
      phase?: unknown; id?: unknown; at?: unknown; mode?: unknown
      epoch?: unknown; chosenId?: unknown; record?: unknown; records?: unknown
      people?: unknown
    }
    if (typeof o.id !== 'string') throw new Error('缺少记录 id')
    if (o.phase === 'pending') {
      if (typeof o.chosenId !== 'string') throw new Error('缺少记录 chosenId')
      writePending(p.historyDir, o.id, {
        id: o.id,
        at: typeof o.at === 'number' ? o.at : Date.now(),
        mode: typeof o.mode === 'string' ? o.mode : 'single',
        epoch: Number.isInteger(o.epoch) ? (o.epoch as number) : 0,
        chosenId: o.chosenId,
        record: o.record ?? {},
        records: o.records as DrawRecord[] | undefined,
      })
      return { ok: true, phase: 'pending' }
    }
    if (o.phase === 'confirm') {
      confirmRecord(o.id, o.people, o.epoch)
      return { ok: true, phase: 'confirmed' }
    }
    throw new Error('phase 必须是 pending 或 confirm')
  })

  /** 历史记录读取（控制台记录面板） */
  ipcMain.handle('records:list', () => {
    return readHistory(p.historyDir).map((e) => e.draw)
  })

  /** 单条记录导出（验证器输入） */
  ipcMain.handle('records:export', (_e, id: unknown) => {
    if (typeof id !== 'string') throw new Error('id 必须是字符串')
    const path = drawRecordPath(p.historyDir, id)
    const { value } = readJsonSafe(path)
    if (!value) throw new Error(`记录不存在: ${id}`)
    return value
  })

  /**
   * 检查更新：拉远程 manifest → 验签 → 比对版本。
   * 只读操作，不下载任何包。
   */
  ipcMain.handle('update:check', async () => {
    const current = readPackageVersion()
    const result = await checkUpdate(current, UPDATE_PUBLIC_KEY)
    return result
  })

  /**
   * 下载更新包 → 验签+校验 sha256 → 放进 updates/inbox/。
   * 换版由启动器在下次启动时完成（应用不碰 app/）。
   */
  ipcMain.handle('update:download', async (_e, payload: unknown) => {
    if (typeof payload !== 'object' || payload === null) {
      throw new Error('载荷必须是对象')
    }
    const o = payload as {
      manifest?: unknown
      rawManifestBase64?: unknown
      signature?: unknown
    }
    if (typeof o.manifest !== 'object' || o.manifest === null) {
      throw new Error('manifest 缺失')
    }
    const mm = o.manifest as { version?: unknown; package?: unknown }
    if (typeof mm.version !== 'string') throw new Error('manifest.version 缺失')
    if (typeof mm.package !== 'object' || mm.package === null) {
      throw new Error('manifest.package 缺失')
    }
    // ★ 必须把原始 manifest 字节与签名一并传入 —— 启动器验签依赖它们
    const result = await downloadUpdate(
      o.manifest as Parameters<typeof downloadUpdate>[0],
      p.inboxDir,
      typeof o.rawManifestBase64 === 'string' ? o.rawManifestBase64 : null,
      typeof o.signature === 'string' ? o.signature : null,
    )
    if (!result.ok) throw new Error(result.error ?? '下载失败')
    return { path: result.path, needsRestart: true }
  })

  /** 打开 updates/inbox 目录（离线更新用：用户手动放包） */
  ipcMain.handle('update:openInbox', async () => {
    mkdirSync(p.inboxDir, { recursive: true })
    const { shell } = await import('electron')
    await shell.openPath(p.inboxDir)
    return { path: p.inboxDir }
  })

  /** pending 处置：主持人确认「上次未确认的抽取是否计入」 */
  ipcMain.handle('pending:resolve', (_e, payload: unknown) => {
    if (typeof payload !== 'object' || payload === null) throw new Error('载荷必须是对象')
    const o = payload as { id?: unknown; accept?: unknown; people?: unknown; epoch?: unknown }
    if (typeof o.id !== 'string') throw new Error('缺少 id')
    if (typeof o.accept !== 'boolean') throw new Error('缺少 accept')
    if (o.accept) confirmRecord(o.id, o.people, o.epoch)
    else finalizeDraw(p.historyDir, o.id, 'voided')
    return { ok: true }
  })

  /** CSV 导入导出的文件读写（内容校验交给渲染层领域逻辑） */
  ipcMain.handle('file:export', (_e, payload: unknown) => {
    if (typeof payload !== 'object' || payload === null) throw new Error('载荷必须是对象')
    const o = payload as { name?: unknown; content?: unknown }
    if (typeof o.name !== 'string' || typeof o.content !== 'string') throw new Error('name/content 必须是字符串')
    if (o.name.includes('..') || o.name.includes('/') || o.name.includes('\\')) {
      throw new Error('文件名不允许路径分隔符')
    }
    const safe = o.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    mkdirSync(join(p.dataDir, 'export'), { recursive: true })
    const target = join(p.dataDir, 'export', safe)
    // CSV / JSON 文本导出用 atomicWriteFile（string 内容）
    atomicWriteFile(target, o.content)
    return { ok: true, path: target }
  })
}
