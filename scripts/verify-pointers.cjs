/** Build first, then run electron scripts/verify-pointers.cjs. No real roster is loaded. */
const { app } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync, mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const root = mkdtempSync(join(tmpdir(), 'lottery-pointers-'))
app.setPath('userData', root)
process.env.LOTTERY_ROOT = root
const data = join(root, 'data')
mkdirSync(data)
const people = Array.from({ length: 48 }, (_, i) => ({
  id: `p${i}`, name: `示例${i + 1}`, weight: 1, enabled: true,
  windowDrawn: false, drawnInEpoch: null, totalDrawn: 0, lastDrawnAt: null,
}))
writeFileSync(join(data, 'roster.json'), JSON.stringify({ schema: 1, epoch: 0, people }))
writeFileSync(join(data, 'settings.json'), JSON.stringify({
  schema: 1, mode: 'window', skin: 'starorbit', muted: true, promax: true, drawCount: 3,
  brakeSeconds: 1, terminal: { boot: false }, endfield: { boot: false, thunder: false },
}))

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function verify(win) {
  const wc = win.webContents
  const ev = expression => wc.executeJavaScript(expression)
  const until = async expression => {
    const end = Date.now() + 14000
    while (Date.now() < end) {
      if (await ev(expression)) return
      await wait(30)
    }
    throw Error(`Timed out: ${expression}`)
  }
  const shot = async name => {
    await ev('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))')
    writeFileSync(join(__dirname, '..', 'dist', `pointer-${name}.png`), (await wc.capturePage()).toPNG())
  }
  const change = (id, value) => ev(`(()=>{const field=document.getElementById('${id}');
    field[field.type==='checkbox'?'checked':'value']=${JSON.stringify(value)};
    field.dispatchEvent(new Event('input'));field.dispatchEvent(new Event('change'))})()`)
  await until(`window.StarDraw && app.classList.contains('is-ready') && !app.inert && statEnabled.textContent==='48'
    && document.querySelectorAll('.name-text').length===22 && drawCountSlider.value==='3' && getComputedStyle(wheelZone).opacity==='1'`)
  await wait(1300)
  // Compare real screen positions rather than trusting the angles the renderer requested.
  await ev(`window.pointerTips = () => Array.from(wheelZone.querySelectorAll('.pointer-tip'))
    .filter(t => t.getClientRects().length && getComputedStyle(t).visibility!=='hidden')
    .map(t => {const r=t.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]});true`)
  assert.equal(await ev('pointerTips().length'), 3)
  await change('drawCountSlider', 2)
  assert.equal(await ev('pointerTips().length'), 2)
  await change('multiPointerCheck', false)
  assert.equal(await ev('pointerTips().length'), 1)
  await change('multiPointerCheck', true)
  assert.equal(await ev('pointerTips().length'), 2)
  await change('drawCountSlider', 3)
  await shot('idle')

  async function run(count, skip = false) {
    const initial = await ev(`(() => {
      const start=pointerTips(); const arms=Array.from(multiPointers.children);
      const trace=window.trace={frames:0,maxMove:0,changed:false,duplicate:false,pulse:false};
      function check(){
        const current=pointerTips(); trace.frames++;
        if(current.length!==start.length || !promaxPointer.hidden) trace.duplicate=true;
        if(arms.some((el,i)=>el!==multiPointers.children[i]))trace.changed=true;
        if(wheelZone.classList.contains('is-pointer-pulse')) trace.pulse=true;
        current.forEach(([x,y],i)=>{if(start[i])trace.maxMove=Math.max(trace.maxMove,Math.hypot(x-start[i][0],y-start[i][1]))});
        if(StarDraw.getState().spinning) requestAnimationFrame(check);
      }
      StarDraw.start(); requestAnimationFrame(check);return start.length;
    })()`)
    assert.equal(initial, count)
    await until('StarDraw.getState().canStop')
    await wait(550)
    if (skip) await shot('spin')
    if (skip) {
      await ev(`StarDraw.stop();document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`)
    } else {
      await ev('StarDraw.stop()')
      await until('StarDraw.getState().slowing')
    }
    await until('!StarDraw.getState().spinning')
    await wait(350)
    const result = await ev(`(() => {
      const batch=StarDraw.getLastBatch();const center=wheelZone.getBoundingClientRect();
      const angle=(x,y)=>Math.atan2(y-center.y-center.height/2,x-center.x-center.width/2);
      const names=Array.from(nameRing.querySelectorAll('.name'),el=>{
        const r=el.getBoundingClientRect();return {name:el.textContent,angle:angle(r.x+r.width/2,r.y+r.height/2),
          winner:el.classList.contains('is-winner'),visible:parseFloat(getComputedStyle(el).opacity)>.9}
      });
      const under=pointerTips().map(([x,y])=>{
        const at=angle(x,y);const score=el=>Math.cos(el.angle-at);
        return names.reduce((best,el)=>score(el)>score(best)?el:best);
      });
      return { ...trace, variant:StarDraw.getState().lastTiming.promaxVariant, verified:batch.every(b=>b.verify.ok),
        unique:new Set(names.map(n=>n.name)).size===names.length,winners:batch.map(b=>b.name),under };
    })()`)
    assert.equal(result.duplicate,false)
    assert.equal(result.changed,false)
    assert.ok(result.maxMove < 0.5, JSON.stringify(result))
    assert.ok(result.verified && result.unique && result.under.every(n=>n.winner && n.visible))
    assert.deepEqual(result.under.map(n=>n.name),result.winners)
    if (!skip && result.variant==='pointer') {
      assert.ok(result.pulse)
      await shot('special')
    }
    console.log(`${count} pointers, ${result.variant}, ${result.frames} frames, movement ${result.maxMove.toFixed(2)}px, ${result.winners.join(' / ')}`)
    return result.variant
  }

  await run(3, true)
  for (const skin of ['starorbit', 'terminal', 'endfield']) {
    await change('skinSelect',skin)
    await wait(1400)
    const seen = new Set()
    for (let i=0;i<7;i++) {
      const count = skin==='terminal' ? 2 : 3
      await change('drawCountSlider',count)
      seen.add(await run(count))
    }
    assert.equal(seen.size,7)
    console.log(skin, 'all variants passed')
    await ev('StarDraw.reset()')
  }
  await change('promaxCheck',false)
  for (const n of [12, 7, 3, 2]) {
    await ev(`StarDraw.setRoster(${JSON.stringify(people.slice(0,n))})`)
    await run(Math.min(3,n))
  }
  await ev(`StarDraw.setRoster(${JSON.stringify(people.slice(0, 8))})`)
  await run(3)
  await run(3)
  assert.equal(await ev('StarDraw.getState().remaining'),2)
  await change('drawCountSlider',1)
  assert.equal(await ev('pointerTips().length'),1)
  await change('drawCountSlider',3)
  await run(2)
  await ev('StarDraw.reset()')
  assert.equal(await ev('pointerTips().length'),3)
  await change('drawCountSlider',1)
  await change('promaxCheck',true)
  for (let i=0; i<7; i++) {
    await ev('StarDraw.start()')
    await until('StarDraw.getState().canStop')
    await wait(300)
    await ev('StarDraw.stop()')
    await until('!StarDraw.getState().spinning')
    if (await ev(`StarDraw.getState().lastTiming.promaxVariant==='pointer'`)) break
  }
  assert.ok(await ev(`!promaxPointer.hidden && pointerTips().length===1 && StarDraw.verifyLast().ok`))
  await change('drawCountSlider',3)
  assert.ok(await ev(`promaxPointer.hidden && pointerTips().length===Math.min(3,StarDraw.getState().remaining)`))
  console.log('PASS: short pool, reset and single special pointer to multi transition')
}
app.once('browser-window-created',(_,win)=>{
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load',()=>verify(win).then(()=>app.exit(0),error=>{console.error(error);app.exit(1)}))
})
setTimeout(()=>{console.error('Pointer verification timed out');app.exit(1)},180000)
require('../dist/main/main.cjs')
