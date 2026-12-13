/*
 * Adapted from dsh-theme-prts at 74b7a200dfa51d53e25c803e0ee1f1750a688114
 * and 94cb266e84deed9934bc09130ddd485bd383d0a3:
 * src/client/startup-sequence.js, src/client/session-lifeline.js,
 * src/client/cursor-adapter.js.
 * https://github.com/ash-qw/dsh-theme-prts/tree/74b7a200dfa51d53e25c803e0ee1f1750a688114
 *
 * MIT License
 * Copyright (c) 2026 dsh-theme-prts contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of the software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * This license applies to code only. Third-party franchise-identifying material is
 * excluded as described in THIRD_PARTY_NOTICES.md in the upstream project.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
(() => {
  'use strict'

  const app = document.getElementById('app')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const enabled = () => app.dataset.skin === 'terminal'
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
  const svgNamespace = 'http://www.w3.org/2000/svg'
  const controls = [...document.querySelectorAll('[data-prts-option]')]
  const schemeButton = document.getElementById('prtsScheme')
  let prefs = window.LotteryDomain.terminalOptions()
  function restore(value) {
    prefs = window.LotteryDomain.terminalOptions(value)
    app.dataset.prtsScheme = prefs.scheme
    app.dataset.prtsGlass = prefs.glass
    app.dataset.prtsEffect = prefs.effect
    schemeButton.title = prefs.scheme === 'dark' ? '切换到日间模式' : '切换到夜间模式'
    schemeButton.setAttribute('aria-label', schemeButton.title)
    for (const field of controls) {
      const value = prefs[field.dataset.prtsOption]
      if (field.type === 'checkbox') field.checked = value
      else field.value = value
    }
  }
  function init(onError) {
    restore()
    function change(key, value) {
      restore({ ...prefs, [key]: value })
      if (key === 'effect' || key === 'scheme') useLatestRecord(app.querySelector('.record-item'))
      window.lottery?.saveSettings?.({ terminal: prefs }).catch(onError)
    }
    for (const field of controls) {
      field.addEventListener('change', () => change(field.dataset.prtsOption, field.type === 'checkbox' ? field.checked : field.value))
    }
    schemeButton.addEventListener('click', () => change('scheme', prefs.scheme === 'dark' ? 'light' : 'dark'))
  }
  let stopStartup

  function playStartup() {
    if (!enabled() || !prefs.boot || reduced.matches || document.hidden || stopStartup) return

    const overlay = document.getElementById('terminalStartup')
    const status = overlay.querySelector('.terminal-boot-status')
    const fill = overlay.querySelector('.terminal-boot-fill')
    const percent = overlay.querySelector('.terminal-boot-percent')
    const previousFocus = document.activeElement
    const wasInert = app.inert
    overlay.hidden = false
    app.inert = true
    overlay.focus({ preventScroll: true })
    let frame
    let stage = ''
    let nextStage = ''
    let stageChangedAt = 0
    let exitAt
    let readyAt

    function cancel(event) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      stopStartup()
    }

    stopStartup = () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('keydown', cancel, true)
      overlay.removeEventListener('click', stopStartup)
      overlay.hidden = true
      delete overlay.dataset.visible
      delete overlay.dataset.copyTransition
      delete overlay.dataset.exitContent
      delete overlay.dataset.exiting
      status.textContent = '初始化'
      fill.style.transform = ''
      percent.textContent = '000%'
      app.inert = wasInert
      if (previousFocus?.isConnected && !document.hidden) previousFocus.focus({ preventScroll: true })
      stopStartup = undefined
    }
    document.addEventListener('keydown', cancel, true)
    overlay.addEventListener('click', stopStartup, { once: true })

    const intro = 560
    const approach = 2400
    const finish = 260
    const exit = 470
    const completePadding = 40
    const approachProgress = elapsed => 90 * (1 - (1 - clamp(elapsed / approach, 0, 1)) ** 3)
    // The host is already ready at this point. Preserve the upstream curve's tangent at the splice.
    const splice = approachProgress(intro)
    const tangent = Math.min((100 - splice) * 3, 270 * (1 - intro / approach) ** 2 / approach * finish)
    let startedAt

    function tick(now) {
      startedAt ??= now
      const elapsed = now - startedAt
      if (elapsed >= 20) overlay.dataset.visible = ''
      const t = clamp((elapsed - intro) / finish, 0, 1)
      const progress = elapsed < intro ? approachProgress(elapsed)
        : splice * (2 * t ** 3 - 3 * t ** 2 + 1) + tangent * (t ** 3 - 2 * t ** 2 + t) + 100 * (-2 * t ** 3 + 3 * t ** 2)
      fill.style.transform = `scaleX(${(progress / 100).toFixed(4)})`
      percent.textContent = `${String(Math.round(progress)).padStart(3, '0')}%`
      const requested = t === 1 ? '终端就绪' : progress >= 68 ? '视觉层已上线' : progress >= 32 ? '载入界面' : '初始化观测台'
      if (requested !== stage) {
        if (!nextStage) {
          stageChangedAt = elapsed
          overlay.dataset.copyTransition = ''
        }
        nextStage = requested
      }
      if (nextStage && elapsed - stageChangedAt >= 90) {
        stage = nextStage
        nextStage = ''
        status.textContent = stage
        delete overlay.dataset.copyTransition
        if (stage === '终端就绪') readyAt = elapsed
      }
      if (readyAt !== undefined && elapsed >= Math.max(readyAt + 280, 1350 - exit - completePadding)) {
        if (exitAt === undefined) {
          exitAt = elapsed
          overlay.dataset.exitContent = ''
        }
        if (elapsed - exitAt >= 120) overlay.dataset.exiting = ''
        if (elapsed - exitAt >= exit + completePadding) {
          stopStartup()
          return
        }
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
  }

  // The upstream lifeline uses nine samples, overlapping sine flows and Catmull–Rom controls.
  function lifelinePath(time, strand) {
    const points = Array.from({ length: 9 }, (_, index) => {
      const u = index / 8
      const edgeEnvelope = Math.sin(Math.PI * u) ** .88
      const slowTurn = Math.sin(time * .43 + u * Math.PI * 1.16 + Math.sin(time * .13) * .48)
      const crossCurrent = Math.sin(time * -.29 + u * Math.PI * 2.42 + .7)
      const fineCurrent = Math.sin(time * .19 + u * Math.PI * 3.76 - .9)
      const sharedFlow = slowTurn * .52 + crossCurrent * .24 + fineCurrent * .08
      const fan = Math.sin(Math.PI * u) ** 1.35
      const separation = strand * (.15 + Math.sin(time * .31 + u * Math.PI * 1.48 + strand * .8) * .1)
      const drift = Math.sin(time * (.36 + strand * .021) + u * Math.PI * 2.18 + strand * 1.35) * .055
      const flow = edgeEnvelope * clamp(sharedFlow + fan * separation + drift, -.9, .9)
      return { x: 4 + 312 * u, y: 12 - 11 * flow }
    })
    const commands = ['M 4 12']
    for (let i = 0; i < points.length - 1; i++) {
      const previous = points[Math.max(0, i - 1)]
      const current = points[i]
      const next = points[i + 1]
      const following = points[Math.min(points.length - 1, i + 2)]
      commands.push('C ' + [
        current.x + (next.x - previous.x) / 6, current.y + (next.y - previous.y) / 6,
        next.x - (following.x - current.x) / 6, next.y - (following.y - current.y) / 6,
        next.x, next.y,
      ].map(value => value.toFixed(3)).join(' '))
    }
    return commands.join(' ')
  }

  let activeRow, lifeline, filaments = [], flowFrame, lastTime
  const staticTime = 2.4
  let flowTime = staticTime
  function paintLifeline() {
    filaments.forEach((layers, index) => {
      const path = lifelinePath(flowTime, index - 1)
      layers.forEach(layer => layer.setAttribute('d', path))
    })
  }
  function syncFlow() {
    if (activeRow?.isConnected && enabled() && !document.hidden && !reduced.matches) {
      flowFrame ??= requestAnimationFrame(tickFlow)
    } else {
      cancelAnimationFrame(flowFrame)
      flowFrame = undefined
      lastTime = undefined
      if (reduced.matches) {
        flowTime = staticTime
        paintLifeline()
      }
    }
  }
  function tickFlow(now) {
    flowFrame = undefined
    if (lastTime !== undefined && now - lastTime < 1000 / 30) { syncFlow(); return }
    const elapsed = Math.min(100, now - (lastTime ?? now))
    lastTime = now
    flowTime += elapsed / 1000
    paintLifeline()
    syncFlow()
  }
  function useLatestRecord(row) {
    if (activeRow) lifeline.remove()
    window.PRTSFacility.sync(enabled())
    window.PRTSRecord.show(enabled() ? row : null, enabled() ? prefs.effect : 'off')
    activeRow = enabled() && prefs.effect === 'lifeline' ? row : null
    filaments = []
    if (activeRow) {
      lifeline = document.createElementNS(svgNamespace, 'svg')
      lifeline.setAttribute('class', 'terminal-lifeline')
      lifeline.setAttribute('aria-hidden', 'true')
      lifeline.setAttribute('viewBox', '0 0 320 24')
      lifeline.setAttribute('preserveAspectRatio', 'none')
      filaments = ['back', 'middle', 'front'].map(strand => {
        const group = document.createElementNS(svgNamespace, 'g')
        group.setAttribute('data-strand', strand)
        lifeline.append(group)
        return ['halo', 'body', 'core'].map(layer => {
          const path = document.createElementNS(svgNamespace, 'path')
          path.setAttribute('data-layer', layer)
          group.append(path)
          return path
        })
      })
      activeRow.prepend(lifeline)
      flowTime = staticTime
      paintLifeline()
    }
    syncFlow()
  }

  const ripples = new Set()
  let artwork
  function createRippleMask() {
    const paths = [[-14, 58, .65], [76, 171, 1.05], [193, 252, .45], [277, 329, .8]].map(([start, end, weight]) => {
      const outer = [], inner = []
      for (let step = 0; step <= 24; step++) {
        const progress = step / 24
        const angle = (start + (end - start) * progress) * Math.PI / 180
        const width = .08 + weight * Math.sin(Math.PI * progress) ** 1.15
        const radius = 44 + .25 * Math.sin(3 * angle + .6)
        for (const [points, side] of [[outer, 1], [inner, -1]]) {
          points.push(`${(48 + Math.cos(angle) * (radius + side * width / 2)).toFixed(2)} ${(48 + Math.sin(angle) * (radius + side * width / 2)).toFixed(2)}`)
        }
      }
      return `M${outer.join('L')}L${inner.reverse().join('L')}Z`
    }).join('')
    return 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="${svgNamespace}" viewBox="0 0 96 96"><path d="${paths}" fill="white"/></svg>`)
  }
  function removeRipple(ripple) {
    if (!ripples.delete(ripple)) return
    ripple.getAnimations({ subtree: true }).forEach(animation => animation.cancel())
    ripple.remove()
  }
  app.addEventListener('pointerdown', event => {
    if (!enabled() || reduced.matches || document.hidden || event.button !== 0 || !event.isPrimary) return
    if (!event.target.closest('.wheel-area, .side-panel') || event.target.closest('button, input, select, a[href], label')) return
    while (ripples.size >= 3) removeRipple(ripples.values().next().value)
    const node = document.createElement('span')
    node.className = 'terminal-ripple'
    node.setAttribute('aria-hidden', 'true')
    artwork ??= createRippleMask()
    node.style.setProperty('--ripple-mask', `url("${artwork}")`)
    node.style.transform = `translate3d(${event.clientX - 80}px, ${event.clientY - 80}px, 0)`
    app.append(node)
    ripples.add(node)
    const animations = [12, -25, 38].map((rotation, index) => {
      const ring = document.createElement('span')
      node.append(ring)
      const peak = [.82, .5, .28][index]
      const scale = [1.45, 1.08, .78][index]
      return ring.animate([
        { transform: `rotate(${rotation}deg) scale(.14)`, opacity: 0 },
        { opacity: peak, offset: .08 },
        { opacity: peak * .22, offset: .62 },
        { transform: `rotate(${rotation + 8}deg) scale(${scale})`, opacity: 0 },
      ], { duration: 560, delay: index * 45, easing: 'cubic-bezier(.16,.7,.3,1)', fill: 'both' })
    })
    Promise.allSettled(animations.map(animation => animation.finished)).then(() => removeRipple(node))
  })

  const terrain = app.querySelector('.terminal-terrain')
  let particleIntensity = 100
  function setParticleIntensity(value) {
    if (!Number.isInteger(value) || value < 0 || value > 200) return
    particleIntensity = value
    if (!enabled()) return
    // Keep existing trajectories intact while dragging the slider.
    const count = Math.round(96 * value / 100)
    terrain.style.setProperty('--particle-brightness', .5 + value / 200)
    while (terrain.childElementCount > count) terrain.lastElementChild.remove()
    while (terrain.childElementCount < count) {
      const particle = document.createElement('span')
      particle.className = 'terminal-particle'
      const depth = Math.random()
      const duration = 19 - 11 * depth
      particle.style.left = `${Math.random() * 108 - 8}%`
      particle.style.top = `${Math.random() * 120}%`
      particle.style.setProperty('--size', `${1 + depth * 2}px`)
      particle.style.setProperty('--travel', `${18 + depth * 24}vh`)
      particle.style.setProperty('--light', .28 + depth * .52)
      particle.style.animationDuration = `${duration}s`
      particle.style.animationDelay = `${-Math.random() * duration}s`
      terrain.append(particle)
    }
  }

  function syncMotion() {
    terrain.hidden = !enabled()
    if (enabled()) setParticleIntensity(particleIntensity)
    if (!enabled() || reduced.matches || document.hidden) {
      stopStartup?.()
      for (const ripple of ripples) removeRipple(ripple)
    }
    syncFlow()
  }
  document.addEventListener('visibilitychange', syncMotion)
  reduced.addEventListener('change', syncMotion)
  window.LotteryTerminalEffects = { init, restore, playStartup, useLatestRecord, syncMotion, setParticleIntensity }
})()
