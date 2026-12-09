/**
 * 端到端模拟：验证「求解初相 → 队列推进 → 停转时指针显示 winner」全链路。
 *
 * 这是 M2 最关键的验证 —— 如果这一步不对，转盘停在哪就和抽奖结果无关。
 */

import { computeGeometryWithNames } from '../src/render/wheel/geometry.ts'
import { initQueue, solveInitialHead, stepQueue } from '../src/render/wheel/queue.ts'
import { buildDecelCurve, angleAt } from '../src/render/wheel/motion.ts'

let fails = 0
const check = (cond, msg) => {
  if (!cond) {
    fails++
    if (fails <= 10) console.log('FAIL ' + msg)
  }
}

/**
 * 完整模拟一次抽奖的渲染流程。
 * @param N 参与人数
 * @param winnerIndex 中奖者在池中的索引
 * @param turns 圈数
 */
function simulateDraw(N, winnerIndex, turns) {
  const names = Array.from({ length: N }, (_, i) => `同学${i + 1}`)
  const geo = computeGeometryWithNames(names)
  const steps = turns * geo.slots

  // 1. 求解初相
  const head = solveInitialHead(winnerIndex, N, geo.slots, steps)

  // 2. 按初相布置队列
  let q = initQueue(head, N, geo.slots)
  let queueSteps = 0

  // 3. 规划减速曲线
  const thetaTotal = steps * geo.slotAngle
  const curve = buildDecelCurve(thetaTotal, geo.slotAngle, 1.6)

  // 4. 逐帧推进（模拟渲染循环，按角度同步队列）
  const FRAMES = 300
  let phi = 0
  for (let f = 0; f < FRAMES; f++) {
    const t = (f / FRAMES) * (curve.durationMs / 1000)
    phi = angleAt(curve, t)

    // 与 main.ts 的 syncQueueToAngle 完全一致
    const targetSteps = Math.floor(Math.abs(phi) / geo.slotAngle)
    while (queueSteps < targetSteps) {
      const r = stepQueue(q, N, geo.slotAngle, queueSteps * geo.slotAngle)
      q = r.state
      queueSteps++
    }
  }

  // ★ 关键补正：指数曲线永远到不了 thetaTotal（渐近），
  //   所以最后一帧的 floor(φ/α) 总是少一步。
  //   动画结束时必须显式补齐到目标步数，否则指针会停在前一个槽。
  //   （这是渲染层必须实现的行为，不是模拟的近似）
  while (queueSteps < steps) {
    const r = stepQueue(q, N, geo.slotAngle, queueSteps * geo.slotAngle)
    q = r.state
    queueSteps++
  }
  phi = steps * geo.slotAngle

  // 5. 停转后指针显示的应该是 winner
  const ptrIdx = ((-Math.round(phi / geo.slotAngle)) % geo.slots + geo.slots) % geo.slots
  const displayedNameIdx = q.slots[ptrIdx]

  return {
    displayedNameIdx,
    displayed: names[displayedNameIdx],
    expected: names[winnerIndex],
    phi: phi.toFixed(1),
    finalSteps: queueSteps,
    targetSteps: steps,
    ok: displayedNameIdx === winnerIndex,
  }
}

// ── 测试各种规模与 winner ──
console.log('=== 端到端模拟（求解初相 → 队列推进 → 停转）===\n')
let total = 0
for (const N of [45, 50, 60]) {
  let passed = 0
  for (let w = 0; w < N; w += Math.max(1, Math.floor(N / 10))) {
    for (const turns of [3, 4]) {
      total++
      const r = simulateDraw(N, w, turns)
      if (r.ok) passed++
      else if (fails < 10) {
        console.log(
          `FAIL N=${N} winner=${w} turns=${turns}: ` +
            `显示 ${r.displayed}(${r.displayedNameIdx})，期望 ${r.expected}(${w})`,
        )
        console.log(`     φ=${r.phi}°  队列步数=${r.finalSteps}/${r.targetSteps}`)
      }
      check(r.ok, `N=${N} w=${w} t=${turns}`)
    }
  }
  console.log(`N=${N}: ${passed}/${Math.ceil(N / Math.max(1, Math.floor(N / 10))) * 2} 通过`)
}

console.log(`\n总计 ${total} 组，${total - fails} 通过，${fails} 失败`)

// ── 对照：不求解初相会怎样 ──
console.log('\n=== 对照组：不求解初相（head=0）===')
const N = 50
const geo = computeGeometryWithNames(Array(50).fill('x'))
const steps = 3 * geo.slots
let q = initQueue(0, 50, geo.slots)
let qs = 0
for (let i = 0; i < steps; i++) {
  const r = stepQueue(q, 50, geo.slotAngle, qs * geo.slotAngle)
  q = r.state
  qs++
}
const ptr = ((-Math.round((steps * geo.slotAngle) / geo.slotAngle)) % geo.slots + geo.slots) % geo.slots
console.log(`head=0 时指针显示索引 ${q.slots[ptr]}（= 步骤偏移 k），与 winner 无关`)
console.log('→ 这解释了为什么必须求解初相')

console.log('\n' + (fails === 0 ? '✓ 全部通过' : `✗ ${fails} 项失败`))
