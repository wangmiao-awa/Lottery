// 编码规范：ps1/bat → UTF-8 BOM + CRLF（PowerShell 5.1 / cmd 对无 BOM 或 LF 敏感）
import fs from 'node:fs'

const files = ['start-lottery.ps1', '启动抽奖.bat']
for (const f of files) {
  let t = fs.readFileSync(f, 'utf8')
  // 去掉可能存在的旧 BOM，统一 LF → CRLF，再写 BOM
  t = t.replace(/^\uFEFF/, '')
  t = t.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n')
  // UTF-8 BOM
  fs.writeFileSync(f, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(t, 'utf8')]))
  const buf = fs.readFileSync(f)
  console.log(
    f,
    '| BOM:', buf[0] === 0xef ? 'OK' : 'MISS',
    '| CRLF:', buf.includes(Buffer.from([0x0d, 0x0a])) ? 'OK' : 'MISS',
    '| 孤立LF:', buf.includes(Buffer.from([0x0a, 0x0d])) || /\n[^\r]/.test(buf.toString('utf8')) ? 'WARN' : '无',
    '|', buf.length, 'bytes',
  )
}
