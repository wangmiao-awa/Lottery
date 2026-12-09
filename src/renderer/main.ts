/**
 * 渲染进程入口。
 *
 * M0 骨架 + M2 转盘渲染。
 *
 * 数据流（DESIGN.md §2.3）：
 *   领域层 DRAW → 得到 record/winner（唯一权威）
 *   → 求解队列初相 + 规划动画（纯演出）
 *   → 每帧驱动转盘旋转 + 音效调度（M3）
 *
 * 关键不变量 I2：动画参数绝不改变 chosenId。
 */

import { draw } from '../domain/draw.ts'
import { applyDrawMarks, isEpochComplete } from '../domain/policy.ts'
import { initialContext, transition } from '../app/machine.ts'
import type { MachineContext, MachineEffect } from '../app/machine.ts'
import type { Person } from '../domain/types.ts'

import { computeGeometry } from '../render/wheel/geometry.ts'
import { solveInitialHead, initQueue, stepQueue, type QueueState } from '../render/wheel/queue.ts'
import { buildDecelCurve, angleAt, speedAt } from '../render/wheel/motion.ts'
import { WheelRenderer } from '../render/wheel/wheel.ts'

interface AppInfo {
  version: string
  electron: string
  chrome: string
  node: string
  root: string
  dataDir: string
  isPackaged: boolean
  platform: string
}

declare global {
  interface Window {
    lottery: {
      getInfo(): Promise<AppInfo>
      getDisplays(): Promise<unknown[]>
      setFullscreen(value: boolean): Promise<boolean>
      openConsole(): Promise<boolean>
    }
  }
}

/** 演示用人员（M4 接入真实 roster） */
function makeDemoPeople(n: number): Person[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `p${String(i).padStart(3, '0')}`,
    name: `同学${i + 1}`,
    weight: 1,
    enabled: true,
    drawnInEpoch: null,
    windowDrawn: false,
    totalDrawn: 0,
    lastDrawnAt: null,
  }))
}

// ─────────────────────────────────────────────────────────────
// 应用状态
// ─────────────────────────────────────────────────────────────
const state = {
  people: makeDemoPeople(50),
  ctx: initialContext({ mode: 'single', celebrate: false }) as MachineContext,
  info: null as AppInfo | null,
  wheel: null as WheelRenderer | null,
  /** 旋转控制 */
  phase: 'idle' as 'idle' | 'cruising' | 'decelerating' | 'settling',
  cruiseSpeed: 720, // 度/秒 = 2 转/秒
  startAngle: 0,
  currentAngle: 0,
  phaseStart: 0,
  /** 巡航阶段开始时刻（用于加速段计算） */
  cruiseStart: 0,
  curve: null as ReturnType<typeof buildDecelCurve> | null,
  /**
   * 当前队列状态。换名必须由「槽位跨越事件」驱动，
   * 所以动画循环每帧都要检查是否有新的槽跨过 180° 并推进队列。
   */
  queue: null as QueueState | null,
  /** 已推进的队列步数，与 floor(转角/槽角) 对齐 */
  queueSteps: 0,
  /** 上次同步给渲染层的步数（避免重复重建文字节点） */
  lastSyncedSteps: -1,
  /** 当前参与池（queue.slots 里存的是它的索引） */
  pool: [] as Person[],
  /** 当前几何（缓存，避免每帧重算） */
  geo: null as ReturnType<typeof computeGeometry> | null,
  rafId: 0,
}

// ─────────────────────────────────────────────────────────────
// DOM
// ─────────────────────────────────────────────────────────────
const root = document.getElementById('root')!

root.innerHTML = `
  <div class="app">
    <div class="stage" id="stage">
      <div class="wheel-host" id="wheelHost"></div>
      <div class="result-overlay" id="result" style="display:none">
        <div class="result-name" id="resultName"></div>
        <div class="result-hint">点击任意处继续</div>
      </div>
      <div class="error-banner" id="error" style="display:none"></div>
      <div class="hud" id="hud"></div>
    </div>
    <div class="bar">
      <button class="primary" id="btn">开始</button>
      <span class="status" id="status">idle</span>
      <div class="bar-spacer"></div>
      <div class="meta" id="meta">加载中…</div>
    </div>
  </div>
`

