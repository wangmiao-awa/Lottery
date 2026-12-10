/**
 * M4 验收：口令门 → 五面板操作 → 两阶段持久化对账。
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
  const ev = async (e) => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value }
  const shot = async (n) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`dist/${n}.png`, Buffer.from(r.data, 'base64')) }

  // 1. 注入 48 人名单
  const ROSTER = ['演示甲','演示乙','演示丙','演示丁','演示戊','演示己','演示庚','演示辛','演示壬','演示癸','示范一','示范二','范本甲','范本乙','样例一','样例二','例一','例二','例三','例四','测试甲','测试乙','测试丙','测试丁','验证甲','验证乙','验证丙','验证丁','名单一','名单二','名单三','名单四','名单五','名单六','名单七','名单八','名单九','名单十','样本A','样本B','样本C','样本D','样本E','样本F','样本G','样本H','样本I','样本J']
  await ev(`(function(){
    var people = ${JSON.stringify(ROSTER)}.map(function(n,i){
      return { id:'p'+String(i).padStart(3,'0'), name:n, weight:1, enabled:true, drawnInEpoch:null, windowDrawn:false, totalDrawn:0, lastDrawnAt:null };
    });
    window.setRoster(people,'window',0);
    window.StarDraw.setRoster(people);
  })()`)

  // 2. 打开控制台 → 口令门
  await ev(`document.getElementById('consoleBtn').click()`)
  await sleep(600)
  await shot('m4-gate')
  const gateInfo = await ev(`({
    visible: document.getElementById('gatePane').style.display !== 'none',
    runCode: document.getElementById('gateRunCode').textContent
  })`)
  console.log('1. 口令门:', JSON.stringify(gateInfo))
  const rc = gateInfo.runCode.replace('1.0.', '')
  const passcode = (Number(rc[2]) * 10 + Number(rc[3]) + 7) % 100
  console.log('   运行码', rc, '→ 计算口令', passcode)

  // 3. 错误口令 ×2 → 剩余次数提示
  await ev(`document.getElementById('gateInput').value='00'; document.getElementById('gateSubmit').click()`)
  await ev(`document.getElementById('gateInput').value='00'; document.getElementById('gateSubmit').click()`)
  const wrongMsg = await ev(`document.getElementById('gateMsg').textContent`)
  console.log('2. 两次错误:', JSON.stringify(wrongMsg))

  // 4. 正确口令 → 解锁
  await ev(`document.getElementById('gateInput').value='${passcode}'; document.getElementById('gateSubmit').click()`)
  await sleep(500)
  await shot('m4-panels')
  console.log('3. 解锁:', JSON.stringify(await ev(`({
    panelsVisible: document.getElementById('panelsPane').style.display !== 'none',
    peopleCount: document.getElementById('peopleCount').textContent,
    modeState: document.getElementById('modeState').textContent
  })`)))

  // 5. 权重面板：设置 3 人不同权重并应用
  await ev(`(function(){
    var inputs = document.querySelectorAll('.weight-input');
    inputs[0].value = 100; inputs[1].value = 50; inputs[2].value = 1;
    document.getElementById('weightSaveBtn').click();
  })()`)
  const weightProb = await ev(`Array.from(document.querySelectorAll('.weight-row')).slice(0,3).map(function(r){
    return { name: r.querySelector('.weight-name').textContent, prob: r.querySelector('.weight-prob').textContent };
  })`)
  console.log('4. 权重应用后概率:', JSON.stringify(weightProb))

  // 6. 模式切 permanent 并应用
  await ev(`document.querySelector('input[name="domainMode"][value="permanent"]').checked = true; document.getElementById('modeApplyBtn').click()`)
  console.log('5. 模式:', JSON.stringify(await ev(`({ state: document.getElementById('modeState').textContent, mode: window.StarDraw.getState().mode })`)))

  // 7. 抽一次（验证两阶段提交 + 记录面板）
  await ev(`document.getElementById('consoleClose').click()`)
  await sleep(300)
  await ev(`document.getElementById('startBtn').click()`)
  await sleep(1200)
  await ev(`document.getElementById('startBtn').click()`)
  await sleep(5200)
  const drawResult = await ev(`({
    winner: window.StarDraw.getState().winner,
    records: window.StarDraw.getRecords().length,
    verify: (function(){ var v = window.StarDraw.verifyLast(); return { ok: v.ok, recompute: v.recomputedChosenId }; })(),
    ipcCalls: window.__ipcSaves || 'no-probe'
  })`)
  console.log('6. 抽取结果:', JSON.stringify(drawResult))

  // 8. 记录面板渲染 + 验证按钮
  await ev(`document.getElementById('consoleBtn').click()`)
  await sleep(500)
  await ev(`(function(){ var tabs = document.querySelectorAll('.tab'); for (var i=0;i<tabs.length;i++) if (tabs[i].getAttribute('data-tab')==='records') tabs[i].click(); })()`)
  await ev(`document.getElementById('verifyBtn').click()`)
  await sleep(300)
  await shot('m4-records')
  console.log('7. 记录面板:', JSON.stringify(await ev(`({
    count: document.getElementById('recordCount').textContent,
    view: document.getElementById('recordView').textContent.slice(0, 180),
    msg: document.getElementById('recordMsg').textContent
  })`)))

  // 9. 持久化对账：loadState 返回的记录数
  const persisted = await ev(`window.lottery.loadState().then(function(s){ return { pending: s.pendingCount, historyDir: s.paths.historyDir }; })`)
  console.log('8. 主进程状态:', JSON.stringify(persisted))
  ws.close()
}
main().catch((e) => { console.error('FAIL', e.message); process.exit(1) })
