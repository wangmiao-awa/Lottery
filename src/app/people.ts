/**
 * 人员管理 —— 结构化编辑/批量导入的纯逻辑层（可单元测试）。
 *
 * 导入格式（用户确认）：
 *   · Excel (.xlsx)：取第一个工作表，人名列（首个非空列，其余列忽略）
 *   · txt：人名之间用回车或空格分隔（一整段文本按空白切分）
 *   · CSV：name,weight,enabled（保留为高级通道）
 *
 * 覆盖语义：批量导入**覆盖**整个名单，并清空本轮抽中记录
 * （弹窗提示确认由 UI 层做；本层只负责解析与规范化）。
 */

export interface ManagedPerson {
  id: string
  name: string
  weight: number
  enabled: boolean
  drawnInEpoch: number | null
  windowDrawn: boolean
  totalDrawn: number
  lastDrawnAt: number | null
}

/** 创建空白 Person（批量导入/添加共用） */
export function makePerson(id: string, name: string, weight = 1, enabled = true): ManagedPerson {
  return {
    id,
    name,
    weight,
    enabled,
    drawnInEpoch: null,
    windowDrawn: false,
    totalDrawn: 0,
    lastDrawnAt: null,
  }
}

/** 批量 id 生成：p001…pNNN */
export function assignIds(count: number): string[] {
  const out: string[] = []
  for (let i = 1; i <= count; i++) out.push(`p${String(i).padStart(3, '0')}`)
  return out
}

/**
 * txt 导入：人名之间用回车或空格分隔。
 *
 * 全部空白（含全角空格、Tab）都当分隔符。
 * 过滤长度异常项（>20 字符可能是误粘贴句子）。
 */
export function parseNamesTxt(text: string): { names: string[]; errors: string[] } {
  const errors: string[] = []
  const tokens = text
    .replace(/\u3000/g, ' ') // 全角空格
    .split(/[\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)

  const names: string[] = []
  for (const tok of tokens) {
    if (tok.length > 20) {
      errors.push(`「${tok.slice(0, 10)}…」超过 20 字符，已跳过（疑似整句误粘贴）`)
      continue
    }
    names.push(tok)
  }
  if (names.length === 0 && errors.length === 0) errors.push('没有解析到任何人名')
  return { names, errors }
}

/**
 * Excel 导入：取第一个工作表、首个非空列为人名。
 *
 * @param rows xlsx.read → sheet_to_json(rows) 得到的二维数组
 */
export function parseNamesRows(rows: unknown[][]): { names: string[]; errors: string[] } {
  const errors: string[] = []
  const names: string[] = []
  // 找出包含最多非空单元格的列作为人名列（用户确认：文件内只有人名，宽容处理多列）
  if (rows.length === 0) {
    errors.push('表格为空')
    return { names, errors }
  }
  const colCount = Math.max(...rows.map((r) => (Array.isArray(r) ? r.length : 0)))
  let bestCol = -1
  let bestCount = 0
  for (let c = 0; c < colCount; c++) {
    let n = 0
    for (const row of rows) {
      const v = row[c]
      if (typeof v === 'string' && v.trim() !== '') n++
      else if (typeof v === 'number') n++
    }
    if (n > bestCount) {
      bestCount = n
      bestCol = c
    }
  }
  if (bestCol < 0 || bestCount === 0) {
    errors.push('没有找到包含人名的列')
    return { names, errors }
  }
  for (const row of rows) {
    const v = row[bestCol]
    if (v === undefined || v === null) continue
    const s = String(v).trim()
    if (s === '') continue
    if (s.length > 20) {
      errors.push(`「${s.slice(0, 10)}…」超过 20 字符，已跳过`)
      continue
    }
    names.push(s)
  }
  if (names.length === 0 && errors.length === 0) errors.push('没有解析到任何人名')
  return { names, errors }
}

/**
 * 由纯名单数组构建完整 people（覆盖式：全部重置为未抽/在场）。
 * 默认权重 10（用户确认：导入后的默认权重设置为 10）。
 */
export function buildRosterFromNames(names: string[], defaultWeight = 10): ManagedPerson[] {
  const ids = assignIds(names.length)
  return names.map((n, i) => makePerson(ids[i]!, n, defaultWeight))
}

/**
 * 删除确认判断（用户确认：删除一律弹确认）。
 * 返回提示语要点：是否有抽中历史（有则警示更多）。
 */
export function deleteConfirmMessage(name: string, hasHistory: boolean): string {
  return hasHistory
    ? `删除「${name}」？此人有抽中历史，删除后历史记录将保留但不再关联到名单。`
    : `删除「${name}」？`
}

/** 名单统计（人员管理界面底部汇总条） */
export function rosterStats(
  people: readonly ManagedPerson[],
  mode: string,
  epoch: number,
  drawnCount: number,
): { total: number; enabled: number; drawn: number; remain: number; avgProb: number } {
  const enabled = people.filter((p) => p.enabled)
  const weightSum = enabled.reduce((a, p) => a + p.weight, 0)
  const drawn = mode === 'single' ? 0 : enabled.filter((p) =>
    mode === 'window' ? p.windowDrawn : p.drawnInEpoch === epoch,
  ).length
  const poolSize = enabled.filter((p) =>
    mode === 'single' ? true :
    mode === 'window' ? !p.windowDrawn :
    p.drawnInEpoch !== epoch,
  ).length
  return {
    total: people.length,
    enabled: enabled.length,
    drawn: mode === 'single' ? drawnCount : drawn,
    remain: mode === 'single' ? enabled.length : poolSize,
    avgProb: poolSize > 0 ? 100 / poolSize : 0,
  }
}
