// M4.5 acceptance: five requirements, ASCII-only script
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
    if (r.exceptionDetails) { console.log('EVAL-FAIL:', e.slice(0, 100), '->', r.exceptionDetails.exception?.description?.slice(0, 160)); throw new Error(r.exceptionDetails.exception?.description) }
    return r.result.value
  }
  const shot = async (n) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`dist/${n}.png`, Buffer.from(r.data, 'base64')) }

  // inject 60 people (tests viewport ring: 22 slots on wheel)
  const ROSTER = Array.from({ length: 60 }, (_, i) => `Demo-${String(i + 1).padStart(2, '0')}`)
  await ev(`(function(){
    var people = ${JSON.stringify(ROSTER)}.map(function(n,i){
      return { id:'p'+String(i+1).padStart(3,'0'), name:n, weight:1, enabled:true, drawnInEpoch:null, windowDrawn:false, totalDrawn:0, lastDrawnAt:null };
    });
    window.setRoster(people,'window',0);
    window.StarDraw.setRoster(people);
  })()`)

  // R1: single-track wheel, 22 labels only, hidden zone alpha applied
  const wheel = await ev(`({
    labelCount: document.querySelectorAll('.name').length,
    doubleTrackGone: (function(){
      var tops = [];
      document.querySelectorAll('.name').forEach(function(e){ tops.push(e.style.top); });
      return new Set(tops).size <= 2 && tops.every(function(t){ return t === '5.9%'; });
    })(),
    roster: window.StarDraw.getState().remaining
  })`)
  console.log('R1-single-track:', JSON.stringify(wheel))
  await shot('m45-idle')

  // R2: mode names in Chinese + sync after console switch
  await ev(`document.getElementById('consoleBtn').click()`)
  await sleep(500)
  const rc = (await ev(`document.getElementById('gateRunCode').textContent`)).replace('1.0.', '')
  const pc = (Number(rc[2]) * 10 + Number(rc[3]) + 7) % 100
  await ev(`document.getElementById('gateInput').value='${pc}'; document.getElementById('gateSubmit').click()`)
  await sleep(400)
  await ev(`(function(){ var tabs = document.querySelectorAll('.tab'); for (var i=0;i<tabs.length;i++) if (tabs[i].getAttribute('data-tab')==='mode') tabs[i].click(); })()`)
  await sleep(200)
  await ev(`document.querySelector('input[name="domainMode"][value="permanent"]').checked = true; document.getElementById('modeApplyBtn').click()`)
  await sleep(200)
  const modeInfo = await ev(`({
    statModeText: document.getElementById('statMode').textContent,
    consoleClose: document.getElementById('consoleClose').textContent
  })`)
  console.log('R2-mode-chinese:', JSON.stringify(modeInfo))
  // close console and re-check statMode persists
  await ev(`document.getElementById('consoleClose').click()`)
  await sleep(300)
  console.log('R2-after-close:', JSON.stringify(await ev(`document.getElementById('statMode').textContent`)))

  // R3: audio pane — reveal sound + upload button, no endSound
  await ev(`document.getElementById('consoleBtn').click()`)
  await sleep(400)
  await ev(`(function(){ var tabs = document.querySelectorAll('.tab'); for (var i=0;i<tabs.length;i++) if (tabs[i].getAttribute('data-tab')==='audio') tabs[i].click(); })()`)
  await sleep(200)
  const audio = await ev(`({
    revealCheck: document.getElementById('revealSoundCheck') !== null,
    endCheckGone: document.getElementById('endSoundCheck') === null,
    uploadBtn: document.getElementById('revealAudioPick') !== null,
    testBtn: document.getElementById('revealAudioTest') !== null,
    label: document.getElementById('revealAudioName').textContent
  })`)
  console.log('R3-audio:', JSON.stringify(audio))
  // upload simulation: set a data URL via internal state
  await ev(`(function(){
    // feed through real input pipeline: DataTransfer -> file input
    var dt = new DataTransfer();
    var fake = new File(['RIFF____WAVEfmt '], 'test.wav', { type: 'audio/wav' });
    dt.items.add(fake);
    var input = document.getElementById('revealAudioFile');
    input.files = dt.files;
    input.dispatchEvent(new Event('change'));
  })()`)
  await sleep(200)
  console.log('R3-upload-name:', JSON.stringify(await ev(`document.getElementById('revealAudioName').textContent`)))
  await shot('m45-audio')
  // appearance pane
  await ev(`(function(){ var tabs = document.querySelectorAll('.tab'); for (var i=0;i<tabs.length;i++) if (tabs[i].getAttribute('data-tab')==='appearance') tabs[i].click(); })()`)
  await sleep(150)
  const sizeInfo = await ev(`({
    slider: document.getElementById('wheelScaleSlider') !== null,
    value: document.getElementById('wheelScaleValue').textContent
  })`)
  console.log('R3-appearance:', JSON.stringify(sizeInfo))

  // people pane
  await ev(`(function(){ var tabs = document.querySelectorAll('.tab'); for (var i=0;i<tabs.length;i++) if (tabs[i].getAttribute('data-tab')==='people') tabs[i].click(); })()`)
  await sleep(300)
  const people = await ev(`({
    rows: document.querySelectorAll('.people-row').length,
    summary: document.getElementById('rosterSummary').textContent,
    search: document.getElementById('peopleSearch') !== null,
    addBtn: document.getElementById('personAddBtn') !== null,
    importBtn: document.getElementById('importBtn') !== null
  })`)
  console.log('R3-people-pane:', JSON.stringify(people))

  // search filter works
  await ev(`document.getElementById('peopleSearch').value = 'Demo-1'; document.getElementById('peopleSearch').dispatchEvent(new Event('input'))`)
  await sleep(200)
  const filtered = await ev(`document.querySelectorAll('.people-row').length`)
  console.log('R3-search-filter:', JSON.stringify({ filtered }))
  await ev(`document.getElementById('peopleSearch').value = ''; document.getElementById('peopleSearch').dispatchEvent(new Event('input'))`)

  // add person via dialog
  await ev(`document.getElementById('personAddBtn').click()`)
  await sleep(200)
  await ev(`document.getElementById('personNameInput').value = 'ZZZ-NewGuy'; document.getElementById('personDlgSave').click()`)
  await sleep(300)
  const added = await ev(`({
    inList: (function(){ var found = false; document.querySelectorAll('.people-name').forEach(function(e){ if (e.textContent === 'ZZZ-NewGuy') found = true; }); return found; })(),
    summary: document.getElementById('rosterSummary').textContent
  })`)
  console.log('R3-add-person:', JSON.stringify(added))

  // delete person with confirm modal
  await ev(`(function(){
    var rows = document.querySelectorAll('.people-row');
    var last = rows[rows.length - 1];
    last.querySelector('.people-del').click();
  })()`)
  await sleep(300)
  const confirmVisible = await ev(`(function(){
    var m = document.getElementById('modalMask');
    return m && m.style.display === 'block';
  })()`)
  console.log('R3-delete-confirm-shown:', confirmVisible)
  await ev(`document.getElementById('modalConfirm').click()`)
  await sleep(300)
  console.log('R3-after-delete:', JSON.stringify(await ev(`document.getElementById('rosterSummary').textContent`)))

  // R4: wheel scale — enlarge and verify size + font grow
  await ev(`(function(){ var tabs = document.querySelectorAll('.tab'); for (var i=0;i<tabs.length;i++) if (tabs[i].getAttribute('data-tab')==='appearance') tabs[i].click(); })()`)
  await sleep(150)
  const sizeBefore = await ev(`({ zone: document.getElementById('wheelZone').offsetWidth, font: document.querySelector('.name').style.fontSize })`)
  await ev(`(function(){
    var s = document.getElementById('wheelScaleSlider');
    s.value = '110';
    s.dispatchEvent(new Event('input'));
  })()`)
  await sleep(300)
  const sizeAfter = await ev(`({ zone: document.getElementById('wheelZone').offsetWidth, font: document.querySelector('.name').style.fontSize })`)
  console.log('R4-scale-before:', JSON.stringify(sizeBefore))
  console.log('R4-scale-after:', JSON.stringify(sizeAfter))
  await ev(`document.getElementById('consoleClose').click()`)
  await sleep(300)
  await shot('m45-scaled-idle')

  // R5: spin with viewport ring — queue rename at hidden zone
  await ev(`document.getElementById('startBtn').click()`)
  await sleep(1400)
  const spin = await ev(`({
    labels: document.querySelectorAll('.name').length,
    hubName: document.getElementById('hubName').textContent
  })`)
  console.log('R5-spin:', JSON.stringify(spin))
  await shot('m45-spin')
  await ev(`document.getElementById('startBtn').click()`)
  await sleep(1200)
  const decel = await ev(`({
    hubName: document.getElementById('hubName').textContent,
    // during decel names must be real (scramble stopped instantly)
    realNames: (function(){
      var c = 0;
      document.querySelectorAll('.name-text').forEach(function(e){ if (e.textContent.indexOf('Demo-') === 0) c++; });
      return c;
    })()
  })`)
  console.log('R5-decel:', JSON.stringify(decel))
  await sleep(4500)
  const result = await ev(`({
    winner: window.StarDraw.getState().winner,
    hub: document.getElementById('hubName').textContent,
    winnerLabel: (function(){ var w = document.querySelector('.name.is-winner .name-text'); return w ? w.textContent : null; })(),
    verify: (function(){ var v = window.StarDraw.verifyLast(); return { ok: v.ok, recompute: v.recomputedChosenId }; })()
  })`)
  console.log('R5-result:', JSON.stringify(result))
  // winner label must equal hub and winner name
  const consistent = result.winner && result.hub === result.winner.name && result.winnerLabel === result.winner.name
  console.log('R5-CONSISTENT:', consistent)
  await shot('m45-result')
  ws.close()
  console.log('DONE')
}
main().catch((e) => { console.error('FAIL', e.message); process.exit(1) })
