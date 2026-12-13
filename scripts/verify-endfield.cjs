/** After building both bundles run: node_modules/electron/dist/electron.exe scripts/verify-endfield.cjs */
const { app } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync, mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const root = mkdtempSync(join(tmpdir(), 'lottery-endfield-'))
app.setPath('userData', root)
process.env.LOTTERY_ROOT = root
const data = join(root, 'data')
mkdirSync(data)
const people = Array.from({ length: 48 }, (_, i) => ({
  id: `d${i}`, name: `示例${i + 1}`, enabled: true, weight: 1, windowDrawn: false,
  drawnInEpoch: null, totalDrawn: 0, lastDrawnAt: null,
}))
writeFileSync(join(data, 'roster.json'), JSON.stringify({ schema: 1, epoch: 0, people }))
writeFileSync(join(data, 'settings.json'), JSON.stringify({ schema: 1, skin: 'endfield', muted: true, mode: 'window' }))
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const timeout = setTimeout(() => { console.error('Endfield test timed out'); app.exit(1) }, 60000)

async function verify(win) {
  const wc = win.webContents
  const ev = expression => wc.executeJavaScript(expression)
  const until = async expression => {
    const end = Date.now() + 12000
    while (Date.now() < end) {
      if (await ev(expression)) return
      await wait(60)
    }
    console.error('window state',await ev(`({skin:app.dataset.skin,visible:document.visibilityState,ready:app.className,
      count:statEnabled.textContent,slots:document.querySelectorAll('.name-text').length,inert:app.inert,
      wheel:getComputedStyle(wheelZone).opacity,boot:!!document.querySelector('[data-endfield-loader]'),
      terminal:terminalStartup.hidden,settings:skinSelect.value})`))
    throw Error(`Timed out waiting for ${expression}`)
  }
  const shot = async name => {
    await ev('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
    writeFileSync(join(__dirname, '..', 'dist', `ef-${name}.png`), (await wc.capturePage()).toPNG())
  }
  const ready = () => until(`window.StarDraw && document.querySelector('.app.is-ready') && app.dataset.skin==='endfield'
    && document.querySelectorAll('.name-text').length===22 && !document.querySelector('[data-endfield-loader]')
    && terminalStartup.hidden && !app.inert && getComputedStyle(wheelZone).opacity==='1' && statEnabled.textContent==='48'`)
  const change = async (selector, value) => ev(`(() => {const field=document.querySelector(${JSON.stringify(selector)});
    field[field.type==='checkbox'?'checked':'value']=${JSON.stringify(value)};field.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  const option = (key,value) => change(`[data-ef="${key}"]`,value)
  const touch = async selector => {
    const point = await ev(`(()=>{const r=document.querySelector('${selector}').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
    await wc.debugger.sendCommand('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]})
    await wc.debugger.sendCommand('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  }
  const bitmap = () => ev(`(()=>{
    const sample=new OffscreenCanvas(240,210);
    const ctx=sample.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(endfieldContour,0,0,240,210);
    const pixels=ctx.getImageData(0,0,240,210).data;
    let n=0;for(let i=3;i<pixels.length;i+=4)n+=pixels[i];return n;
  })()`)
  const verifyCaption = async expected => {
    const selector = '[data-endfield-thunder-footer]'
    assert.equal(await ev(`document.querySelector('${selector}').textContent`), expected)
    const send = (method, params) => wc.debugger.sendCommand(method, params)
    const { root } = await send('DOM.getDocument')
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector })
    const { fonts } = await send('CSS.getPlatformFontsForNode', { nodeId })
    assert.ok(fonts.some(font => font.isCustomFont && font.glyphCount > 0), JSON.stringify(fonts))
    console.log(`Sarkaz caption ${expected}:`, fonts.map(font => font.familyName).join(', '))
  }
  await until(`document.querySelector('[data-endfield-loader-pct]')?.textContent`)
  await wait(390)
  await shot('boot')
  await ready()
  wc.debugger.attach('1.3')
  const contourWorkers = new Set()
  wc.debugger.on('message', (_event, method, params) => {
    if (method === 'Target.attachedToTarget' && params.targetInfo.type === 'worker') contourWorkers.add(params.sessionId)
    if (method === 'Target.detachedFromTarget') contourWorkers.delete(params.sessionId)
  })
  await wc.debugger.sendCommand('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true })
  await wc.debugger.sendCommand('DOM.enable')
  await wc.debugger.sendCommand('CSS.enable')
  await wc.debugger.sendCommand('Emulation.setTouchEmulationEnabled', {enabled:true,maxTouchPoints:5})
  await wait(400)
  const first=await bitmap()
  await wait(550)
  assert.ok(first>0 && first!==await bitmap(), 'autonomous contours')
  assert.ok(contourWorkers.size > 0, 'contour worker active')
  const colors = () => ev(`({base:getComputedStyle(app).backgroundColor, panel:getComputedStyle(hub).backgroundColor,
    ink:getComputedStyle(document.querySelector('.side-heading')).color, button:getComputedStyle(startBtn).backgroundColor,
    winner:getComputedStyle(hubName).color, dark:app.hasAttribute('data-ef-dark')})`)
  const ink = 'rgb(16, 17, 16)', yellow = 'rgb(255, 245, 0)'
  const darkPanel = 'rgb(24, 26, 24)', white = 'rgb(245, 245, 240)'
  assert.deepEqual(await colors(), {base:ink, panel:darkPanel, ink:white, button:yellow, winner:white, dark:true})
  await shot('default')
  await touch('#startBtn')
  await until('StarDraw.getState().spinning')
  await wait(950)
  await shot('spin')
  await touch('#startBtn')
  await until(`!StarDraw.getState().spinning && document.querySelector('[data-endfield-thunder-word]')`)
  assert.ok(await ev(`StarDraw.verifyLast().ok && StarDraw.getState().winner.name === document.querySelector('[data-endfield-thunder-word]').textContent`))
  await wait(500)
  await verifyCaption('WINNER')
  await shot('winner')
  await touch('[data-endfield-thunder]')
  await until(`!document.querySelector('[data-endfield-thunder]')`)
  assert.ok(await ev('!StarDraw.getState().spinning && StarDraw.getState().remaining===47'))
  assert.equal(await ev('recordCountSide.textContent'), '1 条')
  assert.equal((await colors()).panel,darkPanel)
  assert.equal((await colors()).winner,yellow)
  await ev(`EndfieldSequence.reveal('Demo-42')`)
  await wait(400)
  await verifyCaption('DEMO 42')
  await ev('EndfieldSequence.stop()')
  await shot('result')
  await option('dark',false)
  await wait(400)
  assert.equal((await colors()).base,'rgb(232, 232, 226)')
  assert.equal((await colors()).winner,'rgb(107, 93, 0)')
  await shot('light')
  await option('palette','wuling')
  await wait(400)
  assert.equal((await colors()).base,'rgb(232, 232, 226)')
  assert.equal((await colors()).winner,'rgb(0, 106, 106)')
  await shot('wuling')
  await option('contour','static')
  await wait(350) // Let the last requested bitmap arrive before comparing the static canvas.
  const still=await bitmap()
  await wait(410)
  assert.equal(still,await bitmap())
  await option('contour','off')
  assert.ok(await ev('endfieldContour.hidden && endfieldContour.width===0'))
  await wait(200)
  assert.equal(contourWorkers.size, 0, 'contour worker disposed')
  await option('contour','animated')
  for (const [name,color] of Object.entries({wuling:'#14d0d0',ember:'#ff3b2e',abyss:'#7d6fff',valley:'#fff500',foundation:'#4b93ff'})) {
    await option('palette',name)
    assert.equal(await ev(`getComputedStyle(app).getPropertyValue('--edge-accent').trim()`),color)
  }
  await option('fps',60)
  await option('speed',4)
  await option('dark',true)
  await option('rounded',true)
  await option('boot',false)
  await wait(350)
  await shot('dark')
  await touch('#statsBtn')
  await wait(450)
  await shot('stats')
  await touch('#statsClose')
  await wait(350)
  await touch('#resetBtn')
  await until(`modalMask.classList.contains('is-visible') && getComputedStyle(modalTitle).opacity==='1' && modalConfirm.offsetWidth>0`)
  await wait(320)
  await shot('confirm')
  await touch('#modalCancel')
  await wait(380)
  for (const [w,h] of [[1024,700],[520,730]]) {
    win.setContentSize(w,h)
    await wait(600)
    await shot(String(w))
    assert.ok(await ev('startBtn.getBoundingClientRect().bottom<=innerHeight && wheelZone.getBoundingClientRect().right<innerWidth'))
  }
  win.setContentSize(1380,820)
  await wait(550)
  await change('#skinSelect','terminal')
  await until('terminalStartup.hidden && !app.inert')
  assert.ok(await ev(`endfieldContour.width===0 && document.querySelectorAll('.terminal-particle').length===96`))
  await change('#skinSelect','starorbit')
  assert.ok(await ev(`document.querySelector('.terminal-terrain').hidden && getComputedStyle(endfieldOptions).display==='none'`))
  await change('#skinSelect','endfield')
  await until(`lottery.loadState().then(s=>s.settings.skin==='endfield' && s.settings.endfield.dark && !s.settings.endfield.boot)`)
  await new Promise(done=>{wc.once('did-finish-load',done);wc.reload()})
  await ready()
  assert.ok(await ev(`app.dataset.efPalette==='foundation' && app.hasAttribute('data-ef-dark') && app.hasAttribute('data-ef-rounded') && document.querySelector('[data-ef="fps"]').value==='60'`))
  // Inspect only the layout of a copy of the appearance controls in the test window.
  await ev(`(() => {
    const fixture=document.createElement('div');fixture.id='appearanceFixture';fixture.className='console-card';
    fixture.style.cssText='z-index:999;transform:translate(-50%,-50%)';
    const pane=document.querySelector('[data-pane="appearance"]');
    const copy=pane.cloneNode(true);
    copy.querySelectorAll('select').forEach((select,i)=>{ select.value=pane.querySelectorAll('select')[i].value });
    copy.classList.add('is-on'); fixture.append(copy);app.append(fixture);
  })()`)
  await wait(400)
  await shot('options')
  assert.ok(await ev(`Array.from(appearanceFixture.querySelectorAll('.ef-fields label')).every(el=>el.scrollWidth<=el.clientWidth+1)`))
  await ev('appearanceFixture.remove()')
  await option('thunder',false)
  await ev('StarDraw.start()')
  await until('StarDraw.getState().spinning')
  await wait(650)
  await ev('StarDraw.stop(true)')
  await until('!StarDraw.getState().spinning && !!StarDraw.getState().winner')
  assert.ok(await ev(`StarDraw.verifyLast().ok && !document.querySelector('[data-endfield-thunder]')`))
  await option('thunder',true)
  await change('#celebrateCheck',true)
  await change('#promaxCheck',true)
  await ev('StarDraw.start()')
  await until('StarDraw.getState().spinning')
  await wait(700)
  await ev('StarDraw.stop()')
  await until('StarDraw.getState().slowing')
  wc.sendInputEvent({type:'keyDown',keyCode:'Escape'})
  wc.sendInputEvent({type:'keyUp',keyCode:'Escape'})
  await until('celebration.open && !StarDraw.getState().spinning')
  assert.ok(await ev(`StarDraw.verifyLast().ok && !document.querySelector('[data-endfield-thunder]') && celebrationName.textContent===StarDraw.getState().winner.name`))
  console.log('PASS: touch draw, reveal and dismissal, contours, palettes, sizing, skin switching, persistence, skip, ProMax and celebration')
  wc.debugger.detach()
}
app.once('browser-window-created', (_,win) => {
  // A covered test window must keep painting through startup and page reload.
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => verify(win).then(() => {
    clearTimeout(timeout)
    app.exit(0)
  }, error => { console.error(error); app.exit(1) }))
})
require('../dist/main/main.cjs')
