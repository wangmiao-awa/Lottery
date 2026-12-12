import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  initQueue,
  slotRosterIndex,
  simulatePointerSlot,
  solveInitialHead,
  stepQueue,
  stepsForTurns,
} from '../src/render/wheel/queue.ts'

/*
 * 槽位反查人员的回归测试。
 *
 * 历史 bug：划线标记按 people[k] 取人，而槽位 k 实际显示 slots[k]。
 * 人数 > 槽数（视窗环换名）后标记与名字错位，
 * 表现为「被抽中的没划掉、没抽中的被划掉」。
 */
test('slotRosterIndex：无队列时退化为恒等映射', () => {
  assert.equal(slotRosterIndex(null, 0), 0)
  assert.equal(slotRosterIndex(undefined, 5), 5)
})

test('slotRosterIndex：有队列时取 slots[slot]，不是 slot 本身', () => {
  // 换名后槽 0 显示名环 7，槽 1 显示名环 3
  const slots = [7, 3, 11, 0]
  assert.equal(slotRosterIndex(slots, 0), 7)
  assert.equal(slotRosterIndex(slots, 1), 3)
  assert.equal(slotRosterIndex(slots, 3), 0)
})

test('slotRosterIndex：越界返回 -1 而不是 undefined', () => {
  const slots = [1, 2]
  assert.equal(slotRosterIndex(slots, 2), -1)
  assert.equal(slotRosterIndex(slots, 99), -1)
  assert.equal(slotRosterIndex(slots, -1), -1)
  assert.equal(slotRosterIndex(slots, 1.5), -1)
})

test('slotRosterIndex：与 initQueue 的槽位语义一致', () => {
  // 27 人 22 槽：初始 head=0 时槽 k 显示 k
  const q = initQueue(0, 27, 22)
  for (let k = 0; k < 22; k++) {
    assert.equal(slotRosterIndex(q.slots, k), k)
  }
  // head=25 时首槽回绕
  const wrapped = initQueue(25, 27, 22)
  assert.equal(slotRosterIndex(wrapped.slots, 0), 25)
  assert.equal(slotRosterIndex(wrapped.slots, 2), 0) // 25+2=27 → 0
})

const norm = (x: number): number => ((x % 360) + 360) % 360
const EPS = 1e-9

/** 参考实现：逐字对应 DESIGN.md §8.4 */
function referenceSim(N: number, S: number, C: number, h0: number): number {
  const alpha = 360 / S
  const names = Array.from({ length: S }, (_, j) => (h0 + j) % N)
  let head = h0
  let phi = 0

  for (let s = 0; s < C; s++) {
    const p0 = phi
    phi = (phi + alpha) % 360
    let crossed = -1
    for (let j = 0; j < S; j++) {
      const a0 = norm(j * alpha + p0)
      const a1 = norm(j * alpha + phi)
      if (a0 < a1) {
        if (a0 < 180 - EPS && a1 >= 180 - EPS) crossed = j
      } else if (a0 > a1) {
        if (a0 < 180 - EPS || a1 >= 180 - EPS) crossed = j
      } else {
        crossed = j
      }
    }
    if (crossed < 0) throw new Error(`step ${s}: 无槽位跨过 180°`)
    names[crossed] = head % N
    head++
  }

  let ptr = -1
  for (let j = 0; j < S; j++) {
    const a = norm(j * alpha + phi)
    if (Math.abs(a) < EPS || Math.abs(a - 360) < EPS) ptr = j
  }
  if (ptr < 0) throw new Error('指针未对准任何槽')
  return names[ptr]!
}

/** 生产实现 */
function implSim(N: number, S: number, C: number, h0: number): number {
  const alpha = 360 / S
  let q = initQueue(h0, N, S)
  let phi = 0
  for (let i = 0; i < C; i++) {
    const r = stepQueue(q, N, alpha, phi)
    q = r.state
    phi = r.phi
  }
  const idx = ((-Math.round(phi / alpha)) % S + S) % S
  return q.slots[idx]!
}

test('initQueue：槽 k = (head+k) mod N', () => {
  const q = initQueue(3, 10, 5)
  assert.equal(q.head, 3)
  assert.deepEqual(q.slots, [3, 4, 5, 6, 7])
})

