/**
 * 渲染验证：通过 CDP 驱动，截图各阶段。
 * 用法：先以 --remote-debugging-port=9222 启动 Electron，再运行本脚本。
 */

const CDP = 'http://127.0.0.1:9222'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const fs = await import('node:fs')
  const targets = await (await fetch(`${CDP}/json`)).json()
  const page = targets.find((x) => x.type === 'page')
  if (!page) throw new Error('未找到 page target（Electron 未以调试端口启动？）')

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
  await send('Page.enable')

  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', {
      expression: expr,
      returnByValue: true,
      awaitPromise: true,
    })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description)
    return r.result.value
  }
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' })
    fs.writeFileSync(`dist/${name}.png`, Buffer.from(r.data, 'base64'))
  }

  await sleep(600)
  await shot('x-idle')
  console.log('idle:', await ev(`document.getElementById('hud').textContent`))

  await ev(`document.getElementById('btn').click()`)
  await sleep(1200)
  await shot('x-spin')
  console.log('spin:', await ev(`document.getElementById('hud').textContent`))

  // 连续抓两帧，验证乱码在跳
  await sleep(120)
  await shot('x-spin2')

  await ev(`document.getElementById('btn').click()`)
  await sleep(9000)
  console.log('result:', await ev(`document.getElementById('status').textContent`))
  await shot('x-result')

  ws.close()
}

main().catch((e) => {
  console.error('FAIL', e.message)
  process.exit(1)
})
