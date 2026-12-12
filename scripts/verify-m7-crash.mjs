/**
 * M7.2 崩溃恢复演练：模拟断电 20 次，每次都必须能恢复。
 *
 * 判据（DESIGN.md §18）：模拟断电 20 次全部恢复。
 *
 * "断电"的实现：在抽奖进行中的随机时刻对 Electron 进程执行 SIGKILL
 * （Windows 上是强制 TerminateProcess），不给任何清理机会。
 * 这正是"强杀"而非"优雅关闭"，能真正检验原子写与两阶段提交。
 *
 * 每轮检查：
 *   1. 重启后进程能正常起来（不是启动即崩）
 *   2. roster.json 可解析且人数不变（没写坏）
 *   3. 若存在 pending 记录，UI 必须询问而非自动决定
 *   4. 历史记录无损坏 JSON
 *
 * 用法：node scripts/verify-m7-crash.mjs [轮数]
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electronPath from 'electron'

const ROUNDS = Number(process.argv[2] || 20)
const PEOPLE = 48
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function buildRoster(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: `p${String(i).padStart(4, '0')}`,
    name: `Demo-${String(i + 1).padStart(3, '0')}`,
    weight: 1,
    enabled: true,
    drawnInEpoch: null,
    windowDrawn: false,
    totalDrawn: 0,
    lastDrawnAt: null,
  }))
}

function prepareRoot() {
  const root = mkdtempSync(join(tmpdir(), 'lottery-m7-crash-'))
  const data = join(root, 'data')
  mkdirSync(data, { recursive: true })
  mkdirSync(join(data, 'history'), { recursive: true })
  writeFileSync(join(root, 'portable.flag'), '')
  // 必须用 window 模式：single 模式无状态、不落盘，
  // 在那里演练"没有写入就没有损坏"，等于什么都没验证。
  writeFileSync(
    join(data, 'settings.json'),
    JSON.stringify({ schema: 1, skin: 'starorbit', muted: true, mode: 'window' })
  )
  writeFileSync(join(data, 'roster.json'), JSON.stringify({ schema: 1, epoch: 0, people: buildRoster(PEOPLE) }))
  return root
}

function launch(root) {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  env.LOTTERY_ROOT = root
  const child = spawn(electronPath, ['dist/main/main.cjs', '--remote-debugging-port=9222'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env,
  })
  child.stdout.on('data', () => {})
  child.stderr.on('data', () => {})
  return child
}

async function cdp() {
  for (let i = 0; i < 120; i++) {
    try {
      const list = await (await fetch('http://127.0.0.1:9222/json')).json()
      const page = list.find((x) => x.type === 'page')
      if (page) return page
    } catch { /* 端口未起 */ }
    await sleep(250)
  }
  throw new Error('CDP 未就绪')
}

async function connect() {
  const page = await cdp()
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r, j) => {
    ws.addEventListener('open', r)
    ws.addEventListener('error', j)
  })
  let id = 0
  const pend = new Map()
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pend.has(m.id)) {
      const { res, rej } = pend.get(m.id)
      pend.delete(m.id)
      m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)
    }
  })
  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const i = ++id
      pend.set(i, { res, rej })
      ws.send(JSON.stringify({ id: i, method, params }))
    })
  await send('Runtime.enable')
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description)
    return r.result.value
  }
  return { ws, ev }
}

/** 等 UI 真正就绪（用户要求：测试前必须等启动完成）。 */
async function waitReady(ev) {
  for (let i = 0; i < 100; i++) {
    const ok = await ev(`!!(window.StarDraw && document.querySelector('.app.is-ready') && document.querySelectorAll('.name-text').length >= 22)`)
    if (ok) return true
    await sleep(200)
  }
  return false
}

function killHard(child) {
  try {
    child.kill('SIGKILL')
  } catch { /* 已退出 */ }
}

/** 检查数据目录完整性。 */
function auditData(root) {
  const data = join(root, 'data')
  const problems = []

  // roster 必须可解析，人数不变
  const rosterPath = join(data, 'roster.json')
  let roster = null
  try {
    roster = JSON.parse(readFileSync(rosterPath, 'utf8'))
    if (!Array.isArray(roster.people) || roster.people.length !== PEOPLE) {
      problems.push(`roster 人数异常: ${roster?.people?.length}`)
    }
  } catch (e) {
    problems.push(`roster 损坏: ${e.message}`)
  }

  // 历史目录里不能有半截 JSON
  const histDir = join(data, 'history')
  let pending = 0
  let confirmed = 0
  if (existsSync(histDir)) {
    for (const f of readdirSync(histDir).filter((x) => x.endsWith('.json'))) {
      try {
        const rec = JSON.parse(readFileSync(join(histDir, f), 'utf8'))
        if (rec.status === 'pending') pending++
        else if (rec.status === 'confirmed') confirmed++
        else problems.push(`记录状态非法 ${f}: ${rec.status}`)
      } catch (e) {
        problems.push(`记录损坏 ${f}: ${e.message}`)
      }
    }
  }

  return { problems, pending, confirmed, roster }
}

