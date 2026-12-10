/**
 * 极简 xlsx 解析器（零依赖，约 200 行）。
 *
 * 替代 245 KB 的 xlsx.mini.min.js —— 我们只需要「从表格里读出一列人名」，
 * 不需要公式、样式、多工作表、日期格式等全部功能。
 *
 * xlsx 本质是一个 zip，内含：
 *   xl/sharedStrings.xml        字符串池（单元格文本都存这里，用索引引用）
 *   xl/worksheets/sheet1.xml    单元格数据（<c r="A1" t="s"><v>0</v></c>）
 *
 * 解压用浏览器/Node 内置的 DecompressionStream('deflate-raw')，
 * 因此完全零依赖、零体积成本。
 *
 * 支持：
 *   · .xlsx（Office 2007+，zip + XML）
 *   · 字符串单元格（t="s" → sharedStrings 索引）
 *   · 内联字符串（t="inlineStr"）
 *   · 数字单元格（直接取 <v>）
 * 不支持（按需求也不需要）：
 *   · .xls（旧的二进制格式，需要完全不同的解析器）
 *   · 公式计算（只读缓存值 <v>）
 *   · 多工作表合并（取第一个）
 */

/** ZIP 中央目录条目 */
interface ZipEntry {
  name: string
  compressionMethod: number
  compressedSize: number
  uncompressedSize: number
  localHeaderOffset: number
}

/**
 * 解析 ZIP 中央目录，返回文件名 → 条目。
 *
 * 只读中央目录（EOCD → CD），不扫描每个 local header，
 * 这样即使有 data descriptor（流式写入）也能正确定位。
 */
function readZipDirectory(buf: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const entries = new Map<string, ZipEntry>()

  // 从尾部找 EOCD 签名 0x06054b50（最多回退 64KB，注释区）
  let eocd = -1
  const scanStart = Math.max(0, buf.length - 65558)
  for (let i = buf.length - 22; i >= scanStart; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('不是有效的 zip 文件（找不到 EOCD）')

  const entryCount = view.getUint16(eocd + 10, true)
  let offset = view.getUint32(eocd + 16, true)

  const decoder = new TextDecoder('utf-8')
  for (let i = 0; i < entryCount; i++) {
    if (view.getUint32(offset, true) !== 0x02014b50) break // 中央目录签名
    const method = view.getUint16(offset + 10, true)
    const compressedSize = view.getUint32(offset + 20, true)
    const uncompressedSize = view.getUint32(offset + 24, true)
    const nameLen = view.getUint16(offset + 28, true)
    const extraLen = view.getUint16(offset + 30, true)
    const commentLen = view.getUint16(offset + 32, true)
    const localOffset = view.getUint32(offset + 42, true)
    const name = decoder.decode(buf.subarray(offset + 46, offset + 46 + nameLen))

    entries.set(name, {
      name,
      compressionMethod: method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset: localOffset,
    })
    offset += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

/** 解压单个 zip 条目（deflate-raw / stored）。 */
async function readZipEntry(buf: Uint8Array, entry: ZipEntry): Promise<Uint8Array> {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const lh = entry.localHeaderOffset
  if (view.getUint32(lh, true) !== 0x04034b50) throw new Error('local header 损坏')

  // local header 的文件名/扩展区长度可能与中央目录不同，必须重新读
  const nameLen = view.getUint16(lh + 26, true)
  const extraLen = view.getUint16(lh + 28, true)
  const dataStart = lh + 30 + nameLen + extraLen
  const raw = buf.subarray(dataStart, dataStart + entry.compressedSize)

  if (entry.compressionMethod === 0) return raw // stored

  if (entry.compressionMethod === 8) {
    // deflate
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('当前环境不支持 DecompressionStream，无法解压 xlsx')
    }
    const ds = new DecompressionStream('deflate-raw')
    const stream = new Blob([raw as unknown as BlobPart]).stream().pipeThrough(ds)
    const out = new Uint8Array(await new Response(stream).arrayBuffer())
    return out
  }
  throw new Error(`不支持的压缩方式: ${entry.compressionMethod}`)
}

/** 从 XML 里抽取所有 <si> 或 <t> 文本（sharedStrings）。 */
function parseSharedStrings(xml: string): string[] {
  const out: string[] = []
  // <si> 里可能有多个 <t>（富文本分片），拼接
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g
  let m: RegExpExecArray | null
  while ((m = siRe.exec(xml)) !== null) {
    const inner = m[1] ?? ''
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g
    let t: RegExpExecArray | null
    let text = ''
    while ((t = tRe.exec(inner)) !== null) text += decodeXmlEntities(t[1] ?? '')
    out.push(text)
  }
  return out
}

/** XML 实体解码（人名里可能出现 &amp; 等）。 */
function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(Number.parseInt(h, 16)))
    .replace(/&amp;/g, '&')
}

