import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ScrambleField, isCJK, poolStats, randomGlyph, scramble } from '../src/render/wheel/scramble.ts'

test('isCJK 识别中文', () => {
  assert.equal(isCJK('中'), true)
  assert.equal(isCJK('龘'), true)
  assert.equal(isCJK('A'), false)
  assert.equal(isCJK('1'), false)
  assert.equal(isCJK(' '), false)
})

test('scramble 保持长度', () => {
  for (const s of ['张三', 'Alice', '同学48', 'a b']) {
    assert.equal([...scramble(s)].length, [...s].length, `"${s}"`)
  }
})

test('scramble 为纯随机：不区分类别，全池抽取', () => {
  // 需求：乱码要纯随机，甚至包括特殊字符
  // 所以不再保证「中文位换汉字、拉丁位换字母」
  let cjkCount = 0
  let nonCjkCount = 0
  for (let i = 0; i < 1000; i++) {
    for (const ch of scramble('测试名字')) {
      if (isCJK(ch)) cjkCount++
      else nonCjkCount++
    }
  }
  assert.ok(cjkCount > 0, '应出现汉字')
  assert.ok(nonCjkCount > 0, '应出现非汉字（字母/数字/符号）')
  const nonCjkRatio = nonCjkCount / (cjkCount + nonCjkCount)
  // 池内实测 CJK 45.2% / 非 CJK 54.8%，采样应接近
  assert.ok(
    nonCjkRatio > 0.4 && nonCjkRatio < 0.7,
    `非汉字占比 ${nonCjkRatio.toFixed(2)} 应在 0.4–0.7`,
  )
})

test('字符池构成：CJK 与非 CJK 都占相当比例', () => {
  const s = poolStats()
  const cjkRatio = s.cjk / s.total
  // 需求「纯随机，甚至要包括特殊字符」：
  // CJK 不能压倒性主导（否则符号几乎不出现），
  // 也不能太少（否则不像中文名被打散）
  assert.ok(cjkRatio > 0.35 && cjkRatio < 0.6, `CJK 占比 ${(cjkRatio * 100).toFixed(1)}% 应在 35–60%`)
  assert.ok(s.total > 2000, `池总量 ${s.total} 偏小，随机性不足`)
})

test('scramble 会产生特殊字符（需求：甚至包括特殊字符）', () => {
  const specials = new Set('※★☆◆●▲■〓々§¶†‡¤¥¢£€!@#$%&*?/\\|<>~^+=_-αβγδεζηθλμπρστφχψω')
  let found = false
  for (let i = 0; i < 300; i++) {
    for (const ch of scramble('六个中文字符')) {
      if (specials.has(ch)) {
        found = true
        break
      }
    }
    if (found) break
  }
  assert.ok(found, '300 次采样应至少出现一个特殊字符')
})

test('randomGlyph 覆盖多字符集', () => {
  const seen = new Set<string>()
  for (let i = 0; i < 3000; i++) seen.add(randomGlyph(Math.random))
  assert.ok(seen.size > 100, `3000 次采样只出现 ${seen.size} 种字符`)
  // 至少覆盖：汉字、拉丁、数字、符号
  assert.ok([...seen].some(isCJK), '应含汉字')
  assert.ok([...seen].some((c) => /[A-Za-z]/.test(c)), '应含字母')
  assert.ok([...seen].some((c) => /[0-9]/.test(c)), '应含数字')
  assert.ok([...seen].some((c) => /[※★☆◆●▲■!@#$%&*?]/.test(c)), '应含特殊符号')
})

test('scramble 保留空格', () => {
  const out = scramble('a b')
  assert.equal([...out][1], ' ')
})

test('scramble 多次调用结果不同（随机性）', () => {
  const results = new Set<string>()
  for (let i = 0; i < 30; i++) results.add(scramble('测试名字一二三'))
  assert.ok(results.size > 20, `30 次仅产生 ${results.size} 种结果`)
})

test('scramble 可注入确定性随机源', () => {
  let i = 0
  const rand = (): number => {
    i = (i + 0.37) % 1
    return i
  }
  const a = scramble('测试', { rand })
  i = 0
  const b = scramble('测试', { rand })
  assert.equal(a, b, '相同随机序列应产生相同结果')
})

test('scramble 空字符串返回空', () => {
  assert.equal(scramble(''), '')
})

test('ScrambleField：未激活时返回原文', () => {
  const f = new ScrambleField(['张三', '李四'])
  assert.deepEqual(f.getAll(), ['张三', '李四'])
  assert.equal(f.getText(0), '张三')
})

test('ScrambleField：激活后按 hz 节流刷新', () => {
  const f = new ScrambleField(['测试'], { hz: 25, rand: Math.random })
  f.start()
  assert.equal(f.isActive, true)

  // 第一次 tick 必定刷新（lastUpdate 初始为 0）
  assert.equal(f.tick(1000), true)
  // 早于 40ms 内不刷新
  assert.equal(f.tick(1010), false)
  assert.equal(f.tick(1020), false)
  // 超过一个周期后刷新
  assert.equal(f.tick(1050), true)
})

test('ScrambleField：停止后恢复原文', () => {
  const f = new ScrambleField(['张三'], { hz: 25 })
  f.start()
  f.tick(1000)
  f.stop()
  assert.equal(f.getText(0), '张三', '停止后应返回原文')
  assert.equal(f.tick(2000), false, '停止后不再刷新')
})

test('ScrambleField：setTexts 重置缓存', () => {
  const f = new ScrambleField(['a'], { hz: 25 })
  f.start()
  f.tick(1000)
  f.setTexts(['新甲', '新乙'])
  assert.deepEqual(f.getAll().length, 2)
  f.stop()
  assert.deepEqual(f.getAll(), ['新甲', '新乙'])
})

test('ScrambleField：25Hz 下 1 秒刷新约 25 次', () => {
  const f = new ScrambleField(['测试'], { hz: 25 })
  f.start()
  let refreshes = 0
  for (let t = 1000; t <= 2000; t += 4) {
    if (f.tick(t)) refreshes++
  }
  assert.ok(refreshes >= 22 && refreshes <= 27, `实际刷新 ${refreshes} 次`)
})

test('ScrambleField：默认 20Hz（对齐 MC 的实际混淆频率）', () => {
  const f = new ScrambleField(['测试'])
  f.start()
  // 首帧刷新
  f.tick(1000)
  // 50ms 一个周期：1050 应刷新，1020 不应
  assert.equal(f.tick(1020), false, '20ms 时未到周期')
  assert.equal(f.tick(1050), true, '50ms 时到达周期')
})

test('乱码字符池不含笔画过密的字（视觉重量均匀）', () => {
  // 这些字笔画极密，在 15px 下会糊成黑块，与 MC 的均匀噪点观感不符
  const tooDense = ['龘', '齉', '爨', '灪', '麤', '彠', '靐', '齾']
  const seen = new Set<string>()
  for (let i = 0; i < 400; i++) {
    for (const ch of scramble('四个中文字')) seen.add(ch)
  }
  for (const d of tooDense) {
    assert.ok(!seen.has(d), `字符池不应包含笔画过密的「${d}」`)
  }
})

test('乱码以固定池替换：多次采样应覆盖到池内多个字符', () => {
  const seen = new Set<string>()
  for (let i = 0; i < 300; i++) {
    for (const ch of scramble('六个中文字符')) seen.add(ch)
  }
  assert.ok(seen.size > 40, `300 次采样只出现 ${seen.size} 种字符，池太小`)
})
