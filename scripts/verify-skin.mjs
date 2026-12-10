// UI skin acceptance - all ASCII to avoid patch encoding issues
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
    if (r.exceptionDetails) {
      console.log('EVAL-FAIL expr:', e.slice(0, 120))
      throw new Error(r.exceptionDetails.exception?.description)
    }
    return r.result.value
  }
  const shot = async (n) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`dist/${n}.png`, Buffer.from(r.data, 'base64')) }

  // inject 48 fictional people
  const ROSTER = ['Demo-A','Demo-B','Demo-C','Demo-D','Demo-E','Demo-F','Demo-G','Demo-H','Demo-I','Demo-J','Demo-K','Demo-L','Demo-M','Demo-N','Demo-O','Demo-P','Demo-Q','Demo-R','Demo-S','Demo-T','Demo-U','Demo-V','Demo-W','Demo-X','Demo-Y','Demo-Z','Demo-01','Demo-02','Demo-03','Demo-04','Demo-05','Demo-06','Demo-07','Demo-08','Demo-09','Demo-10','Demo-11','Demo-12','Demo-13','Demo-14','Demo-15','Demo-16','Demo-17','Demo-18','Demo-19','Demo-20','Demo-21','Demo-22']
  await ev(`(function(){
    var people = ${JSON.stringify(ROSTER)}.map(function(n,i){
      return { id:'p'+String(i).padStart(3,'0'), name:n, weight:1, enabled:true, drawnInEpoch:null, windowDrawn:false, totalDrawn:0, lastDrawnAt:null };
    });
    window.setRoster(people,'window',0);
    window.StarDraw.setRoster(people);
  })()`)

  // 1. seven requirement checks
  const checks = await ev(`({
    skin: document.getElementById('app').getAttribute('data-skin'),
    brandGone: document.querySelector('.brand') === null,
    soundBtnGone: document.getElementById('soundBtn') === null,
    noRepeatGone: document.getElementById('noRepeatSwitch') === null,
    modeRowGone: document.querySelector('.mode-row') === null,
    statsVisible: (function(){
      var r = document.getElementById('statsRow');
      return r && r.offsetHeight > 0 && r.querySelectorAll('.stat').length === 4;
    })(),
    statValues: {
      enabled: (document.getElementById('statEnabled') || {}).textContent || null,
      drawn: (document.getElementById('statDrawn') || {}).textContent || null,
      remain: (document.getElementById('statRemain') || {}).textContent || null,
      mode: (document.getElementById('statMode') || {}).textContent || null
    },
    gateHintNoAlgo: document.getElementById('gateHint').textContent.indexOf('3') < 0 || document.getElementById('gateHint').textContent.indexOf('7') < 0,
    gateHintText: document.getElementById('gateHint').textContent,
    tickCheck: document.getElementById('tickSoundCheck') !== null,
    endCheck: document.getElementById('endSoundCheck') !== null
  })`)
  console.log('CHECKS:', JSON.stringify(checks, null, 1))
  await shot('skin-idle')

  // 2. gate hint
  await ev(`document.getElementById('consoleBtn').click()`)
  await sleep(500)
  await shot('skin-gate')
  console.log('GATE-HINT:', JSON.stringify(await ev(`document.getElementById('gateHint').textContent`)))

  // 3. unlock via computed passcode, audio pane
  const rc = (await ev(`document.getElementById('gateRunCode').textContent`)).replace('1.0.', '')
  const pc = (Number(rc[2]) * 10 + Number(rc[3]) + 7) % 100
  await ev(`document.getElementById('gateInput').value='${pc}'; document.getElementById('gateSubmit').click()`)
  await sleep(400)
  await ev(`(function(){ var tabs = document.querySelectorAll('.tab'); for (var i=0;i<tabs.length;i++) if (tabs[i].getAttribute('data-tab')==='audio') tabs[i].click(); })()`)
  await sleep(200)
  await shot('skin-audio')
  console.log('AUDIO-PANE:', JSON.stringify(await ev(`({
    tick: document.getElementById('tickSoundCheck').checked,
    end: document.getElementById('endSoundCheck').checked,
    mute: document.getElementById('muteCheck').checked,
    vol: document.getElementById('volValue').textContent
  })`)))

  // 4. toggle tick sound off -> spin -> scramble on -> stop -> instant restore
  await ev(`document.getElementById('tickSoundCheck').checked = false; document.getElementById('tickSoundCheck').dispatchEvent(new Event('change'))`)
  await ev(`document.getElementById('consoleClose').click()`)
  await sleep(200)
  await ev(`document.getElementById('startBtn').click()`)
  await sleep(1000)
  const spinState = await ev(`(function(){
    var els = document.querySelectorAll('.name-text');
    var scrambled = 0;
    for (var i = 0; i < els.length; i++) { if (els[i].textContent.indexOf('Demo-') !== 0) scrambled++; }
    return { total: els.length, scrambled: scrambled };
  })()`)
  console.log('SPIN-SCRAMBLED:', JSON.stringify(spinState))
  await ev(`document.getElementById('startBtn').click()`)
  const restored = await ev(`(function(){
    var els = document.querySelectorAll('.name-text');
    var count = 0;
    for (var i = 0; i < els.length; i++) { if (els[i].textContent.indexOf('Demo-') === 0) count++; }
    return { restored: count };
  })()`)
  console.log('STOP-INSTANT-RESTORE:', JSON.stringify(restored))
  await sleep(1200)
  await shot('skin-decel')
  await sleep(4500)
  await shot('skin-result')
  console.log('RESULT:', JSON.stringify(await ev(`({ winner: window.StarDraw.getState().winner, tickSoundOn: window.StarDraw ? null : null })`)))
  ws.close()
}
main().catch((e) => { console.error('FAIL', e.message); process.exit(1) })
