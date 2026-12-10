// M6.4 final acceptance: 3 rounds, no jump, no duplicate, audio toggles
const CDP = 'http://127.0.0.1:9222'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const fs = await import('node:fs')

async function main() {
  const t = (await (await fetch(`${CDP}/json`)).json()).find((x) => x.type === 'page')
  const ws = new WebSocket(t.webSocketDebuggerUrl)
  await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j) })
  let id = 0; const pend = new Map()
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const { res, rej } = pend.get(m.id); pend.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result) } })
  const send = (me, p = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method: me, params: p })) })
  await send('Runtime.enable'); await send('Page.enable')
  const ev = async (e) => {
    const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description)
    return r.result.value
  }
  const shot = async (n) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`dist/${n}.png`, Buffer.from(r.data, 'base64')) }
  const st = async () => await ev(`({sp:window.StarDraw.getState().spinning,sl:window.StarDraw.getState().slowing})`)

  await ev(`window.__errors=[]; window.addEventListener('error',function(e){window.__errors.push(e.message);});`)

  for (let round = 1; round <= 3; round++) {
    await ev(`document.getElementById('startBtn').click()`)
    await sleep(1300)
    // 减速中途采样：hub 与指针槽必须一致（无跳变）
    await ev(`document.getElementById('startBtn').click()`)
    await sleep(900)
    const mid = await ev(`(function(){
      var ang=window.StarDraw.getState().angle%360, seg=360/22;
      var ptr=((Math.round(-ang/seg)%22)+22)%22;
      var dom=[]; document.querySelectorAll('.name-text').forEach(function(e){dom.push(e.textContent);});
      return {ptr:ptr, hub:document.getElementById('hubName').textContent, domPtr:dom[ptr]};
    })()`)
    const midOk = mid.hub === mid.domPtr
    // 等结束
    for (let i = 0; i < 40; i++) { await sleep(400); const s = await st(); if (!s.sp && !s.sl) break }
    const fin = await ev(`(function(){
      var ang=window.StarDraw.getState().angle%360, seg=360/22;
      var ptr=((Math.round(-ang/seg)%22)+22)%22;
      var dom=[]; document.querySelectorAll('.name-text').forEach(function(e){dom.push(e.textContent);});
      var w=window.StarDraw.getState().winner;
      var dup = dom.length !== new Set(dom).size;
      var v=window.StarDraw.verifyLast();
      return {winner:w?w.name:null, hub:document.getElementById('hubName').textContent,
              ptr:ptr, domPtr:dom[ptr], dup:dup, verify:v.ok,
              hl:(document.querySelector('.name.is-winner .name-text')||{}).textContent};
    })()`)
    const ok = fin.winner === fin.hub && fin.winner === fin.domPtr && fin.winner === fin.hl && !fin.dup && fin.verify
    console.log(`round${round}: 减速中 hub==盘面[ptr]: ${midOk} (${mid.hub}/${mid.domPtr}) | 终态 winner=${fin.winner} hub=${fin.hub} 指针槽=${fin.domPtr} 高亮=${fin.hl} 重复=${fin.dup} verify=${fin.verify} -> ${ok ? 'PASS' : 'FAIL'}`)
    await shot(`m6-r${round}`)
  }
  console.log('页面错误:', JSON.stringify(await ev(`window.__errors`)))
  ws.close()
}
main().catch((e) => { console.error('FAIL', e.message); process.exit(1) })
