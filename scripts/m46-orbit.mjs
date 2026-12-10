// M4.6: seven user-feedback fixes
import fs from 'node:fs'

const file = 'src/renderer-orbit/orbit.html'
let t = fs.readFileSync(file, 'utf8')
let fail = 0
const apply = (name, from, to) => {
  if (!t.includes(from)) { console.log(`MISS ${name}`); fail++; return }
  t = t.replace(from, to)
  console.log(`OK ${name}`)
}

// ── 1. 转盘底部分隔线/渐变区分移除（SVG 扇区填充分隔线与小圆点）──
apply(
  'SVG 分隔线移除',
  `    for (i = 0; i < STUDENTS.length; i += 1) {
      var d1 = pointOnCircle(i * SEGMENT, dividerStart);
      var d2 = pointOnCircle(i * SEGMENT, dividerEnd);
      svg.appendChild(svgNode("line", {
        x1: d1.x.toFixed(2),
        y1: d1.y.toFixed(2),
        x2: d2.x.toFixed(2),
        y2: d2.y.toFixed(2),
        stroke: "#e8c47c",
        "stroke-opacity": i % 6 === 0 ? "0.15" : "0.055",
        "stroke-width": i % 6 === 0 ? "1.6" : "0.8"
      }));
      var dotAt = pointOnCircle(i * SEGMENT + SEGMENT / 2, 414);
      svg.appendChild(svgNode("circle", {
        cx: dotAt.x.toFixed(2),
        cy: dotAt.y.toFixed(2),
        r: i % 4 === 0 ? "2.3" : "1.3",
        fill: "#e8c47c",
        "fill-opacity": i % 4 === 0 ? "0.38" : "0.16"
      }));
    }`,
  `    // ★ 分隔线与小圆点移除（用户：不需要转盘底下的渐变区分）
    //   扇区底色（fill-opacity 0.018/0.032）保留：极淡的交替纹理，不构成区分感`,
)

// ── 2. 中心文字（hub-kicker/hub-caption）隐藏 ──
apply(
  '中心 kicker/caption 隐藏',
  `              <div class="hub-kicker" id="hubKicker">STAR ORBIT <span class="dot"></span> READY</div>`,
  `              <div class="hub-kicker" id="hubKicker" style="display:none">STAR ORBIT <span class="dot"></span> READY</div>`,
)
apply(
  '中心 caption 隐藏',
  `              <div class="hub-caption" id="hubCaption">点亮星轨，看看今天是谁</div>`,
  `              <div class="hub-caption" id="hubCaption" style="display:none">点亮星轨，看看今天是谁</div>`,
)

// ── 3. 「3 秒」字样移除（5 处 UI 文案）──
apply('3s 按钮title', `startBtn.title = "点击停止，开始 3 秒减速";`, `startBtn.title = "点击停止，开始减速";`)
apply('3s 按钮label', `labelText = "减速中 · 3 秒";`, `labelText = "减速中";`)
apply('3s hubNumber', `setText(hubNumber, "点击停止 · 减速 3 秒");`, `setText(hubNumber, "点击停止开始减速");`)
apply('3s hubKicker', `hubKicker.innerHTML = 'SLOWING <span class="dot"></span> 减速 3 秒';`, `hubKicker.innerHTML = 'SLOWING <span class="dot"></span> 减速中';`)
apply('3s sideStatus', `setText(sideStatus, "减速中 · 3 秒后揭晓答案");`, `setText(sideStatus, "减速中 · 答案即将揭晓");`)

// ── 4. 全静音下停转嗡嗡声：playEnd 走 TickEngine（master.gain=0 时应无声）
//    但实测有嗡声 → playCustomAudio 的 volume 只查 soundOn 不查 muted；
//    且 playTone 系列走 ctx.destination 直连不经 master！
apply(
  'playCustomAudio 尊重静音',
  `      customAudioEl.volume = state.soundOn ? 0.9 : 0;`,
  `      customAudioEl.volume = (state.soundOn && !mutedNow()) ? 0.9 : 0;`,
)

