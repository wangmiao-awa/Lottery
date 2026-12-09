const CDP='http://127.0.0.1:9222'
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms))
const fs=await import('node:fs')
async function main(){
  const res=await fetch(`${CDP}/json`);const t=(await res.json()).find(x=>x.type==='page')
  const ws=new WebSocket(t.webSocketDebuggerUrl)
  await new Promise((r,j)=>{ws.addEventListener('open',r);ws.addEventListener('error',j)})
  let id=0;const pend=new Map()
  ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id&&pend.has(m.id)){const{res,rej}=pend.get(m.id);pend.delete(m.id);m.error?rej(new Error(JSON.stringify(m.error))):res(m.result)}})
  const send=(m2,p={})=>new Promise((res,rej)=>{const i=++id;pend.set(i,{res,rej});ws.send(JSON.stringify({id:i,method:m2,params:p}))})
  await send('Runtime.enable');await send('Page.enable')
  const ev=async(e)=>{const r=await send('Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true});return r.result.value}
  const shot=async(n)=>{const r=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`dist/${n}.png`,Buffer.from(r.data,'base64'))}

  await shot('v0-idle')
  await ev(`document.getElementById('btn').click()`)
  await sleep(1100); await shot('v1-spinning')
  console.log('spin hud:', await ev(`document.getElementById('hud').textContent`))
  await ev(`document.getElementById('btn').click()`)
  await sleep(2500); await shot('v2-decel')
  console.log('decel hud:', await ev(`document.getElementById('hud').textContent`))
  await sleep(6500)
  const r=await ev(`({st:document.getElementById('status').textContent,vis:document.getElementById('result').style.display,name:document.getElementById('resultName').textContent})`)
  console.log('result:', JSON.stringify(r))
  await shot('v3-result')
  ws.close()
}
main().catch(e=>{console.error('FAIL',e.message);process.exit(1)})