const stageEl = document.getElementById('stage')!
const wheelHost = document.getElementById('wheelHost')!
const btnEl = document.getElementById('btn') as HTMLButtonElement
const statusEl = document.getElementById('status')!
const metaEl = document.getElementById('meta')!
const errorEl = document.getElementById('error')!
const resultEl = document.getElementById('result')!
const resultNameEl = document.getElementById('resultName')!
const hudEl = document.getElementById('hud')!

// ─────────────────────────────────────────────────────────────
// 渲染
// ─────────────────────────────────────────────────────────────
function render(): void {
  const { ctx } = state
  statusEl.textContent = ctx.state

  btnEl.textContent =
    ctx.state === 'idle' ? '开始' : ctx.state === 'spinning' ? '停止' : '…'
  btnEl.disabled =
    ctx.state === 'settling' ||
    ctx.state === 'revealed' ||
    ctx.state === 'celebrating' ||
    ctx.state === 'decelerating'

  errorEl.style.display = ctx.error ? 'block' : 'none'
  if (ctx.error) errorEl.textContent = ctx.error

  const showResult = ctx.state === 'revealed' || ctx.state === 'celebrating'
  resultEl.style.display = showResult ? 'grid' : 'none'
  if (showResult && ctx.winner) resultNameEl.textContent = ctx.winner.name

  if (state.info) {
    const enabled = state.people.filter((p) => p.enabled).length
    const geo = computeGeometry(enabled)
    metaEl.innerHTML =
      `<strong>v${state.info.version}</strong> · ${ctx.mode} · 第 ${ctx.epoch} 轮<br>` +
      `在场 ${enabled} 人 · ${geo.slots} 槽${geo.windowed ? '（视窗环）' : ''}`
  }
}

function updateHud(): void {
  const w = state.wheel
  if (!w) return
  const d = w.getDebugInfo()
  hudEl.textContent =
    `φ ${d.phi.toFixed(0)}°  ${d.revPerSec.toFixed(2)} rev/s  ` +
    `LOD ${d.lod}  ${d.fontSize.toFixed(1)}px`
}

// ─────────────────────────────────────────────────────────────
// 状态机驱动
// ─────────────────────────────────────────────────────────────
function send(event: Parameters<typeof transition>[1]): void {
  const result = transition(state.ctx, event)
  state.ctx = result.context
  for (const effect of result.effects) runEffect(effect)
  render()
}

function runEffect(effect: MachineEffect): void {
  switch (effect.type) {
    case 'DRAW':
      performDraw()
      break
    case 'PERSIST_CONFIRMED': {
      const { record, winner, mode, epoch } = state.ctx
      if (record && winner) {
        applyDrawMarks(state.people, winner.id, mode, epoch, Date.now())
        if (mode === 'permanent' && isEpochComplete(state.people, epoch)) {
          console.log('[draw] 本轮已全部抽完')
        }
        refreshWheelNames()
      }
      break
    }
    case 'NOTIFY_ERROR':
      console.warn('[machine]', effect.message)
      break
    default:
      break
  }
}

/**
 * 执行抽取并规划动画。
 *
 * 结果先行：先算出 winner，再规划怎么演。
 * 队列初相求解让转盘「自然停在」winner 上，而不是中途改名字。
 */
