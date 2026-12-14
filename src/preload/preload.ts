/**
 * Preload —— contextBridge 白名单。
 *
 * 安全原则：
 *   · 只暴露具名方法，绝不暴露 ipcRenderer 本体
 *   · 每个通道在渲染侧有明确的类型签名
 *   · 不暴露任何文件系统能力（由主进程代为执行）
 */

import { contextBridge, ipcRenderer } from 'electron'
import type { DrawRecord, Mode } from '../domain/types.ts'

export interface AppInfo {
  version: string
  electron: string
  chrome: string
  node: string
  root: string
  dataDir: string
  isPackaged: boolean
  platform: string
}

export interface DisplayInfo {
  id: number
  bounds: { x: number; y: number; width: number; height: number }
  workArea: { x: number; y: number; width: number; height: number }
  scaleFactor: number
  primary: boolean
}

const api = {
  /** 运行时信息 */
  getInfo: (): Promise<AppInfo> => ipcRenderer.invoke('app:info'),

  /** 显示器列表 */
  getDisplays: (): Promise<DisplayInfo[]> => ipcRenderer.invoke('app:displays'),

  /** 全屏切换 */
  setFullscreen: (value: boolean): Promise<boolean> =>
    ipcRenderer.invoke('window:setFullscreen', value),

  /** 打开控制台 */
  openConsole: (): Promise<boolean> => ipcRenderer.invoke('window:openConsole'),

  // ── M4：数据持久化 ──

  /** 启动时读状态：名单/设置/悬挂 pending */
  loadState: (): Promise<{
    roster: { schema: number; epoch: number; people: unknown[] }
    settings: Record<string, unknown> | null
    pendingCount: number
    pending: Array<{ id: string; chosenId: string; chosenIds: string[]; at: number; mode: Mode; epoch: number }>
    paths: { dataDir: string; historyDir: string }
  }> => ipcRenderer.invoke('state:load'),

  /** 保存名单（原子写 + 写前快照） */
  saveRoster: (epoch: number, people: unknown[]): Promise<{ ok: boolean; count: number }> =>
    ipcRenderer.invoke('roster:save', { epoch, people }),

  /** 保存设置 */
  saveSettings: (patch: Record<string, unknown>): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('settings:save', patch),

  /** 两阶段提交：抽中先 pending，揭晓后 confirm */
  saveRecord: (payload: {
    id: string
    at?: number
    mode?: string
    epoch?: number
    record?: unknown
    records?: DrawRecord[]
    people?: unknown[]
  } & ({ phase: 'pending'; chosenId: string } | { phase: 'confirm'; chosenId?: string })):
    Promise<{ ok: boolean; phase: string }> => ipcRenderer.invoke('record:save', payload),

  /** 历史记录 */
  listRecords: (): Promise<unknown[]> => ipcRenderer.invoke('records:list'),

  /** 单条记录导出（验证器输入） */
  exportRecord: (id: string): Promise<unknown> => ipcRenderer.invoke('records:export', id),

  /** pending 处置（上次未确认的抽取计入/作废） */
  resolvePending: (payload: { id: string; accept: boolean; people?: unknown[]; epoch?: number }): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('pending:resolve', payload),

  /** 文本导出（CSV / 记录 JSON）到 data/export/ */
  exportFile: (name: string, content: string): Promise<{ ok: boolean; path: string }> =>
    ipcRenderer.invoke('file:export', { name, content }),

  // ── 更新（只检查与下载，换版由启动器做）──
  /** 检查更新：拉清单 + 验签 + 比对版本 */
  checkUpdate: (): Promise<{
    available: boolean
    current: string
    latest: string
    manifest: unknown | null
    error: string | null
  }> => ipcRenderer.invoke('update:check'),

  /**
   * 下载更新包到 updates/inbox/（下次启动由启动器安装）。
   *
   * 必须一并传入 checkUpdate 返回的 rawManifestBase64 与 signature ——
   * 启动器用它们验签，缺一则拒绝安装（实测踩到）。
   */
  downloadUpdate: (payload: {
    manifest: unknown
    rawManifestBase64: string | null
    signature: string | null
  }): Promise<{ path: string; needsRestart: boolean }> =>
    ipcRenderer.invoke('update:download', payload),

  /** 打开 updates/inbox 目录（离线更新：手动放包） */
  openUpdateInbox: (): Promise<{ path: string }> => ipcRenderer.invoke('update:openInbox'),
}

contextBridge.exposeInMainWorld('lottery', api)

export type LotteryApi = typeof api
