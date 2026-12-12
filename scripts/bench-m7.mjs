/**
 * M7.3 压测：500 人名单下的实际帧率。
 *
 * 判据（DESIGN.md §18）：500 人时帧率 ≥ 55 fps。
 *
 * 测法：在渲染进程里用 requestAnimationFrame 自采样，
 * 统计待机 / 旋转 / 减速三个阶段的真实帧间隔。
 * 只统计 rAF 回调，不受 CDP 截图干扰。
 *
 * 用法：node scripts/bench-m7.mjs [人数]
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electronPath from 'electron'

const COUNT = Number(process.argv[2] || 500)
const FPS_FLOOR = 55
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 虚构名单，绝不使用真实人名。 */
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

function launch() {
  // 隔离 ROOT：压测绝不碰用户真实名单（data/roster.json）。
  const root = mkdtempSync(join(tmpdir(), 'lottery-m7-bench-'))
  const data = join(root, 'data')
  mkdirSync(data, { recursive: true })
  writeFileSync(join(root, 'portable.flag'), '')
  writeFileSync(join(data, 'settings.json'), JSON.stringify({ schema: 1, skin: 'terminal', muted: true }))
  writeFileSync(
    join(data, 'roster.json'),
    JSON.stringify({ schema: 1, epoch: 0, people: buildRoster(COUNT) })
  )
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  env.LOTTERY_ROOT = root
  console.log(`[bench] 隔离 ROOT ${root}`)
  return spawn(electronPath, ['dist/main/main.cjs', '--remote-debugging-port=9222'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env,
  })
}

async function cdpTarget() {
  for (let i = 0; i < 100; i++) {
    try {
      const list = await (await fetch('http://127.0.0.1:9222/json')).json()
      const page = list.find((x) => x.type === 'page')
      if (page) return page
    } catch { /* 端口还没起来 */ }
    await sleep(300)
  }
  throw new Error('CDP 未就绪')
}

async function main() {
  const child = launch()
  child.stdout.on('data', (b) => process.stdout.write(`[main] ${b}`))
  child.stderr.on('data', (b) => {
    const s = String(b)
    if (s.includes('DevTools listening')) console.log('[cdp] 已监听 9222')
  })

  const page = await cdpTarget()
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

  // 等启动完成（用户要求：测试前必须等就绪）
  for (let i = 0; i < 80; i++) {
    const ready = await ev(`!!(window.StarDraw && document.querySelector('.app.is-ready') && document.querySelectorAll('.name-text').length)`)
    if (ready) break
    await sleep(250)
  }

  const roster = buildRoster(COUNT)
  await ev(`window.setRoster(${JSON.stringify(roster)},'single',0); window.StarDraw.setRoster(${JSON.stringify(roster)})`)
  await sleep(600)

  const built = await ev(`({
    people: document.querySelectorAll('.name-text').length,
    slots: window.StarDraw.getState().remaining,
    drift: document.getElementById('nameDrift').childElementCount
  })`)
  console.log(`名单 ${COUNT} 人 → 盘面槽 ${built.people}，可抽 ${built.slots}，飘名 ${built.drift}`)

  // 帧率采样器：记录每帧时间戳，事后算 p50/p95 与平均 fps
  const START = `(function(){
    window.__frames=[];
    window.__sampling=true;
    (function loop(t){
      if(!window.__sampling) return;
      window.__frames.push(t);
      requestAnimationFrame(loop);
    })(performance.now());
  })()`
  const STOP = `(function(){
    window.__sampling=false;
    var f=window.__frames, gaps=[];
    for(var i=1;i<f.length;i++) gaps.push(f[i]-f[i-1]);
    if(!gaps.length) return null;
    gaps.sort(function(a,b){return a-b;});
    var sum=0; for(var i=0;i<gaps.length;i++) sum+=gaps[i];
    var mean=sum/gaps.length;
    return {
      frames: gaps.length,
      fps: +(1000/mean).toFixed(1),
      p50: +gaps[Math.floor(gaps.length*0.5)].toFixed(2),
      p95: +gaps[Math.floor(gaps.length*0.95)].toFixed(2),
      max: +gaps[gaps.length-1].toFixed(2)
    };
  })()`

  const results = {}

  // 1. 待机（含飘名 + 星空）
  await ev(START)
  await sleep(3000)
  results.idle = await ev(STOP)

  // 2. 旋转
  await ev(`document.getElementById('startBtn').click()`)
  await ev(START)
  await sleep(3000)
  results.spin = await ev(STOP)

  // 3. 减速到揭晓
  await ev(`document.getElementById('startBtn').click()`)
  await ev(START)
  await sleep(2500)
  results.decel = await ev(STOP)

  // 等抽奖真正结束，确认不是靠跳过动画蒙混过关
  for (let i = 0; i < 60; i++) {
    const s = await ev(`({sp:StarDraw.getState().spinning, w:!!StarDraw.getState().winner})`)
    if (!s.sp && s.w) break
    await sleep(300)
  }
  const final = await ev(`({winner:StarDraw.getState().winner, verify:StarDraw.verifyLast().ok})`)
  console.log(`抽奖结果 ${final.winner?.name}，复算 ${final.verify}`)

  console.log('\n阶段      帧数    fps    p50(ms)  p95(ms)  max(ms)')
  for (const [stage, r] of Object.entries(results)) {
    if (!r) { console.log(`${stage}  无数据`); continue }
    console.log(
      `${stage.padEnd(8)} ${String(r.frames).padStart(6)}  ${String(r.fps).padStart(6)}  ${String(r.p50).padStart(7)}  ${String(r.p95).padStart(7)}  ${String(r.max).padStart(7)}`
    )
  }

  const worst = Math.min(...Object.values(results).filter(Boolean).map((r) => r.fps))
  const pass = worst >= FPS_FLOOR && final.verify
  console.log(`\n最低帧率 ${worst} fps（门槛 ${FPS_FLOOR}）→ ${pass ? 'PASS' : 'FAIL'}`)

  ws.close()
  child.kill()
  process.exit(pass ? 0 : 1)
}

main().catch((e) => {
  console.error('FAIL', e.message)
  process.exit(1)
})
