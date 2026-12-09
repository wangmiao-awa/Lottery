/**
 * 持久化 —— 原子写 + 两阶段提交 + 崩溃恢复。
 *
 * 三条硬约束（DESIGN.md §16）：
 *   ① 原子写：临时文件 → fsync → rename。断电不会留下半个文件。
 *   ② 两阶段提交：抽中先落 pending，确认后转 confirmed。
 *      断电后不会出现「这算不算已中」的糊涂账。
 *   ③ 滚动备份：每次写前快照，保留最近 N 份。
 *
 * 全部同步 IO —— 数据量小（60 人级别），同步更可预测，
 * 也避免异步写入在进程被杀时丢数据。
 */

import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'

/** 默认保留的备份份数 */
export const DEFAULT_BACKUP_KEEP = 20

/**
 * 原子写文件。
 *
 * 流程：写临时文件 → fsync → rename 覆盖。
 * rename 在同一文件系统内是原子的，所以目标文件要么是旧内容，要么是新内容，
 * 绝不会是「写了一半」的状态。
 */
export function atomicWriteFile(filePath: string, content: string): void {
  const dir = dirname(filePath)
  mkdirSync(dir, { recursive: true })

  const tmpPath = join(dir, `.${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.tmp`)

  let fd: number | null = null
  try {
    fd = openSync(tmpPath, 'w')
    writeSync(fd, content, null, 'utf8')
    // fsync 确保内容真正落盘，而不是停在 OS 缓存里
    fsyncSync(fd)
    closeSync(fd)
    fd = null

    renameSync(tmpPath, filePath)
  } catch (err) {
    if (fd !== null) {
      try {
        closeSync(fd)
      } catch {
        /* 忽略关闭失败 */
      }
    }
    // 清理临时文件，避免堆积
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath)
    } catch {
      /* 忽略清理失败 */
    }
    throw err
  }
}

/** 原子写 JSON（带缩进，便于人工排查） */
export function atomicWriteJson(filePath: string, value: unknown): void {
  atomicWriteFile(filePath, JSON.stringify(value, null, 2))
}

/**
 * 读 JSON。文件不存在返回 null；解析失败返回 null 并保留错误信息。
 *
 * 不抛异常 —— 现场程序遇到损坏文件应降级而不是崩溃。
 */
