/**
 * 划线标记正确性验证。
 *
 * 断言：每个槽位的「划线状态」必须等于「该槽当前显示的人是否已被抽中」。
 *
 * 关键：必须用 27 人（> 22 槽）跑，让视窗环真的换名 ——
 * 人数 ≤ 22 时不换名，这个 bug 根本不会暴露。
 *
 * 用法：node scripts/verify-called-marks.mjs [人数]
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electronPath from 'electron'

const COUNT = Number(process.argv[2] || 27)
const ROUNDS = Number(process.argv[3] || 6)
// 第三参数可指定模式：window（默认）或 permanent
const MODE = process.argv[4] || 'window'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function buildRoster(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: `p${String(i).padStart(4, '0')}`,
    name: `示例${String(i + 1).padStart(2, '0')}`,
    weight: 1,
    enabled: true,
    drawnInEpoch: null,
    windowDrawn: false,
    totalDrawn: 0,
    lastDrawnAt: null,
  }))
}

function prepareRoot(count) {
  const root = mkdtempSync(join(tmpdir(), 'lottery-m7-marks-'))
  const data = join(root, 'data')
  mkdirSync(data, { recursive: true })
  writeFileSync(join(root, 'portable.flag'), '')
  // window / permanent 才会产生「已抽」状态
  writeFileSync(join(data, 'settings.json'), JSON.stringify({ schema: 1, skin: 'starorbit', muted: true, mode: MODE, promax: false }))
  writeFileSync(join(data, 'roster.json'), JSON.stringify({ schema: 1, epoch: 0, people: buildRoster(count) }))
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

async function connect() {
  let page
  for (let i = 0; i < 120; i++) {
    try {
      const list = await (await fetch('http://127.0.0.1:9222/json')).json()
      page = list.find((x) => x.type === 'page')
      if (page) break
    } catch { /* 未就绪 */ }
    await sleep(250)
  }
  if (!page) throw new Error('CDP 未就绪')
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

async function waitReady(ev) {
  for (let i = 0; i < 100; i++) {
    if (await ev(`!!(window.StarDraw && document.querySelector('.app.is-ready') && document.querySelectorAll('.name-text').length >= 22)`)) return true
    await sleep(200)
  }
  return false
}

/**
 * 逐槽核对：划线状态 vs 该槽名字是否真的被抽中。
 *
 * 判定依据取自领域层（windowDrawn），不依赖被测代码自身的标记函数，
 * 避免"用同一个错误函数验证自己"。
 */
const AUDIT = `(function(){
  var labels = document.querySelectorAll('.name');
  var out = [];
  var bad = [];
  for (var i = 0; i < labels.length; i++) {
    var label = labels[i];
    var text = label.querySelector('.name-text').textContent;
    var struck = label.classList.contains('is-called');
    // 独立查领域层：这个名字对应的人是否已抽
    var person = window.__people.filter(function(p){ return p.name === text; })[0];
  var drawn = person ? (window.__markMode === 'permanent'
    ? person.drawnInEpoch === window.__epoch
    : person.windowDrawn === true) : null;
    out.push({ slot: i, name: text, struck: struck, drawn: drawn });
    if (drawn !== null && struck !== drawn) bad.push({ slot: i, name: text, struck: struck, drawn: drawn });
  }
  return { total: labels.length, bad: bad, sample: out.slice(0, 5) };
})()`

async function main() {
  const root = prepareRoot(COUNT)
  console.log(`隔离 ROOT ${root}`)
  console.log(`名单 ${COUNT} 人（> 22 槽，会触发视窗环换名），模式 ${MODE}，抽 ${ROUNDS} 次后逐槽核对\n`)

  const child = launch(root)
  const { ws, ev } = await connect()
  if (!(await waitReady(ev))) throw new Error('应用未就绪')

  const mode = await ev(`window.StarDraw.getState().mode`)
  if (mode !== MODE) throw new Error(`模式是 ${mode}，期望 ${MODE}`)
  await ev(`window.__markMode = ${JSON.stringify(MODE)}; window.__epoch = StarDraw.getState().epoch`)

  // 把领域层名单暴露出来做独立比对
  await ev(`window.__people = null; window.lottery.loadState().then(function(s){ window.__people = s.roster.people; })`)
  await sleep(500)

  let allOk = true
  for (let round = 1; round <= ROUNDS; round++) {
    await ev(`document.getElementById('startBtn').click()`)
    await sleep(900)
    await ev(`document.getElementById('startBtn').click()`)
    // 等抽奖真正结束
    for (let i = 0; i < 60; i++) {
      const s = await ev(`({sp:StarDraw.getState().spinning, w:!!StarDraw.getState().winner})`)
      if (!s.sp && s.w) break
      await sleep(300)
    }
    await sleep(700) // 让换名与标记刷新稳定

    // 重新拉名单（windowDrawn 已更新）
    await ev(`window.lottery.loadState().then(function(s){ window.__people = s.roster.people; })`)
    await sleep(300)

    const audit = await ev(AUDIT)
    const winner = await ev(`StarDraw.getState().winner`)
    const ok = audit.bad.length === 0
    if (!ok) allOk = false
    console.log(
      `第 ${round} 轮 抽中「${winner.name}」 槽位 ${audit.total} 个，` +
      `划线错位 ${audit.bad.length} 个 → ${ok ? 'PASS' : 'FAIL'}`
    )
    if (!ok) {
      for (const b of audit.bad.slice(0, 5)) {
        console.log(`   槽 ${b.slot} 「${b.name}」划线=${b.struck} 实际已抽=${b.drawn}`)
      }
    }
  }

  console.log(`\n→ ${allOk ? 'PASS（划线状态与已抽状态完全一致）' : 'FAIL'}`)
  ws.close()
  child.kill('SIGKILL')
  process.exit(allOk ? 0 : 1)
}

main().catch((e) => {
  console.error('FAIL', e.message)
  process.exit(1)
})
