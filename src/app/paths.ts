/**
 * ROOT 解析 —— 绿色版与安装版的唯一分叉点。
 *
 * 设计约束（DESIGN.md §14.3）：
 *   · 必须用 exe 所在目录反推，不能用 process.cwd()
 *     从快捷方式、从「以管理员身份运行」、从别的目录启动时 cwd 都不一样
 *   · 判定顺序：环境变量 > portable.flag > exe 目录可写 > userData
 *   · 所有路径都从 ROOT 派生，代码里不出现硬编码绝对路径
 *
 * 这个模块**不依赖 Electron**，因此可在纯 Node 下单测。
 */

import { accessSync, constants, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

export type DeployMode = 'portable' | 'installed'

export interface RootInfo {
  readonly root: string
  readonly mode: DeployMode
  /** 判定依据，用于日志与排错 */
  readonly reason: string
}

/** 绿色版标记文件名。打包时塞一个空文件即可。 */
export const PORTABLE_FLAG = 'portable.flag'

/** 环境变量覆盖（测试与调试用） */
export const ENV_ROOT = 'LOTTERY_ROOT'
export const ENV_PORTABLE = 'LOTTERY_PORTABLE'

export interface ResolveRootOptions {
  /** exe 所在目录。生产环境传 dirname(process.execPath) */
  readonly exeDir: string
  /** 环境变量快照，默认 process.env */
  readonly env?: NodeJS.ProcessEnv
  /** 安装版的回退目录，默认 %LOCALAPPDATA%\Lottery */
  readonly installedRoot?: string
  /** 探测目录可写性的注入点（测试用） */
  readonly isWritable?: (dir: string) => boolean
  readonly exists?: (p: string) => boolean
}

/** 判断目录是否可写（真实实现） */
export function defaultIsWritable(dir: string): boolean {
  try {
    accessSync(dir, constants.W_OK)
    return true
  } catch {
    return false
  }
}

/**
 * 解析 ROOT。
 *
 * 判定顺序（短路）：
 *   ① LOTTERY_ROOT 环境变量        —— 显式覆盖，最高优先级
 *   ② LOTTERY_PORTABLE=1          —— 显式声明绿色版
 *   ③ <exeDir>/portable.flag 存在  —— 最可靠的自动判定
 *   ④ <exeDir> 可写                —— 兜底推断为绿色版
 *   ⑤ 安装版目录
 */
export function resolveRoot(options: ResolveRootOptions): RootInfo {
  const {
    exeDir,
    env = process.env,
    installedRoot = defaultInstalledRoot(),
    isWritable = defaultIsWritable,
    exists = existsSync,
  } = options

  const absExeDir = resolve(exeDir)

  // ① 环境变量显式覆盖
  const envRoot = env[ENV_ROOT]
  if (envRoot && envRoot.trim() !== '') {
    return {
      root: resolve(envRoot),
      mode: exists(join(resolve(envRoot), PORTABLE_FLAG)) ? 'portable' : 'installed',
      reason: `环境变量 ${ENV_ROOT}`,
    }
  }

  // ② 显式声明绿色版
  if (env[ENV_PORTABLE] === '1' || env[ENV_PORTABLE] === 'true') {
    return { root: absExeDir, mode: 'portable', reason: `环境变量 ${ENV_PORTABLE}` }
  }

  // ③ portable.flag 存在 —— 最可靠
  if (exists(join(absExeDir, PORTABLE_FLAG))) {
    return { root: absExeDir, mode: 'portable', reason: `${PORTABLE_FLAG} 存在` }
  }

  // ④ exe 目录可写 —— 兜底推断
  if (isWritable(absExeDir)) {
    return { root: absExeDir, mode: 'portable', reason: 'exe 目录可写' }
  }

  // ⑤ 安装版
  return { root: installedRoot, mode: 'installed', reason: 'exe 目录不可写' }
}

/** 安装版默认根目录 */
export function defaultInstalledRoot(): string {
  const localAppData =
    process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local')
  return join(localAppData, 'Lottery')
}

/** 由 ROOT 派生的全部路径 */
export interface Paths {
  readonly root: string
  readonly dataDir: string
  readonly appDir: string
  readonly updatesDir: string
  readonly inboxDir: string
  readonly stagedDir: string
  readonly stateFile: string
  readonly readyFile: string
  readonly lockFile: string
  readonly rosterFile: string
  readonly settingsFile: string
  readonly historyDir: string
  readonly backupDir: string
  readonly auditFile: string
}

/**
 * 由 ROOT 构建路径表。
 *
 * @param dataRootOverride 控制台可重定向数据目录（DESIGN.md §16.5）
 */
export function buildPaths(root: string, dataRootOverride?: string): Paths {
  const dataDir = dataRootOverride ? resolve(dataRootOverride) : join(root, 'data')
  return {
    root,
    dataDir,
    appDir: join(root, 'app'),
    updatesDir: join(root, 'updates'),
    inboxDir: join(root, 'updates', 'inbox'),
    stagedDir: join(root, 'updates', 'staged'),
    stateFile: join(root, 'state.json'),
    readyFile: join(root, 'updates', 'ready.json'),
    lockFile: join(dataDir, '.lock'),
    rosterFile: join(dataDir, 'roster.json'),
    settingsFile: join(dataDir, 'settings.json'),
    historyDir: join(dataDir, 'history'),
    backupDir: join(dataDir, '.backup'),
    auditFile: join(dataDir, 'audit.log'),
  }
}
