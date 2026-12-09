/**
 * Preload —— contextBridge 白名单。
 *
 * 安全原则：
 *   · 只暴露具名方法，绝不暴露 ipcRenderer 本体
 *   · 每个通道在渲染侧有明确的类型签名
 *   · 不暴露任何文件系统能力（由主进程代为执行）
 */

import { contextBridge, ipcRenderer } from 'electron'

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
}

contextBridge.exposeInMainWorld('lottery', api)

export type LotteryApi = typeof api
