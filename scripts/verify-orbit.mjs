/**
 * 完整验收：48 人名单 → 旋转乱码 → 停止 → 领域层验证 → 音频节点对账。
 */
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
  const ev = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result.value
  const shot = async (n) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`dist/${n}.png`, Buffer.from(r.data, 'base64')) }

  // 注入 48 人（原参考方案的班级名单，作为 domainPeople）
  const ROSTER = ['演示甲','演示乙','演示丙','演示丁','演示戊','演示己','演示庚','演示辛','演示壬','演示癸','示范一','示范二','范本甲','范本乙','样例一','样例二','例一','例二','例三','例四','测试甲','测试乙','测试丙','测试丁','验证甲','验证乙','验证丙','验证丁','名单一','名单二','名单三','名单四','名单五','名单六','名单七','名单八','名单九','名单十','样本A','样本B','样本C','样本D','样本E','样本F','样本G','样本H','样本I','样本J']
  await ev(`(function(){
    var names = ${JSON.stringify(ROSTER)};
    var people = names.map(function(n, i){
      return { id: 'p'+String(i).padStart(3,'0'), name: n, weight: 1, enabled: true,
               drawnInEpoch: null, windowDrawn: false, totalDrawn: 0, lastDrawnAt: null };
    });
    window.setRoster(people, 'window', 0);
    window.StarDraw.setRoster(people);
    return window.StarDraw.getState().remaining;
  })()`)
  console.log('roster 注入完成，剩余:', await ev(`window.StarDraw.getState().remaining`))

  await sleep(500)
  await shot('x-idle48')

  // 音频探针
  await ev(`
    window.__probe = { buf: 0, osc: 0, gain: 0, filter: 0 };
    const P = window.__probe;
    const AC = AudioContext.prototype;
    AC.createBufferSource = (o => function(){ P.buf++; return o.call(this) })(AC.createBufferSource);
    AC.createOscillator = (o => function(){ P.osc++; return o.call(this) })(AC.createOscillator);
    AC.createGain = (o => function(){ P.gain++; return o.call(this) })(AC.createGain);
    AC.createBiquadFilter = (o => function(){ P.filter++; return o.call(this) })(AC.createBiquadFilter);
    'ok'
  `)

  // 开始（window 模式）→ 乱码
  await ev(`document.getElementById('startBtn').click()`)
  await sleep(1400)
  await shot('x-spin48')
  console.log('spin 乱码样本:', JSON.stringify(await ev(`Array.from(document.querySelectorAll('.name-text')).slice(0,6).map(e=>e.textContent)`)))
  const probeAt = await ev(`window.__probe`)
  console.log('spin 末 probe:', JSON.stringify(probeAt))

  // 停止 → 3s 减速
  await ev(`document.getElementById('startBtn').click()`)
  await sleep(1500)
  const midProbe = await ev(`window.__probe`)
  console.log('decel 中点 probe:', JSON.stringify(midProbe))
  await sleep(2600)
  await shot('x-result48')

  const r = await ev(`({
    winner: window.StarDraw.getState().winner,
    mode: window.StarDraw.getState().mode,
    remaining: window.StarDraw.getState().remaining,
    probe: window.__probe,
    verify: (function(){ var v = window.StarDraw.verifyLast(); return { ok: v.ok, n: v.checks.length, recompute: v.recomputedChosenId }; })(),
    hubName: document.getElementById('hubName').textContent,
    winnerLabel: (function(){ var w = document.querySelector('.name.is-winner .name-text'); return w ? w.textContent : null; })()
  })`)
  console.log('result:', JSON.stringify(r))

  // 指针指向的名字 = winner？（结果先行的落点验证）
  const ptr = await ev(`(function(){
    var w = document.querySelector('.name.is-winner .name-text');
    var hub = document.getElementById('hubName');
    return { winnerLabel: w ? w.textContent : null, hub: hub.textContent, match: w && hub && w.textContent === hub.textContent };
  })()`)
  console.log('落点一致性:', JSON.stringify(ptr))
  ws.close()
}
main().catch((e) => { console.error('FAIL', e.message); process.exit(1) })
