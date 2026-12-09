import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ENV_PORTABLE,
  ENV_ROOT,
  PORTABLE_FLAG,
  buildPaths,
  resolveRoot,
} from '../src/app/paths.ts'

function withTempDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'lottery-paths-'))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('resolveRoot：环境变量 LOTTERY_ROOT 优先', () => {
  const info = resolveRoot({
    exeDir: 'C:\\app',
    env: { [ENV_ROOT]: 'D:\\custom' },
  })
  assert.equal(info.mode, 'installed')
  assert.match(info.root, /custom$/)
  assert.match(info.reason, /LOTTERY_ROOT/)
})

test('resolveRoot：LOTTERY_PORTABLE=1 判定绿色版', () => {
  const info = resolveRoot({
    exeDir: 'C:\\app',
    env: { [ENV_PORTABLE]: '1' },
  })
  assert.equal(info.mode, 'portable')
  assert.match(info.root, /app$/)
})

test('resolveRoot：portable.flag 存在 → 绿色版（最可靠）', () => {
  withTempDir((dir) => {
    writeFileSync(join(dir, PORTABLE_FLAG), '')
    const info = resolveRoot({ exeDir: dir, env: {} })
    assert.equal(info.mode, 'portable')
    assert.match(info.reason, /portable\.flag/)
  })
})

test('resolveRoot：flag 不存在但目录可写 → 兜底绿色版', () => {
  withTempDir((dir) => {
    const info = resolveRoot({ exeDir: dir, env: {}, isWritable: () => true })
    assert.equal(info.mode, 'portable')
    assert.match(info.reason, /可写/)
  })
})

test('resolveRoot：目录不可写 → 安装版', () => {
  const info = resolveRoot({
    exeDir: 'C:\\Program Files\\Lottery',
    env: {},
    isWritable: () => false,
    installedRoot: 'C:\\Users\\x\\AppData\\Local\\Lottery',
  })
  assert.equal(info.mode, 'installed')
  assert.match(info.root, /AppData/)
})

test('resolveRoot：portable.flag 优先于可写性判断', () => {
  withTempDir((dir) => {
    writeFileSync(join(dir, PORTABLE_FLAG), '')
    // 即使注入「不可写」，flag 存在仍是绿色版
    const info = resolveRoot({ exeDir: dir, env: {}, isWritable: () => false })
    assert.equal(info.mode, 'portable')
  })
})

test('buildPaths：所有路径都在 root 之下', () => {
  const paths = buildPaths('D:\\Lottery')
  assert.match(paths.dataDir, /Lottery[\\/]data$/)
  assert.match(paths.appDir, /Lottery[\\/]app$/)
  assert.match(paths.stateFile, /state\.json$/)
  assert.match(paths.rosterFile, /data[\\/]roster\.json$/)
  assert.match(paths.historyDir, /data[\\/]history$/)
})

test('buildPaths：数据目录可重定向', () => {
  const paths = buildPaths('D:\\Lottery', 'E:\\LotteryData')
  assert.match(paths.dataDir, /LotteryData$/)
  assert.match(paths.rosterFile, /LotteryData[\\/]roster\.json$/)
  // 程序目录不变
  assert.match(paths.appDir, /Lottery[\\/]app$/)
})

test('buildPaths：备份与锁在数据目录内', () => {
  const paths = buildPaths('D:\\Lottery')
  assert.match(paths.backupDir, /data[\\/]\.backup$/)
  assert.match(paths.lockFile, /data[\\/]\.lock$/)
})
