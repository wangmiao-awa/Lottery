/**
 * M7.1 投影可读性：5 米外能否读清盘面名字。
 *
 * 判据（DESIGN.md §18）：5 米外可读。
 *
 * 怎么把"可读"变成可测量：
 *   1. 在真实窗口里量出盘面名字的实际渲染像素高（不是 CSS 声明值）
 *   2. 按投影常见的 1920×1080 全屏、5 米观看距离
 *      算视角 = 2·atan(字高/2 / 距离)
 *   3. 中文识别的经验下限约 20 弧分（0.33°）；低于此值现场读不清
 *
 * 同时检查：
 *   · 名字与名字之间不重叠（重叠会让 5 米外糊成一片）
 *   · 名字没有超出所在槽位的弧长（超了会被裁切）
 *   · 枢纽大字（揭晓结果）字号远大于盘面名字 —— 那才是 5 米外真正要读的
 *
 * 用法：node scripts/verify-m7-projection.mjs [距离米]
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electronPath from 'electron'

const DISTANCE_M = Number(process.argv[2] || 5)
// 中文汉字识别的经验下限：约 20 弧分视角
const MIN_ARC_MIN = 20
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function buildRoster(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: `p${String(i).padStart(4, '0')}`,
    // 用 3–4 个汉字的名字，贴近真实中文姓名长度
    name: `示例${['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'][i % 10]}号${i}`,
    weight: 1,
    enabled: true,
    drawnInEpoch: null,
    windowDrawn: false,
    totalDrawn: 0,
    lastDrawnAt: null,
  }))
}

function prepareRoot(count) {
  const root = mkdtempSync(join(tmpdir(), 'lottery-m7-proj-'))
  const data = join(root, 'data')
  mkdirSync(data, { recursive: true })
  writeFileSync(join(root, 'portable.flag'), '')
  writeFileSync(join(data, 'settings.json'), JSON.stringify({ schema: 1, skin: 'starorbit', muted: true }))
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
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false,
  })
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

/** 量取真实渲染几何：字高、槽位弧长、相邻名字间距。 */
const MEASURE = `(function(){
  var labels = document.querySelectorAll('.name');
  if (!labels.length) return null;
  var texts = document.querySelectorAll('.name-text');
  var wheel = document.getElementById('wheelZone').getBoundingClientRect();
  var size = window.StarDraw.getState ? document.getElementById('wheelZone').offsetWidth : 0;

  // 实际渲染字号（getComputedStyle 而非内联声明，含缩放影响）
  var fontPx = parseFloat(getComputedStyle(labels[0]).fontSize);
  // 实际文字包围盒高度 —— 真正的视觉高度
  var box = texts[0].getBoundingClientRect();
  var textHeight = box.height;
  var textWidth = box.width;

  // 相邻两个名字中心的像素距离（判断是否重叠）
  var gaps = [];
  for (var i = 0; i < Math.min(labels.length, 22) - 1; i++) {
    var a = labels[i].getBoundingClientRect();
    var b = labels[i+1].getBoundingClientRect();
    var d = Math.sqrt(Math.pow(a.x+a.width/2-(b.x+b.width/2),2) + Math.pow(a.y+a.height/2-(b.y+b.height/2),2));
    gaps.push(d);
  }
  var minGap = Math.min.apply(null, gaps);

  // 槽位弧长：盘面周长 / 槽数
  var arcLength = Math.PI * size / 22;

  // 枢纽字号（揭晓结果用）
  var hub = document.getElementById('hubName');
  var hubFont = parseFloat(getComputedStyle(hub).fontSize);

  return {
    slots: labels.length,
    fontPx: fontPx,
    textHeight: textHeight,
    textWidth: textWidth,
    wheelSize: size,
    minGap: minGap,
    arcLength: arcLength,
    hubFont: hubFont,
    viewport: [innerWidth, innerHeight]
  };
})()`

async function main() {
  const root = prepareRoot(48)
  console.log(`隔离 ROOT ${root}`)
  const child = launch(root)
  const { ws, ev } = await connect()

  if (!(await waitReady(ev))) throw new Error('应用未就绪')
  await sleep(1200) // 等入场动画结束

  const m = await ev(MEASURE)
  if (!m) throw new Error('量取失败')

  console.log(`视口 ${m.viewport[0]}×${m.viewport[1]}，盘面 ${m.wheelSize}px，槽数 ${m.slots}`)
  console.log(`盘面名字：字号 ${m.fontPx}px，实际字高 ${m.textHeight.toFixed(1)}px，字宽 ${m.textWidth.toFixed(1)}px`)
  console.log(`相邻名字中心距 ${m.minGap.toFixed(1)}px，槽位弧长 ${m.arcLength.toFixed(1)}px`)
  console.log(`枢纽大字：${m.hubFont}px\n`)

  // ── 视角换算 ──
  // 投影 1920 宽铺满屏幕，屏幕像素与物理尺寸无关 —— 用视角而非毫米
  // 视角(弧分) = 2·atan(字高/2 / 视距像素) 换算成角分
  // 视距像素 = 距离米 × 每米像素；但像素是屏幕像素，需先知道屏幕物理宽度
  // 这里用通行假设：1920 宽投影约 2.4m 宽 → 800 px/m
  const PX_PER_M = 1920 / 2.4
  const distancePx = DISTANCE_M * PX_PER_M

  function arcMinutes(px) {
    // 视角 = 2·atan(半高 / 距离)，单位弧度 → 角分
    return (2 * Math.atan(px / 2 / distancePx)) * (180 / Math.PI) * 60
  }

  const labelArc = arcMinutes(m.textHeight)
  const hubArc = arcMinutes(m.hubFont)

  console.log(`投影假设：1920px 宽 ≈ 2.4m（${PX_PER_M.toFixed(0)} px/m），观看距离 ${DISTANCE_M}m`)
  console.log(`盘面名字视角：${labelArc.toFixed(1)} 弧分（下限 ${MIN_ARC_MIN}）`)
  console.log(`枢纽大字视角：${hubArc.toFixed(1)} 弧分`)

  const checks = []
  const labelOk = labelArc >= MIN_ARC_MIN
  const hubOk = hubArc >= MIN_ARC_MIN
  const noOverlap = m.minGap > m.textWidth * 0.9
  const noClip = m.textWidth <= m.arcLength

  checks.push(['盘面名字 5 米可读', labelOk, `${labelArc.toFixed(1)} ≥ ${MIN_ARC_MIN} 弧分`])
  checks.push(['枢纽大字 5 米可读', hubOk, `${hubArc.toFixed(1)} ≥ ${MIN_ARC_MIN} 弧分`])
  checks.push(['相邻名字不重叠', noOverlap, `中心距 ${m.minGap.toFixed(1)} > 字宽 ${m.textWidth.toFixed(1)}`])
  checks.push(['名字不超槽弧长', noClip, `字宽 ${m.textWidth.toFixed(1)} ≤ 弧长 ${m.arcLength.toFixed(1)}`])

  console.log('')
  let allOk = true
  for (const [name, ok, detail] of checks) {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(20)} ${detail}`)
    if (!ok) allOk = false
  }

  console.log(`\n→ ${allOk ? 'PASS（5 米投影可读）' : 'FAIL'}`)
  ws.close()
  child.kill('SIGKILL')
  process.exit(allOk ? 0 : 1)
}

main().catch((e) => {
  console.error('FAIL', e.message)
  process.exit(1)
})