function performDraw(): void {
  let drawn
  try {
    drawn = draw(state.people, state.ctx.mode, state.ctx.epoch)
  } catch (err) {
    state.ctx = {
      ...state.ctx,
      state: 'idle',
      error: err instanceof Error ? err.message : String(err),
    }
    return
  }

  const { record, winner } = drawn
  state.ctx = { ...state.ctx, record, winner }

  const wheel = state.wheel
  if (!wheel) return

  // 当前参与池（决定环上是谁）
  const pool = state.people.filter((p) => {
    if (!p.enabled) return false
    if (state.ctx.mode === 'window') return !p.windowDrawn
    if (state.ctx.mode === 'permanent') return p.drawnInEpoch !== state.ctx.epoch
    return true
  })
  if (pool.length === 0) return
  state.pool = pool

  const geo = computeGeometry(pool.length)
  const winnerIndex = pool.findIndex((p) => p.id === winner.id)
  if (winnerIndex < 0) {
    console.warn('[draw] winner 不在参与池内，回退到普通渲染')
    return
  }
  state.geo = geo

  // 圈数 3–4，总步数 = 圈数 × 槽数
  const turns = record.animation.turns
  const steps = turns * geo.slots

  // 求解初相：让转 steps 步后指针槽正好是 winner
  const head = solveInitialHead(winnerIndex, pool.length, geo.slots, steps)
  state.ctx.record = { ...record, animation: { ...record.animation, queuePhase: head } }

  // 建立队列并按初相布置到环上
  const q = initQueue(head, pool.length, geo.slots)
  state.queue = q
  state.queueSteps = 0
  wheel.setNames(q.slots.map((idx) => pool[idx]!.name))

  // 规划减速曲线
  const thetaTotal = steps * geo.slotAngle
  state.curve = buildDecelCurve(thetaTotal, geo.slotAngle, 1.6)
  state.startAngle = state.currentAngle
  state.phaseStart = performance.now()
}

/**
 * 按当前转角推进队列 —— 换名的唯一入口。
 *
 * 必须由「槽位跨越事件」驱动（每跨过一个槽角推进一次），
 * 不能用「每帧一次」：帧率波动会让换名时机抖动。
 *
 * 这样槽内容始终是「旋转到任意角度时，屏幕上显示的名字」，
 * 从而停转时指针槽显示的就是 winner。
 */
function syncQueueToAngle(angleDeg: number): void {
  const q = state.queue
  const geo = state.geo
  if (!q || !geo) return

  const targetSteps = Math.floor(Math.abs(angleDeg) / geo.slotAngle)
  while (state.queueSteps < targetSteps) {
    const r = stepQueue(state.queue!, state.pool.length, geo.slotAngle, state.queueSteps * geo.slotAngle)
    state.queue = r.state
    state.queueSteps++
  }

  // 只在槽内容真的变了时才重设名字（setNames 会重建全部节点，较重）
  if (targetSteps !== state.lastSyncedSteps) {
    state.lastSyncedSteps = targetSteps
    state.wheel?.setNames(state.queue!.slots.map((i) => state.pool[i]!.name))
  }
}

function refreshWheelNames(): void {
  const wheel = state.wheel
  if (!wheel) return
  const pool = state.people.filter((p) => p.enabled)
  if (pool.length === 0) return
  const geo = computeGeometry(pool.length)
  const q = initQueue(0, pool.length, geo.slots)
  wheel.setNames(q.slots.map((i) => pool[i]!.name))
}

// ─────────────────────────────────────────────────────────────
// 动画循环
// ─────────────────────────────────────────────────────────────
function loop(): void {
  const now = performance.now()
  const wheel = state.wheel
  if (!wheel) {
    state.rafId = requestAnimationFrame(loop)
    return
  }

  if (state.phase === 'cruising') {
    // 巡航：恒定角速度推进（加速在前 0.6s 内完成）
    const dt = Math.min((now - state.phaseStart) / 1000, 0.05)
    const elapsed = (now - state.cruiseStart) / 1000
    const speed = Math.min(state.cruiseSpeed, elapsed * state.cruiseSpeed * 2)
    state.currentAngle += speed * dt
    state.phaseStart = now
    wheel.setAngle(state.currentAngle)
    wheel.setSpeed(speed)
    // 关键：按转角推进队列，实现底部换名
    syncQueueToAngle(state.currentAngle)
  } else if (state.phase === 'decelerating' && state.curve) {
    const t = (now - state.phaseStart) / 1000
    const covered = angleAt(state.curve, t)
    state.currentAngle = state.startAngle + covered
    wheel.setAngle(state.currentAngle)
    // 用曲线自带的 speedAt：尾部是线性减速，不能用纯指数公式
    wheel.setSpeed(speedAt(state.curve, t))
    // 关键：按转角推进队列
    syncQueueToAngle(state.currentAngle)
    wheel.update(16)

    if (t * 1000 >= state.curve.durationMs) {
      state.phase = 'settling'
      state.phaseStart = now
      wheel.setSpeed(0)

      // ★ 关键补正：指数减速曲线是渐近的，永远到不了 thetaTotal。
      //   逐帧推进只能走到 floor(φ/α)，总比目标少一步。
      //   若不补齐，指针会停在前一个槽 —— 转盘显示的人就不是中奖者。
      //   这里显式把角度与队列都推到精确的终点。
      const targetAngle = state.startAngle + state.curve.thetaTotal
      state.currentAngle = targetAngle
      wheel.setAngle(targetAngle)
      syncQueueToAngle(targetAngle)

      highlightWinner()
    }
  } else if (state.phase === 'settling') {
    // 停在位后等状态机推进
  }

  updateHud()
  state.rafId = requestAnimationFrame(loop)
}

