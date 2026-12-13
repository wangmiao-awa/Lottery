/** Run with npm run verify:terminal after npm run build. Only fictional data is used. */
const { app } = require('electron')
const assert = require('node:assert/strict')
const { mkdirSync, mkdtempSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const root = mkdtempSync(join(tmpdir(), 'lottery-prts-'))
process.env.LOTTERY_ROOT = root
app.setPath('userData', root)
const data = join(root, 'data')
mkdirSync(data)
const people = Array.from({ length: 48 }, (_, i) => ({
  id: `d${i}`, name: `示例${String(i + 1).padStart(2, '0')}`, enabled: true, weight: 1, windowDrawn: false,
  drawnInEpoch: null, totalDrawn: 0, lastDrawnAt: null,
}))
writeFileSync(join(data, 'roster.json'), JSON.stringify({ schema: 1, epoch: 0, people }))
writeFileSync(join(data, 'settings.json'), JSON.stringify({ schema: 1, skin: 'terminal', mode: 'window', muted: true, promax: true }))
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

async function verify(win) {
  const wc = win.webContents
  const ev = expression => wc.executeJavaScript(expression)
  const until = async expression => {
    const end = Date.now() + 13000
    while (Date.now() < end) {
      if (await ev(expression)) return
      await wait(50)
    }
    throw Error(`Timed out waiting for ${expression}`)
  }
  const ready = () => until(`window.StarDraw && app.classList.contains('is-ready') && app.dataset.skin==='terminal'
    && terminalStartup.hidden && !app.inert && statEnabled.textContent==='48' && document.querySelectorAll('.name-text').length===22`)
  const shot = async name => {
    await ev(`new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))`)
    writeFileSync(join(__dirname, '..', 'dist', `prts-${name}.png`), (await wc.capturePage()).toPNG())
  }
  const change = (selector,value) => ev(`(()=>{const field=document.querySelector(${JSON.stringify(selector)});
    field[field.type==='checkbox'?'checked':'value']=${JSON.stringify(value)};field.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  const option = (key,value) => change(`[data-prts-option="${key}"]`,value)
  const touch = async selector => {
    const point = await ev(`(()=>{const r=document.querySelector('${selector}').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
    await wc.debugger.sendCommand('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]})
    await wc.debugger.sendCommand('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  }
  const fits = async () => {
    const bad = await ev(`['#startBtn','#consoleBtn','#statsBtn','#fullscreenBtn','#resetBtn','#prtsScheme','#pointer','#wheelZone'].filter(sel=>{
      const r=document.querySelector(sel).getBoundingClientRect();return !r.width || r.left<0 || r.top<0 || r.right>innerWidth+1 || r.bottom>innerHeight+1})`)
    assert.deepEqual(bad,[])
    assert.ok(await ev('document.getElementById("main").scrollWidth<=document.getElementById("main").clientWidth+1'))
  }
  await until(`app.dataset.skin==='terminal' && !terminalStartup.hidden && app.inert`)
  await shot('boot')
  await ready()
  wc.debugger.attach('1.3')
  await wc.debugger.sendCommand('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5})
  await wait(600)
  await fits()
  await shot('idle')
  const sky = `getComputedStyle(document.querySelector('[data-prts-silhouette-layer]')).transform`
  const initial = await ev(sky)
  await wait(500)
  assert.notEqual(await ev(sky),initial)
  await touch('#hub')
  await until(`document.querySelectorAll('.terminal-ripple span').length===3`)
  await touch('#startBtn')
  await until('StarDraw.getState().canStop')
  await wait(820)
  await shot('spin')
  await touch('#startBtn')
  await until('StarDraw.getState().slowing')
  await until('!StarDraw.getState().spinning && StarDraw.verifyLast().ok')
  assert.ok(await ev(`hubName.textContent===StarDraw.getState().winner.name && document.querySelector('.name.is-winner').textContent===hubName.textContent`))
  await until(`document.querySelector('.prts-record-fx canvas')`)
  for (let i=0; i<3; i++) {
    await ev('StarDraw.start()')
    await until('StarDraw.getState().canStop')
    await wait(420)
    await ev('StarDraw.stop(true)')
    await until('!StarDraw.getState().spinning && StarDraw.verifyLast().ok')
  }
  await wait(1900)
  assert.equal(await ev('StarDraw.getState().remaining'),44)
  await shot('result')
  const sand = `document.querySelector('.prts-record-fx canvas').toDataURL()`
  const before = await ev(sand)
  await wait(480)
  assert.notEqual(await ev(sand),before)
  await option('effect','electricity')
  await until(`document.querySelector('.prts-record-fx svg')?.getAnimations({subtree:true}).length>0`)
  await option('effect','off')
  assert.ok(await ev(`!document.querySelector('.prts-record-fx, .terminal-lifeline')`))
  await option('effect','lifeline')
  await touch('#prtsScheme')
  await until(`app.dataset.prtsScheme==='light' && document.querySelectorAll('.terminal-lifeline path').length===9`)
  await wait(400)
  await shot('day')
  await touch('#statsBtn')
  await until(`statsMask.classList.contains('is-visible') && statsBody.rows.length===48`)
  await wait(410)
  await shot('stats')
  await touch('#statsClose')
  await wait(400)
  await touch('#consoleBtn')
  await until(`consoleMask.classList.contains('is-visible')`)
  await ev(`gateInput.value=String(LotteryDomain.computePasscode(gateRunCode.textContent.split('.').at(-1))); gateSubmit.click()`)
  await until(`getComputedStyle(panelsPane).display!=='none'`)
  await touch('.tab[data-tab="appearance"]')
  await until(`document.querySelector('.pane[data-pane="appearance"]').classList.contains('is-on')`)
  await wait(360)
  await shot('console')
  await touch('#consoleClose')
  await wait(400)
  await option('boot',false)
  for (const glass of ['soft','off','standard','clear']) {
    await option('glass',glass)
    assert.equal(await ev('app.dataset.prtsGlass'),glass)
  }
  await change('#particleIntensity',0)
  await ev(`particleIntensity.dispatchEvent(new Event('input'))`)
  assert.equal(await ev(`document.querySelectorAll('.terminal-particle').length`),0)
  for(const [width,height] of [[1024,700],[820,740],[580,740],[360,640]]) {
    win.setContentSize(width,height)
    await wait(540)
    await shot(String(width))
    await fits()
  }
  await touch('#consoleBtn')
  await until(`consoleMask.classList.contains('is-visible') && getComputedStyle(panelsPane).display!=='none'`)
  await wait(380)
  assert.ok(await ev(`(()=>{const card=consoleMask.querySelector('.console-card'),r=card.getBoundingClientRect(); return r.left>=0 && r.right<=innerWidth && card.scrollWidth<=card.clientWidth+2})()`))
  await shot('console-360')
  await touch('#consoleClose')
  await wait(400)
  win.setContentSize(1440,900)
  await wait(400)
  for (const skin of ['starorbit','endfield','terminal']) {
    await change('#skinSelect',skin)
    if (skin!=='terminal') {
      assert.ok(await ev(`!document.querySelector('.terminal-lifeline,.prts-record-fx') && document.querySelector('.terminal-terrain').hidden && getComputedStyle(prtsOptions).display==='none'`))
    }
  }
  await ready()
  assert.ok(await ev(`document.querySelector('.terminal-lifeline') && StarDraw.getState().remaining===44`))
  await until(`lottery.loadState().then(s=>s.settings.skin==='terminal' && s.settings.terminal.glass==='clear' && s.settings.terminal.boot===false)`)
  await new Promise(done=>{wc.once('did-finish-load',done);wc.reload()})
  await ready()
  assert.ok(await ev(`app.dataset.prtsScheme==='light' && app.dataset.prtsEffect==='lifeline' && app.dataset.prtsGlass==='clear' && !document.querySelector('.terminal-particle')`))
  wc.debugger.detach()
  console.log('PASS: touch, autonomous motion, records, ProMax, verified draws, panels, responsive sizing, theme switch and reload')
}
app.once('browser-window-created',(_,win)=>{
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load',()=>verify(win).then(()=>app.exit(0),error=>{console.error(error);app.exit(1)}))
})
setTimeout(()=>{console.error('Terminal test timed out');app.exit(1)},70000)
require('../dist/main/main.cjs')