// mutedNow helper + playTone/playChime 走 master（经音量/静音控制）
apply(
  'mutedNow helper',
  `  var audioCtx = null;`,
  `  var audioCtx = null;
  /** 静音状态统一出口（控制台 muteCheck + soundOn 双重判定） */
  function mutedNow() {
    var mc = byId("muteCheck");
    return !state.soundOn || (mc ? mc.checked : false);
  }`,
)

apply(
  'playTone 尊重静音',
  `  function playTone(freq, duration, type, volume, delay) {
    if (!state.soundOn) { return; }`,
  `  function playTone(freq, duration, type, volume, delay) {
    if (mutedNow()) { return; }`,
)

// ── 5. 开始时无转动音效：巡航段从未启动 AM 层！加 startAm 调用 ──
apply(
  '巡航段启动 AM 嗡鸣',
  `    setBusyUI(true);
    // ★ 音频：在用户手势内解锁 TickEngine（浏览器自动播放策略）
    ensureTickEngine();`,
  `    setBusyUI(true);
    // ★ 音频：在用户手势内解锁 TickEngine（浏览器自动播放策略）
    var engine = ensureTickEngine();
    // ★ 转动音效：巡航段启动 AM 嗡鸣（实测踩过：只有减速滴答、
    //   开始时无声——AM 层从未被启动）。频率随当前槽角速度。
    if (engine && state.tickSoundOn && !mutedNow()) {
      var amHz = Math.max(8, Math.min(200, (state.cruiseSpeed || 900) / 360 * Math.min(STUDENTS.length, MAX_SLOTS)));
      engine.startAm(amHz);
    }`,
)

// 减速段：AM 层切换为离散 tick（stopDraw 里已有 startTicks？检查——orbit 用 playTickNow，需先停 AM）
apply(
  '减速段停 AM',
  `    // ★ M3 张力音：随减速进度上升（110→220Hz），停下瞬间硬切
    if (tickEngine) { tickEngine.startTension(); }`,
  `    // ★ M3 张力音：随减速进度上升（110→220Hz），停下瞬间硬切
    // ★ 巡航 AM 嗡鸣停掉（减速段改离散 tick），否则两层叠响
    if (tickEngine) {
      tickEngine.stopAm();
      tickEngine.startTension();
    }`,
)

// 停转：AM/张力全停（finishDraw 已有 stopTension）
apply(
  '揭晓音尊重静音（playWinSound）',
  `  function playWinSound() {
    if (!state.soundOn || !state.revealSoundOn) { return; }`,
  `  function playWinSound() {
    if (!state.soundOn || !state.revealSoundOn || mutedNow()) { return; }`,
)

// tick 尊重静音（playTickNow 前置判定已有 tickSoundOn，补 mutedNow）
apply(
  'playTick 尊重静音',
  `  function playTick() {
    if (!state.tickSoundOn) { return; }`,
  `  function playTick() {
    if (!state.tickSoundOn || mutedNow()) { return; }`,
)

// ── 6. 导入默认权重 10 ──
apply(
  'txt 导入权重 10',
  `      return names.map((n, i) => makePerson(ids[i]!, n))`,
  `      return names.map((n, i) => makePerson(ids[i]!, n, 10))`,
)
apply(
  'buildRosterFromNames 签名带权重',
  `export function buildRosterFromNames(names: string[]): ManagedPerson[] {
  const ids = assignIds(names.length)
  return names.map((n, i) => makePerson(ids[i]!, n, 10))
}`,
  `export function buildRosterFromNames(names: string[], defaultWeight = 10): ManagedPerson[] {
  const ids = assignIds(names.length)
  return names.map((n, i) => makePerson(ids[i]!, n, defaultWeight))
}`,
)

fs.writeFileSync(file, t, 'utf8')
console.log(fail === 0 ? 'M4.6 orbit.html 全部成功' : fail + ' 处未命中')