/** 揭示时高亮中奖槽 */
function highlightWinner(): void {
  const wheel = state.wheel
  if (!wheel) return
  // 指针槽索引：转盘停在 thetaTotal 后，指针指向 winner
  wheel.setHighlight(0, true)
  setTimeout(() => {
    // 注意：状态机要求 decelerating → settling → revealed，
    // 必须先发 PHASE_END 把状态推进到 settling，否则 SETTLED 会被拒绝。
    // ProMax 下当前状态可能是 reSpin，同样需要 PHASE_END。
    const cur = state.ctx.state
    if (cur !== 'settling') {
      send({ type: 'PHASE_END', phase: cur as never })
    }
    setTimeout(() => send({ type: 'SETTLED' }), 250)
  }, 350)
}

// ─────────────────────────────────────────────────────────────
// 交互
// ─────────────────────────────────────────────────────────────
btnEl.addEventListener('click', () => {
  const s = state.ctx.state
  if (s === 'idle') {
    send({ type: 'START' })
    if (state.ctx.state === 'spinning') {
      state.phase = 'cruising'
      state.phaseStart = performance.now()
      state.cruiseStart = performance.now()
    }
  } else if (s === 'spinning') {
    send({ type: 'STOP' })
    if (state.ctx.state === 'decelerating') {
      state.phase = 'decelerating'
      state.phaseStart = performance.now()
    }
  }
})

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    e.preventDefault()
    btnEl.click()
  } else if (e.code === 'Escape') {
    // 跳过：直接补间到末态
    if (state.curve) {
      state.currentAngle = state.startAngle + state.curve.thetaTotal
      state.wheel?.setAngle(state.currentAngle)
      state.wheel?.setSpeed(0)
    }
    send({ type: 'SKIP' })
    state.phase = 'settling'
    highlightWinner()
  } else if (e.code === 'KeyR' && e.ctrlKey) {
    send({ type: 'RESET' })
    state.phase = 'idle'
  }
})

resultEl.addEventListener('click', () => {
  send({ type: 'CONFIRM' })
  state.phase = 'idle'
  state.wheel?.setHighlight(-1, false)
  refreshWheelNames()
})

// ─────────────────────────────────────────────────────────────
// 启动
// ─────────────────────────────────────────────────────────────
async function boot(): Promise<void> {
  try {
    state.info = await window.lottery.getInfo()
  } catch (err) {
    console.error('[boot] 无法获取运行时信息', err)
  }

  // 初始化转盘
  try {
    const size = Math.min(stageEl.clientHeight, stageEl.clientWidth) * 0.92
    const wheel = new WheelRenderer()
    const enabled = state.people.filter((p) => p.enabled)
    const geo = computeGeometry(enabled.length)
    const q = initQueue(0, enabled.length, geo.slots)

    await wheel.init(wheelHost, {
      size: Math.max(320, size),
      names: q.slots.map((i) => enabled[i]!.name),
    })
    state.wheel = wheel
    state.currentAngle = 0
  } catch (err) {
    console.error('[boot] 转盘初始化失败', err)
    state.ctx = {
      ...state.ctx,
      error: `转盘初始化失败: ${err instanceof Error ? err.message : String(err)}`,
    }
  }

  render()
  state.rafId = requestAnimationFrame(loop)
}

boot()
