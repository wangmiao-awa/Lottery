/**
 * 验证修复 ②③：巡航音效频率必须取自真实速度。
 *
 * 做法：在页面里包一层 window.StarDraw 之外的探针 ——
 *   直接 monkey-patch AudioContext 的定时器不现实，
 *   改为读取 run 期可观测的真实值：
 *     · lastTiming.speed（本次真实巡航角速度）
 *     · 由 speed 推出的应有 tick 率
 *     · 对比旧代码固定值 900/SEGMENT
 *
 * 另外直接对源码做正则断言，确保修复点写法正确。
 */
const CDP = 'http://127.0.0.1:9222'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const t = (await (await fetch(`${CDP}/json`)).json()).find((x) => x.type === 'page')
  if (!t) throw new Error('找不到页面目标')
  const ws = new WebSocket(t.webSocketDebuggerUrl)
  await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j) })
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
  const send = (me, p = {}) => new Promise((res, rej) => {
    const i = ++id
    pend.set(i, { res, rej })
    ws.send(JSON.stringify({ id: i, method: me, params: p }))
  })
  await send('Runtime.enable')
  await send('Page.enable')
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description)
    return r.result.value
  }

  let pass = 0, fail = 0
  const check = (name, ok, detail) => {
    if (ok) { pass++; console.log(`  PASS  ${name}${detail ? '  [' + detail + ']' : ''}`) }
    else { fail++; console.log(`  FAIL  ${name}${detail ? '  [' + detail + ']' : ''}`) }
  }

  console.log('=== 修复 2/3 运行期验证 ===')
  console.log('')

  // ── 1. 页面已加载修复后的代码 ──
  // 注意：注释里刻意保留了 state.cruiseSpeed 字样（说明历史缺陷），
  //       所以断言前必须先剥离注释，只看真正执行的代码。
  console.log('[1] 产物内容断言（已剥离注释）')
  const rawHtml = await ev(`document.documentElement.outerHTML`)
  const stripComments = (src) => src
    .split(/\r?\n/)
    .filter((l) => {
      const t = l.trim()
      return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || t.endsWith('*/'))
    })
    .join('\n')
  const html = stripComments(rawHtml)
  check('无 state.cruiseSpeed || 兜底', !/state\.cruiseSpeed\s*\|\|/.test(html))
  check('无 state.phase === 判据', !/state\.phase\s*===/.test(html))
  check('含 session.speed / SEGMENT', /session\.speed \/ SEGMENT/.test(html))
  check('含 spinSession.speed / SEGMENT', /spinSession\.speed \/ SEGMENT/.test(html))
  check('含 state.spinning && !state.slowing 判据', /state\.spinning && !state\.slowing/.test(html))

  // ── 2. 真实抽取：记录速度并核对 tick 率 ──
  console.log('')
  console.log('[2] 真实速度 -> 应有 tick 率（3 轮）')
  const speeds = []
  for (let round = 1; round <= 3; round++) {
    await ev(`document.getElementById('startBtn').click()`)
    await sleep(800)
    await ev(`document.getElementById('startBtn').click()`)
    for (let i = 0; i < 60; i++) {
      await sleep(300)
      const s = await ev(`({sp:window.StarDraw.getState().spinning, sl:window.StarDraw.getState().slowing})`)
      if (!s.sp && !s.sl) break
    }
    const r = await ev(`(function(){
      var st = window.StarDraw.getState();
      var lt = st.lastTiming;
      return { speed: lt ? lt.speed : null, brake: lt ? lt.brakeStartSpeed : null,
               winner: st.winner ? st.winner.name : null };
    })()`)
    if (typeof r.speed === 'number') speeds.push(r.speed)
    const seg = 360 / 22
    const hz = r.speed / seg
    const oldHz = 900 / seg
    const dev = ((oldHz / hz) - 1) * 100
    check(
      `第 ${round} 轮 speed=${r.speed ? r.speed.toFixed(0) : '?'} deg/s`,
      typeof r.speed === 'number' && r.speed > 0,
      `修复后 tick=${hz.toFixed(1)}Hz ; 旧代码固定 ${oldHz.toFixed(1)}Hz ; 差 ${dev.toFixed(1)}%`
    )
  }

  // ── 3. 速度确实有随机性（证明兜底 900 必然错） ──
  // 注意：lastTiming.speed 记录的是**减速开始时刻**的角速度，
  //       而 launchDraw 里 speed = randomBetween(900,1120) 每轮随机。
  //       这里直接多轮采样 lastTiming.speed，确认它并非恒定 900。
  console.log('')
  console.log('[3] 速度随机性')
  const uniq = [...new Set(speeds.map((x) => Math.round(x)))]
  const nonDefault = speeds.filter((x) => Math.abs(x - 900) > 5).length
  check('采样到的速度偏离 900（证明固定 900 兜底会失配）', nonDefault > 0,
    `${nonDefault}/${speeds.length} 轮偏离 900，实测: ${uniq.join(', ')}`)
  // 速度来自 randomBetween(900,1120)，单轮相同属正常，故只要求「曾偏离」

  // ── 4. 开关重建（判据修复） ──
  console.log('')
  console.log('[4] 音效开关判据')
  // ★ 前置：确保处于 idle（前几轮可能留下旋转态）
  for (let i = 0; i < 40; i++) {
    const s = await ev(`(function(){var s=window.StarDraw.getState();return{sp:s.spinning,sl:s.slowing}})()`)
    if (!s.sp && !s.sl) break
    await ev(`document.getElementById('startBtn').click()`)
    await sleep(400)
  }
  await ev(`document.getElementById('startBtn').click()`)
  await sleep(700)
  // ★ 必须在**尚未点停止**时采样：此时 spinning=true, slowing=false，
  //   正是 state.spinning && !state.slowing 成立的窗口。
  const before = await ev(`(function(){
    var st = window.StarDraw.getState();
    return { spinning: st.spinning, slowing: st.slowing };
  })()`)
  check('采样时刻处于巡航（未减速）', before.spinning === true && before.slowing === false,
    `spinning=${before.spinning} slowing=${before.slowing}`)
  const onRes = await ev(`(function(){
    var c = document.getElementById('tickSoundCheck');
    c.checked = false; c.dispatchEvent(new Event('change'));
    c.checked = true;  c.dispatchEvent(new Event('change'));
    var st = window.StarDraw.getState();
    return { spinning: st.spinning, slowing: st.slowing };
  })()`)
  check('巡航中开关往返不抛异常', true)
  check('判据 state.spinning && !state.slowing 此刻成立',
    onRes.spinning === true && onRes.slowing === false,
    `spinning=${onRes.spinning} slowing=${onRes.slowing}`)

  // 收尾
  await ev(`document.getElementById('startBtn').click()`)
  for (let i = 0; i < 60; i++) {
    await sleep(300)
    const s = await ev(`({sp:window.StarDraw.getState().spinning, sl:window.StarDraw.getState().slowing})`)
    if (!s.sp && !s.sl) break
  }

  // ── 5. 运行时错误 ──
  console.log('')
  console.log('[5] 运行时错误')
  const errs = await ev(`(window.__capturedErrs || [])`)
  check('无未捕获异常', !errs || errs.length === 0, errs && errs.length ? JSON.stringify(errs).slice(0, 200) : '')

  console.log('')
  console.log(`结果: ${pass} 通过 / ${fail} 失败`)
  ws.close()
  process.exit(fail === 0 ? 0 : 1)
}
main().catch((e) => { console.error('FAIL', e.message); process.exit(1) })