async function main() {
  const root = prepareRoot()
  console.log(`隔离 ROOT ${root}`)
  console.log(`演练 ${ROUNDS} 轮：抽奖进行中强杀 → 重启 → 校验\n`)

  let pass = 0
  const failures = []

  for (let round = 1; round <= ROUNDS; round++) {
    // ── 启动 ──
    let child = launch(root)
    let { ws, ev } = await connect()
    const ready = await waitReady(ev)
    if (!ready) {
      failures.push(`第 ${round} 轮：启动未就绪`)
      killHard(child)
      ws.close()
      continue
    }

    // ── 确认模式真的是 window（否则 pending 根本不会落盘） ──
    const mode = await ev(`window.StarDraw.getState().mode`)
    if (mode !== 'window') {
      failures.push(`第 ${round} 轮：模式是 ${mode}，不会落盘，演练无效`)
      killHard(child)
      ws.close()
      continue
    }

    // ── 开始抽奖 ──
    await ev(`document.getElementById('startBtn').click()`)
    let spinning = false
    for (let i = 0; i < 40; i++) {
      if (await ev(`window.StarDraw.getState().spinning`)) { spinning = true; break }
      await sleep(100)
    }
    if (!spinning) {
      failures.push(`第 ${round} 轮：未能进入旋转态`)
      killHard(child)
      ws.close()
      continue
    }

    /*
     * ★ 关键：pending 是在 stopDraw() 里写的，不是 launchDraw()。
     *   所以必须先点"停止"触发减速，再在减速途中强杀 ——
     *   那才是「pending 已写、confirm 未写」的真正危险窗口。
     */
    await sleep(400 + Math.floor(Math.random() * 400))
    await ev(`document.getElementById('startBtn').click()`)
    await sleep(80)

    // 减速全过程约 3s，在其中随机时刻断电
    const jitter = 150 + Math.floor(Math.random() * 1800)
    await sleep(jitter)
    const before = await ev(`({sp:StarDraw.getState().spinning, w:StarDraw.getState().winner})`)
    killHard(child)
    ws.close()

    // 强杀后立刻看磁盘：pending 记录必须已经存在
    const midAudit = auditData(root)
    const sawPending = midAudit.pending > 0 || midAudit.confirmed > 0

    // 等端口释放，避免下一轮连到旧实例
    await sleep(700)

    // ── 数据审计（模拟断电后的磁盘状态） ──
    const audit = auditData(root)
    if (audit.problems.length) {
      failures.push(`第 ${round} 轮数据损坏：${audit.problems.join('; ')}`)
      continue
    }
    if (!sawPending) {
      failures.push(`第 ${round} 轮：强杀时磁盘无任何记录，未覆盖写入路径`)
      continue
    }

    // ── 重启，验证能恢复 ──
    child = launch(root)
    const conn = await connect()
    ws = conn.ws
    ev = conn.ev
    const recovered = await waitReady(ev)
    if (!recovered) {
      failures.push(`第 ${round} 轮：重启后未就绪`)
      killHard(child)
      ws.close()
      continue
    }

    // pending 必须由 UI 询问，不能静默吞掉
    const state = await ev(`window.lottery.loadState().then(function(s){return {
      pending: s.pendingCount,
      modalOpen: document.getElementById('modalMask').style.display !== 'none',
      modalTitle: document.getElementById('modalTitle').textContent,
      roster: s.roster.people.length
    }})`)

    const pendingOk = state.pending === 0 || state.modalOpen
    if (!pendingOk) {
      failures.push(`第 ${round} 轮：${state.pending} 条 pending 未询问`)
    }

    /*
     * 处理掉悬挂 pending 再进入下一轮。
     * 否则模态框会一直开着，下一轮点开始按钮会被 modalOpen 拦掉
     * （表现为"未能进入旋转态"——这是测试脚本的时序问题，不是产品缺陷）。
     * 顺便验证 resolvePending 真的能把 pending 转成 confirmed。
     */
    let resolved = 'none'
    if (state.modalOpen && state.pending > 0) {
      await ev(`document.getElementById('modalConfirm').click()`)
      await sleep(900)
      const after = auditData(root)
      resolved = after.pending === 0 && after.confirmed > 0 ? 'confirmed' : `stuck(p${after.pending}/c${after.confirmed})`
      if (resolved !== 'confirmed') {
        failures.push(`第 ${round} 轮：resolvePending 未生效 → ${resolved}`)
      }
    }

    console.log(
      `第 ${String(round).padStart(2)} 轮 强杀@${String(jitter).padStart(4)}ms ` +
      `(${before.sp ? '旋转中' : '已结束'}) → 重启 OK ` +
      `pending=${state.pending} 弹窗=${state.modalOpen} 名单=${state.roster} ` +
      `强杀瞬间 c${midAudit.confirmed}/p${midAudit.pending} → ` +
      `重启后 c${audit.confirmed}/p${audit.pending} 计入=${resolved} ` +
      `→ ${pendingOk && sawPending && resolved !== 'none' ? 'PASS' : 'FAIL'}`
    )
    if (pendingOk && sawPending && resolved !== 'none') pass++

    killHard(child)
    ws.close()
    await sleep(700)
  }

  console.log(`\n恢复成功 ${pass}/${ROUNDS} 轮`)
  if (failures.length) {
    console.log('\n失败明细：')
    for (const f of failures) console.log(`  · ${f}`)
  }
  const ok = pass === ROUNDS
  console.log(ok ? '\n→ PASS（20 次断电全部恢复）' : '\n→ FAIL')
  process.exit(ok ? 0 : 1)
}

main().catch((e) => {
  console.error('FAIL', e.message)
  process.exit(1)
})
