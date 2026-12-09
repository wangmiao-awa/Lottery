/**
 * 音频引擎验证：通过 CDP 检查 AudioContext 状态与实际调度。
 */

const CDP = 'http://127.0.0.1:9222'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const targets = await (await fetch(`${CDP}/json`)).json()
  const page = targets.find((x) => x.type === 'page')
  if (!page) throw new Error('未找到 page')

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

  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', {
      expression: expr,
      returnByValue: true,
      awaitPromise: true,
    })
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description ?? 'eval failed')
    }
    return r.result.value
  }

  // 1. 检查页面是否支持 Web Audio
  console.log('1. Web Audio 支持')
  console.log('  ', JSON.stringify(await ev(`({
    hasAudioContext: typeof AudioContext !== 'undefined',
    sampleRate: (new AudioContext()).sampleRate
  })`)))

  // 2. 点击开始（触发解锁）
  console.log('\n2. 点击开始（解锁 AudioContext）')
  await ev(`document.getElementById('btn').click()`)
  await sleep(800)
  console.log('  HUD:', await ev(`document.getElementById('hud').textContent`))

  // 3. 停止 → 减速音频
  console.log('\n3. 点击停止（启动 tick 调度）')
  await ev(`document.getElementById('btn').click()`)
  await sleep(500)
  console.log('  HUD:', await ev(`document.getElementById('hud').textContent`))

  // 4. 观察调度进程
  console.log('\n4. 减速过程')
  for (let i = 0; i < 6; i++) {
    await sleep(1200)
    const s = await ev(`({
      hud: document.getElementById('hud').textContent,
      status: document.getElementById('status').textContent
    })`)
    console.log(`  ${((i + 1) * 1.2).toFixed(1)}s: ${s.status}  ${s.hud}`)
  }

  // 5. 最终状态
  console.log('\n5. 结果')
  console.log('  ', JSON.stringify(await ev(`({
    status: document.getElementById('status').textContent,
    name: document.getElementById('resultName').textContent
  })`)))

  ws.close()
}

main().catch((e) => {
  console.error('FAIL', e.message)
  process.exit(1)
})