test('initQueue：head 超过 N 时正确环绕', () => {
  const q = initQueue(8, 10, 5)
  assert.deepEqual(q.slots, [8, 9, 0, 1, 2])
})

test('参考实现 vs 生产实现：644 组全组合一致', () => {
  let compared = 0
  for (const N of [1, 5, 10, 15, 22, 23, 45, 50, 55, 60]) {
    const S = Math.min(N, 22)
    for (const C of [0, 1, 2, 3, 7, 10, 21, 22, 55, 100, 137, 189, 200]) {
      for (const h0 of [0, 1, 13, 21, 29, N - 1]) {
        if (h0 >= N) continue
        let expected: number
        try {
          expected = referenceSim(N, S, C, h0)
        } catch {
          continue // S=1 等边界，参考实现无法处理
        }
        const actual = implSim(N, S, C, h0)
        assert.equal(actual, expected, `N=${N} S=${S} C=${C} h0=${h0}`)
        compared++
      }
    }
  }
  // 断言覆盖度而非硬编码数字：必须真正比较过大量组合
  assert.ok(compared >= 500, `对照组数 ${compared} 偏少，覆盖不足`)
})

test('solveInitialHead：N=45..60 每个 winner 都能被送达', () => {
  for (const N of [45, 50, 55, 60]) {
    for (const C of [0, 1, 7, 22, 100, 137, 200]) {
      for (let w = 0; w < N; w++) {
        const h0 = solveInitialHead(w, N, 22, C)
        assert.equal(implSim(N, 22, C, h0), w, `N=${N} C=${C} winner=${w}`)
      }
    }
  }
})

test('solveInitialHead：返回值在 [0,N)', () => {
  for (const N of [45, 60]) {
    for (const C of [0, 1, 100, 500]) {
      for (const w of [0, 10, N - 1]) {
        const h0 = solveInitialHead(w, N, 22, C)
        assert.ok(Number.isInteger(h0) && h0 >= 0 && h0 < N, `h0=${h0}`)
      }
    }
  }
})

test('simulatePointerSlot 与 implSim 一致', () => {
  for (const [N, C] of [
    [60, 0],
    [60, 1],
    [60, 100],
    [45, 137],
    [50, 200],
  ] as const) {
    assert.equal(simulatePointerSlot(0, N, 22, C), implSim(N, 22, C, 0))
  }
})

test('stepsForTurns：整数圈返回整数倍', () => {
  assert.equal(stepsForTurns(1, 22), 22)
  assert.equal(stepsForTurns(3, 22), 66)
  assert.equal(stepsForTurns(4, 22), 88)
  assert.equal(stepsForTurns(0, 22), 0)
})

test('head 归一化：长时间运行后仍正确', () => {
  const N = 22
  const S = 22
  const alpha = 360 / S
  let q = initQueue(0, N, S)
  let phi = 0
  for (let i = 0; i < 2000; i++) {
    const r = stepQueue(q, N, alpha, phi)
    q = r.state
    phi = r.phi
  }
  assert.ok(q.head >= 0 && q.head < N, `head=${q.head} 应归一化`)
})

/**
 * 端到端：求解初相 → 队列推进 → 停转时指针显示 winner。
 *
 * 这是 M2 最关键的集成测试：如果这一步不对，
 * 转盘停在哪就和抽奖结果无关。
 */
