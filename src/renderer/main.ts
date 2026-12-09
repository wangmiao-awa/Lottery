/**
 * 渲染进程入口（M0 骨架）。
 *
 * M0 目标：验证状态机 + 领域层能跑通完整流程。
 * M2 会把中间的占位符替换为真正的 PixiJS 转盘。
 */

import { draw } from '../domain/draw.ts'
import { applyDrawMarks, isEpochComplete } from '../domain/policy.ts'
import { initialContext, transition, type MachineContext } from '../app/machine.ts'
import type { MachineEffect } from '../app/machine.ts'
import type { Person } from '../domain/types.ts'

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

const state = {
  people: makeDemoPeople(50),
  ctx: initialContext({ mode: 'single', celebrate: false }) as MachineContext,
  info: null as AppInfo | null,
}

// ─────────────────────────────────────────────────────────────
// DOM
// ─────────────────────────────────────────────────────────────
const root = document.getElementById('root')!

root.innerHTML = `
  <div class="app">
    <div class="stage">
      <div class="wheel-placeholder" id="wheel">M0 骨架 · 转盘占位</div>
      <div class="error-banner" id="error" style="display:none"></div>
    </div>
    <div class="bar">
      <button class="primary" id="btn">开始</button>
      <span class="status" id="status">idle</span>
      <div class="bar-spacer"></div>
      <div class="meta" id="meta">加载中…</div>
    </div>
  </div>
`

const wheelEl = document.getElementById('wheel')!
const btnEl = document.getElementById('btn') as HTMLButtonElement
const statusEl = document.getElementById('status')!
const metaEl = document.getElementById('meta')!
const errorEl = document.getElementById('error')!

// ─────────────────────────────────────────────────────────────
// 渲染
// ─────────────────────────────────────────────────────────────
function render(): void {
  const { ctx } = state

  statusEl.textContent = ctx.state
  wheelEl.classList.toggle('spinning', ctx.state !== 'idle')

  if (ctx.winner) {
    wheelEl.textContent = ctx.winner.name
    wheelEl.classList.add('result')
  } else {
    wheelEl.textContent = 'M0 骨架 · 转盘占位'
    wheelEl.classList.remove('result')
  }

  btnEl.textContent = ctx.state === 'idle' ? '开始' : '停止'
  btnEl.disabled = ctx.state === 'settling' || ctx.state === 'revealed'

  errorEl.style.display = ctx.error ? 'block' : 'none'
  if (ctx.error) errorEl.textContent = ctx.error

  if (state.info) {
    const enabled = state.people.filter((p) => p.enabled).length
    metaEl.innerHTML =
      `<strong>v${state.info.version}</strong> · ${ctx.mode} · 第 ${ctx.epoch} 轮<br>` +
      `在场 ${enabled} 人 · ${state.info.root}`
  }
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
    case 'DRAW': {
      // 结果先行：领域层先算出中奖者，动画只负责演出
      try {
        const { record, winner } = draw(state.people, state.ctx.mode, state.ctx.epoch)
        state.ctx = { ...state.ctx, record, winner }
      } catch (err) {
        state.ctx = {
          ...state.ctx,
          state: 'idle',
          error: err instanceof Error ? err.message : String(err),
        }
      }
      break
    }
    case 'PERSIST_CONFIRMED': {
      const { record, winner, mode, epoch } = state.ctx
      if (record && winner) {
        applyDrawMarks(state.people, winner.id, mode, epoch, Date.now())
        if (mode === 'permanent' && isEpochComplete(state.people, epoch)) {
          console.log('[draw] 本轮已全部抽完')
        }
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

/** 模拟动画时长（M2 由真实渲染驱动） */
const PHASE_MS = { decelerating: 1200, settling: 500 }

function advanceAutomatically(): void {
  const s = state.ctx.state
  if (s === 'decelerating') {
    setTimeout(() => send({ type: 'PHASE_END', phase: 'decelerating' }), PHASE_MS.decelerating)
  } else if (s === 'settling') {
    setTimeout(() => send({ type: 'SETTLED' }), PHASE_MS.settling)
  }
}

// ─────────────────────────────────────────────────────────────
// 交互
// ─────────────────────────────────────────────────────────────
btnEl.addEventListener('click', () => {
  if (state.ctx.state === 'idle') {
    send({ type: 'START' })
    advanceAutomatically()
  } else if (state.ctx.state === 'spinning') {
    send({ type: 'STOP' })
    advanceAutomatically()
  }
})

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    e.preventDefault()
    btnEl.click()
  } else if (e.code === 'Escape') {
    send({ type: 'SKIP' })
    advanceAutomatically()
  } else if (e.code === 'KeyR' && e.ctrlKey) {
    send({ type: 'RESET' })
  }
})

// 结果揭示后点击转盘回到 idle
wheelEl.addEventListener('click', () => {
  if (state.ctx.state === 'revealed' || state.ctx.state === 'celebrating') {
    send({ type: 'CONFIRM' })
  }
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
  render()
}

boot()
