import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { parseXlsx } from '../src/app/xlsx-lite.ts'

/**
 * 构造一个最小 xlsx（zip 格式）用于测试。
 * 用 node:zlib 的 deflateRawSync 生成 deflate-raw 数据，
 * 与 xlsx 内部的压缩方式一致。
 */
function buildZip(files: Record<string, string>): ArrayBuffer {
  const encoder = new TextEncoder()
  const chunks: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0

  for (const [name, content] of Object.entries(files)) {
    const nameBytes = encoder.encode(name)
    const raw = encoder.encode(content)
    const compressed = new Uint8Array(deflateRawSync(raw))

    // local file header
    const lh = new Uint8Array(30 + nameBytes.length)
    const lv = new DataView(lh.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)          // version needed
    lv.setUint16(6, 0, true)           // flags
    lv.setUint16(8, 8, true)           // method = deflate
    lv.setUint16(10, 0, true)          // time
    lv.setUint16(12, 0, true)          // date
    lv.setUint32(14, crc32(raw), true) // crc32
    lv.setUint32(18, compressed.length, true)
    lv.setUint32(22, raw.length, true)
    lv.setUint16(26, nameBytes.length, true)
    lv.setUint16(28, 0, true)
    lh.set(nameBytes, 30)

    chunks.push(lh, compressed)

    // central directory entry
    const cd = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(cd.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0, true)
    cv.setUint16(10, 8, true)
    cv.setUint16(12, 0, true)
    cv.setUint16(14, 0, true)
    cv.setUint32(16, crc32(raw), true)
    cv.setUint32(20, compressed.length, true)
    cv.setUint32(24, raw.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint32(42, offset, true)
    cd.set(nameBytes, 46)
    central.push(cd)

    offset += lh.length + compressed.length
  }

  const cdStart = offset
  let cdSize = 0
  for (const c of central) { chunks.push(c); cdSize += c.length }

  // EOCD
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, Object.keys(files).length, true)
  ev.setUint16(10, Object.keys(files).length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, cdStart, true)
  chunks.push(eocd)

  const total = chunks.reduce((a, c) => a + c.length, 0)
  const out = new Uint8Array(total)
  let p = 0
  for (const c of chunks) { out.set(c, p); p += c.length }
  return out.buffer
}

/** CRC32（zip 要求） */
function crc32(buf: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i]!
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function makeXlsx(sheetXml: string, sharedXml?: string): ArrayBuffer {
  const files: Record<string, string> = {
    '[Content_Types].xml': '<?xml version="1.0"?><Types/>',
    'xl/worksheets/sheet1.xml': sheetXml,
  }
  if (sharedXml) files['xl/sharedStrings.xml'] = sharedXml
  return buildZip(files)
}

test('parseXlsx：共享字符串单元格', async () => {
  const shared = `<?xml version="1.0"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <si><t>张三</t></si>
  <si><t>李四</t></si>
  <si><t>王五</t></si>
</sst>`
  const sheet = `<?xml version="1.0"?>
<worksheet><sheetData>
  <row r="1"><c r="A1" t="s"><v>0</v></c></row>
  <row r="2"><c r="A2" t="s"><v>1</v></c></row>
  <row r="3"><c r="A3" t="s"><v>2</v></c></row>
</sheetData></worksheet>`

  const rows = await parseXlsx(makeXlsx(sheet, shared))
  assert.equal(rows.length, 3)
  assert.deepEqual(rows[0], ['张三'])
  assert.deepEqual(rows[2], ['王五'])
})

test('parseXlsx：内联字符串', async () => {
  const sheet = `<?xml version="1.0"?>
<worksheet><sheetData>
  <row r="1"><c r="A1" t="inlineStr"><is><t>甲</t></is></c></row>
  <row r="2"><c r="A2" t="inlineStr"><is><t>乙</t></is></c></row>
</sheetData></worksheet>`

  const rows = await parseXlsx(makeXlsx(sheet))
  assert.deepEqual(rows.map((r) => r[0]), ['甲', '乙'])
})

test('parseXlsx：数字单元格', async () => {
  const sheet = `<?xml version="1.0"?>
<worksheet><sheetData>
  <row r="1"><c r="A1"><v>100</v></c></row>
  <row r="2"><c r="A2"><v>3.14</v></c></row>
</sheetData></worksheet>`

  const rows = await parseXlsx(makeXlsx(sheet))
  assert.deepEqual(rows.map((r) => r[0]), ['100', '3.14'])
})

test('parseXlsx：多列（B 列有值，A 列空）', async () => {
  const shared = `<sst><si><t>甲</t></si><si><t>乙</t></si></sst>`
  const sheet = `<?xml version="1.0"?>
<worksheet><sheetData>
  <row r="1"><c r="B1" t="s"><v>0</v></c></row>
  <row r="2"><c r="B2" t="s"><v>1</v></c></row>
</sheetData></worksheet>`

  const rows = await parseXlsx(makeXlsx(sheet, shared))
  assert.equal(rows[0]![0], '')   // A 列空
  assert.equal(rows[0]![1], '甲') // B 列有值
})

test('parseXlsx：空行被跳过', async () => {
  const shared = `<sst><si><t>甲</t></si></sst>`
  const sheet = `<?xml version="1.0"?>
<worksheet><sheetData>
  <row r="1"><c r="A1" t="s"><v>0</v></c></row>
  <row r="2"></row>
  <row r="3"><c r="A3" t="s"><v>0</v></c></row>
</sheetData></worksheet>`

  const rows = await parseXlsx(makeXlsx(sheet, shared))
  assert.equal(rows.length, 2)
})

test('parseXlsx：XML 实体解码（&amp; &lt;）', async () => {
  const shared = `<sst><si><t>A&amp;B</t></si><si><t>x&lt;y</t></si></sst>`
  const sheet = `<?xml version="1.0"?>
<worksheet><sheetData>
  <row r="1"><c r="A1" t="s"><v>0</v></c></row>
  <row r="2"><c r="A2" t="s"><v>1</v></c></row>
</sheetData></worksheet>`

  const rows = await parseXlsx(makeXlsx(sheet, shared))
  assert.equal(rows[0]![0], 'A&B')
  assert.equal(rows[1]![0], 'x<y')
})

test('parseXlsx：富文本分片拼接', async () => {
  const shared = `<sst><si><r><t>张</t></r><r><t>三</t></r></si></sst>`
  const sheet = `<?xml version="1.0"?>
<worksheet><sheetData>
  <row r="1"><c r="A1" t="s"><v>0</v></c></row>
</sheetData></worksheet>`

  const rows = await parseXlsx(makeXlsx(sheet, shared))
  assert.equal(rows[0]![0], '张三')
})

test('parseXlsx：非 zip 文件报错', async () => {
  const bad = new TextEncoder().encode('not a zip file at all').buffer
  await assert.rejects(() => parseXlsx(bad), /不是有效的 zip/)
})

test('parseXlsx：缺少工作表报错', async () => {
  const zip = buildZip({ 'docProps/app.xml': '<Properties/>' })
  await assert.rejects(() => parseXlsx(zip), /找不到工作表/)
})

test('parseXlsx：AA 列（多字母列名）', async () => {
  const shared = `<sst><si><t>甲</t></si></sst>`
  const sheet = `<?xml version="1.0"?>
<worksheet><sheetData>
  <row r="1"><c r="AA1" t="s"><v>0</v></c></row>
</sheetData></worksheet>`

  const rows = await parseXlsx(makeXlsx(sheet, shared))
  assert.equal(rows[0]!.length, 27) // AA = index 26 → 27 个元素
  assert.equal(rows[0]![26], '甲')
})