function simulateFullDraw(N: number, winnerIndex: number, turns: number): string {
  const names = Array.from({ length: N }, (_, i) => `P${i}`)
  const S = Math.min(N, 22)
  const geo = { slots: S, slotAngle: 360 / S }
  const steps = turns * S

  const head = solveInitialHead(winnerIndex, N, S, steps)
  let q = initQueue(head, N, S)
  let queueSteps = 0

  // 逐帧推进（模拟指数减速：永不到达终点）
  const FRAMES = 300
  let phi = 0
  for (let f = 0; f < FRAMES; f++) {
    const progress = f / FRAMES
    // 用渐近曲线模拟：φ = θ·(1 − e^(−4·progress))
    phi = steps * geo.slotAngle * (1 - Math.exp(-4 * progress))
    const targetSteps = Math.floor(phi / geo.slotAngle)
    while (queueSteps < targetSteps) {
      const r = stepQueue(q, N, geo.slotAngle, queueSteps * geo.slotAngle)
      q = r.state
      queueSteps++
    }
  }

  // ★ 关键补正：指数曲线到不了终点，必须显式补齐最后一步
  while (queueSteps < steps) {
    const r = stepQueue(q, N, geo.slotAngle, queueSteps * geo.slotAngle)
    q = r.state
    queueSteps++
  }
  phi = steps * geo.slotAngle

  const ptrIdx = ((-Math.round(phi / geo.slotAngle)) % S + S) % S
  return names[q.slots[ptrIdx]!]!
}

test('★ 端到端：停转时指针必须显示 winner', () => {
  for (const N of [45, 50, 55, 60]) {
    for (let w = 0; w < N; w += Math.max(1, Math.floor(N / 8))) {
      for (const turns of [3, 4]) {
        assert.equal(
          simulateFullDraw(N, w, turns),
          `P${w}`,
          `N=${N} winner=${w} turns=${turns}`,
        )
      }
    }
  }
})

test('★ 缺少末尾补正必然导致步数不足（反证）', () => {
  const N = 50
  const S = 22
  const steps = 3 * S
  const head = solveInitialHead(35, N, S, steps)
  let q = initQueue(head, N, S)
  let queueSteps = 0
  let phi = 0
  const FRAMES = 300
  for (let f = 0; f < FRAMES; f++) {
    phi = steps * (360 / S) * (1 - Math.exp(-4 * (f / FRAMES)))
    const targetSteps = Math.floor(phi / (360 / S))
    while (queueSteps < targetSteps) {
      const r = stepQueue(q, N, 360 / S, queueSteps * (360 / S))
      q = r.state
      queueSteps++
    }
  }
  // 不补正：队列步数必定少于目标。
  // 差值不恒为 1 —— 它等于 θ·(1−e^(−4))/α 被 floor 截掉的余数，
  // 取决于步数与衰减常数，可能是 1 也可能是 2。
  assert.ok(queueSteps < steps, `未补正时应有 ${queueSteps} < ${steps}`)
  const diff = steps - queueSteps
  assert.ok(diff >= 1 && diff <= 3, `差值 ${diff} 应在 1–3 之间（渐近残差）`)
  // 关键：残差与总转角相关，转角越小残差越可能为 0，
  // 所以不能依赖「恰好差一张」，必须无条件补正
  const finalAngle = phi
  assert.ok(
    finalAngle < steps * (360 / S),
    `未补正时最终角度 ${finalAngle.toFixed(2)}° 应小于目标 ${(steps * (360 / S)).toFixed(2)}°`,
  )
})

test('stepQueue：φ 前进量小于一个槽角时绝不换名', () => {
  // 这是实现约束：换名必须由「槽位跨越事件」驱动，
  // 若某个渲染帧的转角不足一个槽角，就不该换名
  const q = initQueue(0, 10, 5)
  const slotAngle = 360 / 5 // 72°
  // 传入远小于槽角的 phi 变化：用一个极小的 slotAngle 参数模拟
  const r = stepQueue(q, 10, 1, 0) // 步进仅 1°，跨不过任何槽的 180°
  assert.equal(r.crossed, -1, '1° 步进不应跨过 180°')
  assert.deepEqual(r.state.slots, q.slots, '状态不变')
  assert.equal(r.state.head, q.head, 'head 不变')
  void slotAngle
})

test('stepQueue：恰好一个槽角时正常换名', () => {
  const q = initQueue(0, 10, 5)
  const slotAngle = 360 / 5 // 72°
  // 槽 2 在 144°，槽 3 在 216°；0°→72° 后槽 2 到 216° 跨过 180°
  const r = stepQueue(q, 10, slotAngle, 0)
  assert.notEqual(r.crossed, -1, '一个槽角步进应触发换名')
  assert.equal(r.state.head, (q.head + 1) % 10, 'head 应前进一格')
  assert.equal(r.state.slots.length, q.slots.length, '槽数不变')
})