export function readJsonSafe<T>(filePath: string): { value: T | null; error: string | null } {
  if (!existsSync(filePath)) return { value: null, error: null }
  try {
    const raw = readFileSync(filePath, 'utf8')
    return { value: JSON.parse(raw) as T, error: null }
  } catch (err) {
    return { value: null, error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * 写前快照到备份目录。
 *
 * @param backupDir 备份根目录
 * @param filePath  要备份的文件
 * @param keep      保留份数
 */
export function snapshotBeforeWrite(
  backupDir: string,
  filePath: string,
  keep = DEFAULT_BACKUP_KEEP,
): void {
  if (!existsSync(filePath)) return

  mkdirSync(backupDir, { recursive: true })
  const base = filePath.split(/[\\/]/).pop() ?? 'file'
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const target = join(backupDir, `${base}.${stamp}`)

  try {
    copyFileSync(filePath, target)
  } catch {
    return // 备份失败不应阻塞主流程
  }

  pruneBackups(backupDir, base, keep)
}

/** 清理超出保留份数的旧备份（按文件名时间戳排序） */
export function pruneBackups(backupDir: string, base: string, keep: number): void {
  if (!existsSync(backupDir)) return
  let entries: string[]
  try {
    entries = readdirSync(backupDir).filter((f) => f.startsWith(`${base}.`))
  } catch {
    return
  }
  if (entries.length <= keep) return

  entries.sort() // 时间戳格式可字典序排序
  const toRemove = entries.slice(0, entries.length - keep)
  for (const f of toRemove) {
    try {
      unlinkSync(join(backupDir, f))
    } catch {
      /* 忽略 */
    }
  }
}

// ─────────────────────────────────────────────────────────────
// 两阶段提交
// ─────────────────────────────────────────────────────────────

/** 抽取记录的持久化状态 */
export type PersistStatus = 'pending' | 'confirmed' | 'voided'

/** 落盘的一条抽取记录（含恢复所需的全部信息） */
export interface PersistedDraw {
  readonly id: string
  readonly at: number
  readonly mode: string
  readonly epoch: number
  readonly chosenId: string
  status: PersistStatus
  /** 记录本体（DrawRecord），确认后仍保留以便审计 */
  readonly record: unknown
}

/** history 目录中的一个条目 */
export interface HistoryEntry {
  readonly file: string
  readonly draw: PersistedDraw
}

/**
 * 单条记录的路径（按 id 命名，保证幂等）。
 *
 * 安全处理：
 *   · 只保留 [a-zA-Z0-9_-]，点号单独处理
 *   · 拒绝 `.` 与 `..` 作为整体
 *   · 结果再经 resolve 校验确实位于 historyDir 之内
 */
export function drawRecordPath(historyDir: string, id: string): string {
  let safe = id.replace(/[^a-zA-Z0-9_-]/g, '_')
  // 防止空名或纯下划线之外的危险组合
  if (safe === '' || safe === '.' || safe === '..') safe = '_invalid_'
  // 折叠连续下划线，避免 '..' 被转成 '__' 后仍有歧义（已无点号，此处为可读性）
  safe = safe.replace(/_{2,}/g, '_')

  const full = join(historyDir, `${safe}.json`)
  // 双保险：解析后必须仍在 historyDir 内
  const base = resolve(historyDir)
  const target = resolve(full)
  if (target !== base && !target.startsWith(base + sep)) {
    throw new Error(`非法的记录 id: ${id}`)
  }
  return full
}

/**
 * 阶段一：写入 pending 记录。
 *
 * 必须在动画开始**之前**调用。这样即使动画途中断电，
 * 重启后也知道「有一次抽取未确认」。
 */
export function writePending(
  historyDir: string,
  id: string,
  payload: Omit<PersistedDraw, 'status'>,
): void {
  const entry: PersistedDraw = { ...payload, status: 'pending' }
  atomicWriteJson(drawRecordPath(historyDir, id), entry)
}

/**
 * 阶段二：把记录标记为 confirmed 或 voided。
 *
 * 保持 record 本体不变，只改 status。
 */
export function finalizeDraw(
  historyDir: string,
  id: string,
  status: 'confirmed' | 'voided',
): void {
  const path = drawRecordPath(historyDir, id)
  const { value } = readJsonSafe<PersistedDraw>(path)
  if (!value) throw new Error(`记录不存在，无法确认: ${id}`)
  value.status = status
  atomicWriteJson(path, value)
}

/** 读取全部历史记录 */
export function readHistory(historyDir: string): HistoryEntry[] {
  if (!existsSync(historyDir)) return []
  let files: string[]
  try {
    files = readdirSync(historyDir).filter((f) => f.endsWith('.json'))
  } catch {
    return []
  }
  const out: HistoryEntry[] = []
  for (const file of files.sort()) {
    const { value } = readJsonSafe<PersistedDraw>(join(historyDir, file))
    if (value) out.push({ file, draw: value })
  }
  return out
}

/**
 * 崩溃恢复：找出所有悬挂的 pending 记录。
 *
 * 启动时调用。若返回非空，UI 必须询问主持人
 * 「上次抽取未确认，是否计入？」——绝不自动决定。
 */
export function findPendingDraws(historyDir: string): HistoryEntry[] {
  return readHistory(historyDir).filter((e) => e.draw.status === 'pending')
}

/**
 * 清理孤儿临时文件（进程被强杀时可能残留）。
 *
 * 只删除超过指定年龄的 .tmp，避免误删正在写的文件。
 */
export function cleanupTempFiles(dir: string, olderThanMs = 60_000): number {
  if (!existsSync(dir)) return 0
  let removed = 0
  const now = Date.now()
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return 0
  }
  for (const f of entries) {
    if (!f.endsWith('.tmp')) continue
    const full = join(dir, f)
    try {
      if (now - statSync(full).mtimeMs > olderThanMs) {
        rmSync(full, { force: true })
        removed++
      }
    } catch {
      /* 忽略 */
    }
  }
  return removed
}

// ─────────────────────────────────────────────────────────────
// state.json（启动器与主程序共享）
// ─────────────────────────────────────────────────────────────

export interface LauncherState {
  active: string
  previous: string | null
  bootAttempts: number
  launcherVersion: string
  /** 数据目录重定向（DESIGN.md §16.5） */
  dataRoot?: string
}

export function readLauncherState(stateFile: string): LauncherState | null {
  return readJsonSafe<LauncherState>(stateFile).value
}

export function writeLauncherState(stateFile: string, state: LauncherState): void {
  atomicWriteJson(stateFile, state)
}