/**
 * 解析工作表，返回二维字符串数组（行 × 列）。
 *
 * 单元格格式：<c r="B3" t="s"><v>12</v></c>
 *   r = 位置（列字母 + 行号），t = 类型（s=sharedString, inlineStr=内联, 缺省=数字）
 */
function parseSheet(xml: string, shared: string[]): string[][] {
  const rows: string[][] = []
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g
  let rm: RegExpExecArray | null

  while ((rm = rowRe.exec(xml)) !== null) {
    const rowXml = rm[1] ?? ''
    const cells: string[] = []
    const cellRe = /<c\b([^>]*)\/>|<c\b([^>]*)>([\s\S]*?)<\/c>/g
    let cm: RegExpExecArray | null

    while ((cm = cellRe.exec(rowXml)) !== null) {
      const attrs = cm[1] ?? cm[2] ?? ''
      const inner = cm[3] ?? ''

      // 列字母 → 索引（A=0, B=1, ... AA=26）
      const refMatch = /\br="([A-Z]+)\d+"/.exec(attrs)
      const colIdx = refMatch ? colLetterToIndex(refMatch[1]!) : cells.length

      const typeMatch = /\bt="([^"]+)"/.exec(attrs)
      const type = typeMatch ? typeMatch[1] : ''

      let value = ''
      if (type === 's') {
        // 共享字符串：<v>索引</v>
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner)
        if (v) {
          const idx = Number.parseInt(v[1] ?? '', 10)
          value = Number.isFinite(idx) ? (shared[idx] ?? '') : ''
        }
      } else if (type === 'inlineStr') {
        const t = /<t\b[^>]*>([\s\S]*?)<\/t>/.exec(inner)
        value = t ? decodeXmlEntities(t[1] ?? '') : ''
      } else {
        // 数字或布尔：直接取 <v>
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner)
        value = v ? decodeXmlEntities(v[1] ?? '') : ''
      }

      while (cells.length < colIdx) cells.push('')
      cells[colIdx] = value.trim()
    }

    // 跳过完全空行
    if (cells.some((c) => c !== '')) rows.push(cells)
  }
  return rows
}

/** 'A' → 0, 'Z' → 25, 'AA' → 26 */
function colLetterToIndex(letters: string): number {
  let n = 0
  for (let i = 0; i < letters.length; i++) {
    n = n * 26 + (letters.charCodeAt(i) - 64)
  }
  return n - 1
}

/**
 * 解析 .xlsx，返回二维字符串数组（第一个工作表）。
 *
 * @param data ArrayBuffer（来自 FileReader.readAsArrayBuffer）
 */
export async function parseXlsx(data: ArrayBuffer): Promise<string[][]> {
  const buf = new Uint8Array(data)
  const dir = readZipDirectory(buf)

  // 第一个工作表：优先 sheet1.xml，否则取 worksheets/ 下第一个
  let sheetEntry = dir.get('xl/worksheets/sheet1.xml')
  if (!sheetEntry) {
    for (const [name, e] of dir) {
      if (name.startsWith('xl/worksheets/') && name.endsWith('.xml')) {
        sheetEntry = e
        break
      }
    }
  }
  if (!sheetEntry) throw new Error('找不到工作表（xl/worksheets/*.xml）')

  const decoder = new TextDecoder('utf-8')
  const sheetXml = decoder.decode(await readZipEntry(buf, sheetEntry))

  // 共享字符串（可选：内联字符串的表格没有这个文件）
  let shared: string[] = []
  const ssEntry = dir.get('xl/sharedStrings.xml')
  if (ssEntry) {
    shared = parseSharedStrings(decoder.decode(await readZipEntry(buf, ssEntry)))
  }

  return parseSheet(sheetXml, shared)
}
