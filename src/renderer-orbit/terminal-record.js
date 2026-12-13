/*
 * Adapted from https://github.com/ash-qw/dsh-theme-prts/tree/94cb266e84deed9934bc09130ddd485bd383d0a3
 * src/client/session-{resonance,electricity,path-effect}.js, scripts/session-sand-sheet.mjs,
 * src/assets/session-electricity-motion.js and src/styles/facility-vector.css.
 * MIT License, Copyright (c) 2026 dsh-theme-prts contributors. See bundled license.
 */
(() => {
  'use strict'

  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const styles = document.createElement('style')
  styles.textContent = `
    .prts-record-fx, .prts-record-fx * { pointer-events: none; }
    .prts-record-fx { display: none; }
    #app[data-skin="terminal"] .record-item > .prts-record-fx {
      display: block;
      position: absolute;
      inset: auto 8px 2px 10px;
      height: min(27px, 46%);
      z-index: 0;
      contain: strict;
      opacity: .98;
      transform: translate3d(var(--terminal-row-shift, 0px), 0, 0);
      transition: transform 220ms var(--terminal-spring, ease);
      color: #4169e1;
      --record-back: #8754ff;
      --record-core: #658dff;
      --record-front: #dcefff;
    }
    #app[data-skin="terminal"][data-prts-scheme="light"] .record-item > .prts-record-fx {
      --record-back: #833acb;
      --record-core: #6041d8;
      --record-front: #586fce;
    }
    .prts-record-fx > :is(canvas, svg) { display: block; width: 100%; height: 100%; }
    .prts-record-fx > .prts-record-bed {
      position: absolute;
      inset: auto 0 0;
      height: 3px;
      border-radius: 50% 50% 0 0 / 100% 100% 0 0;
      background: currentColor;
      box-shadow: 0 0 1px currentColor;
      opacity: .52;
    }
    .prts-record-bed::before {
      content: '';
      position: absolute;
      inset: -1.6px 0 0;
      border-radius: inherit;
      background:
        radial-gradient(ellipse .78px .65px at 1px 1px, currentColor 55%, transparent) 0 0 / 5.7px 2.3px,
        radial-gradient(ellipse .62px .82px at 2px .9px, currentColor 50%, transparent) 1px .5px / 8.3px 2.7px,
        radial-gradient(circle .6px at 3px 1px, currentColor 55%, transparent) 0 .9px / 3.9px 2.1px;
    }
    .prts-record-fx path {
      fill: none;
      stroke-width: .75;
      stroke-miterlimit: 2;
      vector-effect: non-scaling-stroke;
    }
    .prts-record-fx .prts-record-wings { stroke: var(--record-back); opacity: .6; }
    .prts-record-fx .prts-record-arc { stroke-width: 1.2; filter: drop-shadow(0 0 1.7px var(--record-back)); }
    .prts-record-fx .prts-record-highlight {
      stroke: var(--record-front);
      mask-image: linear-gradient(to right, transparent, black 42%, black 58%, transparent);
      mask-repeat: no-repeat;
      mask-origin: fill-box;
      mask-clip: stroke-box;
    }
    @media (prefers-reduced-motion: reduce) {
      #app[data-skin="terminal"] .record-item > .prts-record-fx { transition: none; }
      .prts-record-fx > canvas { display: none; }
    }`

  const strikes = [
    [.20, .83, .20], [1.72, .24, .81], [2.02, .97, .53], [3.48, .43, .20],
    [4.06, .84, .81], [4.53, .27, .20], [5.46, .46, .81], [5.76, .23, .20], [6.03, 1, .53],
    [8.06, .72, .20], [9.72, .22, .81], [10.04, .86, .53], [10.56, .35, .81], [11.52, .57, .20],
    [12.18, .86, .81], [13.48, .38, .20], [13.80, .49, .81], [14.10, .68, .20], [14.43, 1, .53],
    [16.25, .58, .81], [17.05, .93, .53], [18.73, .32, .20], [19.05, .70, .81],
    [20.03, .48, .20], [20.60, .42, .81], [21.10, .54, .53], [21.50, .67, .20], [21.84, .80, .81], [22.12, 1, .53],
  ]

  // Rasterize just the current 240 × 32 cell of the upstream 360-frame sand sheet.
  // Fixed buffers keep both the number of particles and the redraw cost independent of DPR.
  function resonance(layer) {
    const canvas = document.createElement('canvas')
    const bed = document.createElement('div')
    bed.className = 'prts-record-bed'
    layer.append(canvas, bed)
    const width = canvas.width = 240
    const height = canvas.height = 32
    const ctx = canvas.getContext('2d')
    const image = ctx.createImageData(width, height)
    const pixels = image.data
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = 0x41
      pixels[i + 1] = 0x69
      pixels[i + 2] = 0xe1
    }

    let seed = 1867
    function random() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed / 4294967296
    }
    const grains = Array.from({ length: 1750 }, (_, i) => ({
      position: (i + random()) / 1750,
      response: .04 + .96 * random() ** 1.35,
      opacity: (.60 + random() * .24) * (.9 + i % 3 * .04),
      onset: 0, landing: 0, speed: 0,
    }))
    const loopSeed = seed
    const gravity = 200
    const beat = 60 / 96
    let nextStrike = 0
    function strike([at, force, center]) {
      const onset = at * beat
      for (const grain of grains) {
        if (grain.landing > onset || random() > .5 + .4 * force) continue
        const distance = (grain.position - center) / .32
        const impact = Math.max(0, 1 - distance ** 2) ** 2
        const peak = (7 + 18 * impact) * force * grain.response
        grain.onset = onset
        grain.speed = Math.sqrt(2 * gravity * peak)
        grain.landing = onset + 2 * grain.speed / gravity
      }
    }
    function draw(time) {
      while (nextStrike < strikes.length && strikes[nextStrike][0] * beat <= time) strike(strikes[nextStrike++])
      for (let i = 3; i < pixels.length; i += 4) pixels[i] = 0
      for (const grain of grains) {
        if (grain.landing <= time) continue
        const t = time - grain.onset
        const rise = grain.speed * t - gravity * t * t / 2
        const x = Math.min(width - 1, grain.position * width)
        const y = height - rise * height / 26
        const ix = Math.floor(x), iy = Math.floor(y)
        for (let dy = 0; dy < 2 && iy + dy < height; dy++) {
          for (let dx = 0; dx < 2 && ix + dx < width; dx++) {
            const coverage = (1 - Math.abs(x - ix - dx)) * (1 - Math.abs(y - iy - dy))
            const index = 4 * ((iy + dy) * width + ix + dx) + 3
            pixels[index] += Math.round((255 - pixels[index]) * coverage * grain.opacity)
          }
        }
      }
      ctx.putImageData(image, 0, 0)
    }

    let frame, previous, elapsed = 0, lastCell = -1
    function tick(now) {
      elapsed += Math.min(100, now - (previous ?? now))
      previous = now
      // Avoid falling one cell behind at exact 24 Hz boundaries due to floating-point drift.
      const cell = Math.floor(elapsed * 24 / 1000 + 1e-7) % 360
      if (cell < lastCell) {
        seed = loopSeed
        nextStrike = 0
        for (const grain of grains) grain.landing = 0
      }
      if (cell !== lastCell) draw(cell / 24)
      lastCell = cell
      frame = requestAnimationFrame(tick)
    }
    return {
      play() { frame ??= requestAnimationFrame(tick) },
      pause() {
        cancelAnimationFrame(frame)
        frame = previous = undefined
      },
    }
  }

  // Two (center, radius, rise) wings, highlight bounds, then (x, rise) pairs.
  const poses = [
    [35, 6, 3, 146, 14, 4, 110, 155, 56, 1, 58, -1, 78, -1, 91, 3, 100, 1, 104, 5, 109, 0, 120, 1, 122, -1, 128, 1],
    [48, 12, 5, 135, 8, 4, 103, 145, 86, 0, 90, 9, 95, 2, 96, 7, 97, 19, 98, 24, 99, 17, 100, 6, 101, 1, 124, -1, 126, 1, 148, 2, 151, -1, 160, -1, 164, 4, 165, 0],
    [41, 20, 7, 143, 12, 6, 101, 156, 59, 1, 61, -1, 76, -1, 85, 2, 88, 7, 92, 2, 95, 3, 98, 14, 101, 1, 107, 2, 114, -1, 119, 1, 130, -1],
    [39, 20, 10, 148, 15, 10, 89, 130, 63, 1, 72, -1, 81, 0, 87, 4, 95, 3, 97, 6, 104, 1, 110, 2, 114, -1, 129, 2, 142, -1],
    [46, 13, 10, 142, 14, 9, 80, 144, 21, -1, 26, 3, 28, 0, 36, -1, 42, 1, 72, -1, 74, 1, 86, 0, 97, 4, 104, 1, 110, 3, 125, -1],
    [46, 14, 8, 137, 15, 9, 44, 136, 40, -1, 42, 1, 85, 0, 97, 2, 117, -1],
    [43, 4, 8, 138, 8, 10, 63, 98, 40, -1, 45, 1, 48, 10, 60, 11, 62, 10, 65, 1, 70, 0, 89, 1, 95, 4, 124, 0, 127, 10, 128, 11, 130, 11, 133, 0],
    [51, 6, 9, 131, 5, 10, 73, 100, 38, -1, 42, 3, 50, 0, 55, 1, 58, 10, 68, 8, 76, 0, 101, 5, 118, -1, 121, 10, 125, 10, 128, -1],
    [37, 0, 0, 142, 0, 0, 66, 98, 38, -1, 42, 4, 48, 0, 58, 0, 61, 4, 72, 0, 96, 1, 100, 4, 121, -1],
    [31, 4, 2, 142, 0, 0, 52, 89, 72, 1, 78, -1, 97, 2, 100, 5, 118, -1],
    [26, 4, 5, 133, 11, 3, 38, 87, 34, -1, 45, 2, 48, -1, 56, 1, 81, -1, 90, 3, 98, 1, 102, 6, 109, 0, 146, 1, 151, -1, 157, 0, 160, 4, 164, 4, 165, 0],
    [52, 5, 4, 155, 7, 6, 38, 91, 28, -1, 31, 5, 37, 0, 46, 2, 49, -1, 54, 1, 81, -1, 92, 3, 99, 1, 102, 6, 109, 0, 117, -1],
    [56, 5, 4, 149, 13, 9, 36, 89, 31, -1, 40, 2, 46, -1, 50, 2, 53, -1, 59, 2, 89, 0, 97, 2, 100, 7, 109, 0, 132, 2, 141, -1],
    [48, 3, 6, 137, 12, 9, 45, 96, 35, -1, 37, 0, 40, 8, 44, 6, 47, 0, 88, 0, 96, 2, 101, 7, 104, 6, 107, 0],
    [51, 8, 9, 131, 7, 8, 41, 90, 57, 1, 68, -1, 72, 1, 78, -1, 80, 1, 88, 0, 93, 5, 101, 4, 105, 0],
    [42, 4, 9, 153, 3, 6, 61, 89, 22, -1, 28, 0, 31, 4, 36, 1, 40, 8, 43, 1, 44, 3, 45, 9, 46, 9, 48, 0, 54, -1, 57, 12, 60, 11, 63, 0, 86, 0, 95, 7, 98, 6, 100, 2, 101, 5, 102, 15, 103, 20, 104, 15, 105, 6, 106, 2, 122, 0, 125, 11, 127, 12, 130, 0],
    [56, 8, 4, 142, 0, 0, 40, 97, 36, 0, 40, 4, 53, -2, 81, -1, 87, 0, 92, 4, 97, 2, 100, 13, 101, 13, 104, 1],
    [48, 11, 4, 137, 5, 5, 54, 90, 36, 0, 40, 2, 50, -1, 62, 1, 82, -1, 92, 4, 97, 3, 98, 5, 100, 18, 103, 2, 135, 1, 137, -1],
    [56, 7, 6, 127, 5, 6, 102, 133, 26, -1, 39, 2, 49, -1, 87, 0, 94, 4, 98, 2, 100, 11, 101, 10, 102, 4, 103, 2, 108, 0],
    [53, 7, 3, 143, 10, 2, 102, 157, 81, -1, 96, 1, 97, 4, 99, 16, 100, 18, 101, 16, 104, 3, 109, 0, 114, 2, 125, -1, 129, 1, 133, -1],
    [32, 8, 6, 153, 4, 5, 102, 153, 86, 0, 91, 2, 95, 9, 98, 10, 100, 18, 101, 17, 104, 5, 110, 0, 114, 3, 120, -1, 128, 1, 134, -1],
    [37, 4, 5, 147, 6, 6, 115, 153, 19, -1, 39, 2, 51, -1, 58, 1, 65, -1, 79, 1, 81, -1, 92, 2, 95, 7, 98, 7, 100, 13, 108, 1, 116, 2, 129, -1, 132, 2, 143, -1, 160, -1, 164, 2, 165, 0],
    [48, 9, 6, 138, 6, 6, 117, 151, 34, -1, 38, 3, 43, -1, 57, -1, 59, 1, 78, -1, 91, 2, 94, 5, 105, 5, 108, 1, 112, 0, 115, 7, 118, 2, 123, 2, 126, -1, 135, 1, 139, -1, 161, 0, 164, 4, 165, 0],
    [35, 13, 10, 144, 19, 10, 117, 153, 35, 0, 39, 2, 43, -1, 56, -1, 58, 1, 60, -1, 67, 1, 79, -1, 82, 2, 96, 4, 100, 2, 107, 4, 110, 1, 119, 0, 125, 2, 128, -1, 135, 1, 161, 0, 163, 2],
    [42, 19, 10, 142, 20, 10, 115, 151, 80, 0, 83, 17, 86, 2, 88, 1, 91, 4, 94, 2, 108, 4, 111, 1, 116, 5, 118, 2, 131, -1],
    [38, 10, 9, 139, 17, 10, 125, 154, 45, 0, 48, 10, 51, 0, 54, -1, 55, -1, 58, 10, 60, 8, 61, 3, 66, -1, 80, 0, 87, 5, 114, 1, 122, 10, 123, 10, 126, 1, 131, -1],
    [50, 12, 9, 135, 12, 9, 92, 120, 60, -1, 61, 0, 63, 8, 64, 8, 66, -1, 78, 0, 83, 3, 89, 2, 92, 5, 97, 2, 108, 4, 114, 1, 123, 8, 126, 0, 130, -1],
    [51, 14, 8, 132, 9, 7, 91, 121, 73, -1, 77, 2, 89, 2, 92, 5, 99, 2, 106, 5, 111, 1, 116, 1, 122, 7, 123, 7, 126, 0, 144, -1, 152, 2],
    [55, 6, 6, 130, 5, 5, 83, 113, 43, 1, 60, -1, 69, 1, 72, -1, 77, 2, 87, 1, 93, 6, 107, 1, 115, 1, 118, 5, 123, 5, 129, 0],
    [52, 8, 2, 127, 3, 4, 73, 109, 33, -1, 42, 1, 44, -1, 59, -1, 74, 2, 90, 1, 92, 4, 97, 2, 105, 4, 107, 2, 110, 10, 113, 10, 119, 16, 121, 14, 123, 16, 126, 1, 128, 0, 144, -1, 151, 2, 161, 0, 164, 4, 165, 0],
    [26, 4, 7, 144, 3, 2, 50, 115, 14, 0, 18, 4, 21, 4, 24, -1, 35, 1, 64, -1, 69, 2, 87, 1, 104, 6, 109, 4, 115, 6, 118, 19, 120, 19, 123, 24, 126, 1, 146, -1, 153, 1, 156, 5, 163, 5, 165, 0],
    [28, 9, 7, 155, 9, 8, 68, 100, 60, -1, 63, 1, 65, -1, 73, 3, 75, 1, 99, 3, 102, 13, 108, 13, 113, 19, 119, 17, 122, 24, 123, 23, 124, 17, 125, 6, 126, 1, 146, -1, 149, 1, 162, 0, 164, 3, 165, 0],
    [32, 14, 9, 151, 11, 8, 44, 83, 41, 1, 58, -1, 69, 1, 72, 4, 80, 0, 85, 4, 99, 1, 103, 6, 107, 7, 114, 24, 118, 24, 122, 15, 125, 2, 127, 0, 148, 0, 150, 2, 161, 0, 163, 3, 165, 0],
    [37, 11, 9, 145, 18, 8, 52, 93, 45, 0, 48, 7, 50, 7, 54, 0, 57, -1, 69, 0, 72, 6, 80, 1, 90, 3, 99, 1, 105, 6, 107, 11, 108, 11, 110, 5, 111, 8, 112, 18, 113, 24, 115, 11, 116, 9, 120, 10, 124, 1, 162, 0, 164, 2, 165, 0],
    [58, 7, 9, 138, 12, 8, 51, 93, 42, 1, 48, -1, 50, 7, 51, 7, 53, -1, 63, -1, 69, 4, 77, 1, 91, 1, 94, 10, 97, 0, 100, 1, 104, 15, 107, 19, 109, 17, 112, 23, 114, 22, 118, 2, 123, 3, 125, 11, 126, 11, 129, 0],
    [53, 13, 8, 133, 10, 7, 40, 93, 50, 1, 56, -1, 66, 1, 69, 5, 74, 1, 92, 1, 96, 5, 101, 4, 104, 15, 108, 21, 115, 16, 120, 2, 124, 0],
    [55, 7, 5, 138, 10, 5, 33, 96, 46, -1, 48, 1, 66, 0, 69, 3, 76, 0, 80, 3, 89, 1, 96, 3, 99, 10, 103, 9, 110, 18, 113, 7, 116, 1, 122, 1, 125, 10, 127, 10, 130, 1, 138, -1],
    [52, 12, 5, 128, 5, 4, 52, 96, 58, -1, 62, 2, 80, 3, 84, 1, 87, 4, 100, 2, 104, 4, 107, 12, 109, 14, 111, 11, 113, 4, 116, 1],
    [56, 6, 4, 128, 5, 4, 24, 66, 34, -1, 37, 1, 63, 1, 65, 3, 73, 1, 79, 4, 86, 1, 91, 3, 105, 2, 106, 7, 107, 17, 108, 21, 110, 23, 111, 22, 112, 16, 113, 6, 114, 2, 118, 0, 162, 0, 164, 3, 165, 0],
    [28, 10, 6, 156, 7, 5, 21, 61, 30, -1, 40, 3, 45, -1, 56, -1, 59, 1, 62, 10, 65, 10, 68, 4, 72, 3, 74, 9, 78, 15, 80, 6, 83, 0, 89, 0, 91, 3, 101, 1, 105, 4, 106, 8, 107, 20, 108, 26, 109, 26, 110, 20, 111, 8, 112, 2, 114, 3, 116, 0, 161, 0, 164, 4, 165, 0],
    [35, 16, 8, 150, 14, 7, 42, 103, 30, -1, 37, 1, 39, 4, 44, 0, 58, 1, 60, 4, 101, 0, 104, 1, 105, 6, 107, 25, 110, 24, 113, 4, 116, 1, 122, -1, 161, 0, 164, 4, 165, 0],
    [34, 10, 7, 146, 22, 8, 67, 103, 30, -1, 42, 1, 45, 10, 48, 0, 49, -1, 54, -1, 60, 5, 63, 2, 75, 3, 79, 1, 90, 1, 93, 4, 96, 0, 99, 0, 102, 1, 108, 21, 110, 18, 114, 2, 119, -1],
    [42, 20, 7, 144, 21, 9, 67, 104, 40, 2, 54, -1, 64, 4, 71, 1, 77, 3, 100, 0, 104, 2, 108, 20, 111, 17, 114, 4, 117, 0],
    [37, 11, 6, 144, 16, 8, 77, 106, 46, 1, 49, 10, 53, 10, 55, 6, 56, 10, 58, 10, 60, 16, 62, 14, 67, 16, 69, 13, 74, 12, 78, 2, 100, 2, 102, 6, 105, 3, 106, 6, 107, 15, 108, 20, 111, 16, 114, 3, 117, -1, 127, -1, 129, 8, 130, 8, 132, 1, 140, -1],
    [51, 5, 8, 137, 16, 7, 69, 103, 36, 0, 39, 3, 42, 1, 44, 8, 46, 11, 49, -1, 51, -1, 54, 2, 57, 8, 59, 15, 65, 21, 69, 5, 71, 1, 103, 2, 105, 0, 108, 17, 110, 5, 111, 3, 119, -1, 126, 1],
    [46, 4, 6, 137, 7, 6, 69, 103, 40, 2, 48, -1, 51, 10, 60, 12, 62, 14, 65, 22, 66, 17, 67, 8, 68, 4, 75, 0, 102, 1, 103, 3, 105, 14, 106, 15, 107, 14, 110, 3, 117, -1, 121, -1, 124, 10, 129, 10, 132, -1],
    [54, 3, 4, 135, 12, 6, 68, 103, 52, 0, 55, 2, 58, 15, 60, 20, 65, 18, 68, 4, 74, 1, 101, 1, 103, 6, 104, 14, 105, 18, 106, 17, 108, 7, 109, 5, 114, 3, 117, -1],
    [25, 4, 3, 132, 12, 4, 112, 153, 52, 1, 55, 6, 58, 17, 61, 18, 64, 14, 67, 3, 72, 4, 77, 1, 92, -1, 102, 1, 106, 10, 111, 2, 122, -1, 144, -1, 146, 1, 151, -1, 162, 2],
    [26, 10, 3, 138, 16, 4, 118, 154, 52, 1, 55, 16, 58, 15, 61, 7, 67, 1, 84, 0, 86, 2, 93, 0, 101, 2, 107, 7, 110, 2, 123, -1, 133, 1, 152, -1, 155, 3],
    [32, 12, 5, 143, 18, 6, 102, 154, 52, 1, 53, 2, 55, 11, 57, 10, 60, 17, 63, 2, 67, 1, 90, 0, 100, 2, 102, 7, 105, 8, 112, 0, 117, 1, 119, -1, 143, -1, 145, 1, 152, -1, 157, 0, 160, 4, 163, 4, 165, 0],
    [39, 14, 6, 146, 18, 7, 62, 101, 19, 0, 24, 4, 28, 0, 45, 3, 51, 1, 55, 7, 57, 7, 60, 14, 63, 3, 73, 3, 76, 0, 83, -1, 85, 1, 98, 0, 104, 7, 114, 0, 141, -1, 147, 1, 152, -1, 159, 0, 162, 4, 165, 0],
    [40, 19, 6, 145, 21, 7, 102, 141, 56, 1, 60, 3, 62, 8, 67, 2, 74, 4, 78, 1, 92, 0, 98, 0, 103, 5, 114, 0, 122, 1, 124, -1],
    [34, 11, 5, 141, 19, 7, 66, 101, 42, 0, 45, 10, 52, 10, 55, 1, 94, 0, 96, 2, 99, 0, 103, 7, 106, 2, 115, 0, 121, 2, 126, -1],
    [41, 13, 5, 137, 6, 7, 72, 116, 51, 0, 54, 13, 55, 13, 58, 2, 70, 1, 73, 5, 76, 1, 98, 1, 103, 7, 106, 3, 116, 0, 123, 2, 126, 10, 130, 10, 133, -1, 141, -1, 145, 5, 147, 5, 150, 0, 154, 3],
    [49, 16, 5, 137, 15, 6, 73, 99, 51, 0, 55, 3, 64, 4, 69, 1, 93, 0, 99, 1, 101, 6, 117, 0],
    [48, 4, 4, 129, 16, 5, 44, 98, 44, 1, 47, -1, 53, 4, 60, 5, 74, 1, 98, 1, 102, 5, 106, 1, 116, 0, 143, 0, 145, 2, 148, 0],
    [58, 3, 4, 128, 6, 5, 58, 83, 48, 0, 51, 3, 64, 4, 85, -1, 97, 2, 102, 7, 107, 1, 113, 0, 135, -1, 145, 2, 148, 0],
    [25, 8, 2, 130, 7, 5, 39, 93, 49, 0, 54, 3, 72, 3, 75, 0, 95, 1, 98, 9, 100, 6, 103, 8, 107, 1, 112, 2, 114, 0, 137, -1, 143, 0, 145, 3, 149, 0, 160, 2],
    [27, 10, 4, 128, 5, 4, 38, 95, 53, 0, 56, 3, 78, 0, 99, 1, 101, 4, 120, -1, 139, -1, 145, 2, 156, 0, 158, 3, 162, 3, 165, 0],
    [30, 10, 4, 145, 11, 5, 37, 63, 62, 1, 64, 3, 78, 0, 94, 1, 96, 4, 127, -1, 152, 0, 160, 4, 165, 0],
    [32, 9, 5, 144, 14, 5, 64, 92, 19, 0, 22, 2, 33, 0, 42, 3, 61, 0, 63, 8, 64, 9, 69, 1, 83, 1, 85, -1, 95, 3, 107, 1, 110, 4, 117, -1, 154, 0, 157, 4, 164, 3, 165, 0],
    [50, 11, 6, 144, 12, 6, 40, 100, 34, 0, 37, 4, 39, 4, 42, -1, 46, -1, 49, 2, 61, 0, 64, 3, 86, -1, 95, 2, 108, 2, 117, -1, 131, 2, 151, -1, 156, 4, 159, 0],
    [49, 12, 5, 141, 20, 5, 66, 99, 28, 0, 34, 4, 39, 0, 60, 0, 66, 4, 75, 0, 105, 1, 108, 4, 110, 1, 117, -1],
    [48, 12, 5, 139, 17, 6, 24, 63, 32, 0, 35, 2, 44, -1, 46, 1, 58, 1, 61, 2, 64, 15, 67, 17, 68, 16, 71, 2, 80, -1, 106, 2, 125, -1, 137, -1, 143, 2, 145, 0],
    [50, 13, 4, 132, 9, 5, 72, 101, 31, 0, 34, 3, 57, 0, 61, 1, 65, 14, 67, 13, 69, 4, 72, 1, 94, 0, 108, 3, 114, -1, 130, -1, 142, 2, 151, 0, 154, 4, 158, 0],
    [50, 12, 5, 133, 11, 5, 70, 133, 32, 0, 35, 3, 44, -1, 58, 0, 64, 5, 66, 12, 69, 3, 75, -1, 104, 1, 108, 4, 112, -1],
    [47, 9, 4, 133, 12, 4, 67, 101, 53, 0, 61, 2, 64, 14, 65, 12, 67, 2, 71, 0, 97, 0, 108, 5, 117, -1, 121, 1],
    [53, 5, 4, 132, 5, 5, 70, 126, 55, 1, 61, 3, 62, 5, 65, 20, 66, 16, 67, 6, 68, 2, 71, 0, 78, -1, 90, 2, 94, 0, 110, 2, 113, -1, 123, 2, 127, 2, 129, -1],
    [34, 3, 2, 126, 3, 4, 102, 149, 56, 1, 61, 3, 64, 14, 65, 12, 66, 5, 67, 2, 81, -1, 107, 4, 113, -1, 121, 1, 133, -1, 138, 1, 140, -1],
    [37, 5, 3, 151, 7, 4, 100, 150, 58, 2, 63, 6, 64, 9, 65, 17, 66, 16, 67, 6, 68, 1, 70, 0, 97, 0, 105, 2, 107, 5, 114, 0, 127, -1, 134, -1, 138, 2, 157, 0, 159, 3, 165, 0],
    [36, 9, 4, 141, 4, 4, 105, 145, 59, 2, 60, 3, 62, 15, 63, 18, 65, 15, 68, 2, 75, -1, 79, 1, 96, 0, 105, 4, 118, -1, 144, 0, 146, 3, 151, 0, 155, 0, 158, 3, 163, 0],
    [42, 11, 4, 141, 17, 4, 112, 144, 60, 2, 61, 7, 62, 16, 63, 20, 66, 5, 69, 0, 97, 0, 106, 6, 111, 0, 122, -1, 156, 0, 158, 2],
    [44, 11, 4, 138, 14, 4, 111, 145, 19, 0, 32, 3, 34, 0, 56, 1, 58, 2, 61, 11, 64, 2, 69, 0, 98, 0, 105, 3, 118, -1],
    [53, 3, 3, 136, 13, 4, 110, 139, 40, 0, 47, 4, 52, 1, 65, 2, 69, 0, 100, 2, 110, 0],
  ]

  const arcWidth = 176
  function electricityPaths(pose) {
    const points = [[0, 0]]
    for (let i = 8; i < pose.length; i += 2) points.push([pose[i], -pose[i + 1]])
    points.push([arcWidth, 0])
    function yAt(x) {
      const i = points.findIndex(point => point[0] >= x)
      if (i < 1) return 0
      const [x0, y0] = points[i - 1]
      const [x1, y1] = points[i]
      return +(y0 + (y1 - y0) * (x - x0) / (x1 - x0)).toFixed(2)
    }
    function wing(center, radius, rise) {
      const left = center - radius, right = center + radius
      const peak = yAt(center) - rise
      return `M ${left} ${yAt(left)} Q ${center - radius * .5} ${peak} ${center} ${peak} T ${right} ${yAt(right)}`
    }
    const [lc, lr, lh, rc, rr, rh] = pose
    const line = Array.from({ length: arcWidth + 1 }, (_, x) => `${x} ${yAt(x)}`).join(' L ')
    return [wing(lc, lr, lh) + ' ' + wing(rc, rr, rh), 'M ' + line]
  }

  let arcFrames
  function buildArcFrames() {
    const loop = [...poses.slice(15), ...poses.slice(0, 15)]
    const paths = loop.map(electricityPaths)
    const samples = loop.map(pose => {
      let rise = 0
      for (let i = 9; i < pose.length; i += 2) rise = Math.max(rise, pose[i])
      return { start: pose[6], width: pose[7] - pose[6], intensity: Math.min(1, rise / 22) }
    })
    const highlights = samples.map((_, index) => {
      let start = 0, width = 0, intensity = 0
      for (const [i, weight] of [1, 2, 3, 4, 3, 2, 1].entries()) {
        const sample = samples[(index + i - 3 + samples.length) % samples.length]
        start += sample.start * weight / 16
        width += sample.width * weight / 16
        intensity += sample.intensity * weight / 16
      }
      return { maskPosition: `${start}px 50%`, maskSize: `${width}px 64px`, opacity: .7 * intensity ** 2 }
    })
    // The core and its highlight use the same fixed x grid for native path interpolation.
    return [0, 1, 1].map((line, index) => {
      const frames = paths.map((pair, i) => ({
        d: `path("${pair[line]}")`, easing: 'ease-in-out', ...(index === 2 && highlights[i]),
      }))
      return [...frames, frames[0]]
    })
  }

  function electricity(layer) {
    const svg = tag => document.createElementNS('http://www.w3.org/2000/svg', tag)
    const root = svg('svg')
    root.setAttribute('viewBox', `0 -28 ${arcWidth} 34`)
    root.setAttribute('preserveAspectRatio', 'none')
    const gradient = svg('linearGradient')
    gradient.id = 'prts-record-gradient'
    gradient.setAttribute('gradientUnits', 'userSpaceOnUse')
    gradient.setAttribute('x2', arcWidth)
    for (const [offset, color, opacity] of [
      [0, 'back', 0], [.18, 'back', .85], [.53, 'core', 1], [.83, 'core', .85], [1, 'core', 0],
    ]) {
      const stop = svg('stop')
      stop.setAttribute('offset', offset)
      stop.setAttribute('stop-color', `var(--record-${color})`)
      stop.setAttribute('stop-opacity', opacity)
      gradient.append(stop)
    }
    root.append(gradient)
    arcFrames ??= buildArcFrames()
    const paths = ['wings', 'arc', 'highlight'].map((name, index) => {
      const path = svg('path')
      path.setAttribute('class', 'prts-record-' + name)
      const { d, easing, ...highlight } = arcFrames[index][0]
      path.style.d = d
      if (index === 1) path.setAttribute('stroke', `url(#${gradient.id})`)
      if (index === 2) Object.assign(path.style, highlight)
      root.append(path)
      return path
    })
    layer.append(root)
    let animations = []
    return {
      play() {
        if (!animations.length) {
          animations = paths.map((path, i) => path.animate(arcFrames[i], { duration: poses.length * 110, iterations: Infinity }))
        } else {
          for (const anim of animations) anim.play()
        }
      },
      pause() { for (const anim of animations) anim.pause() },
      dispose() { for (const anim of animations) anim.cancel() },
    }
  }

  let dispose
  function show(row, effect) {
    dispose?.()
    if (!row?.isConnected || (effect !== 'resonance' && effect !== 'electricity')) return
    const app = row.closest('#app[data-skin="terminal"]')
    if (!app) return
    if (!styles.isConnected) document.head.append(styles)
    const layer = document.createElement('div')
    layer.className = 'prts-record-fx'
    layer.setAttribute('aria-hidden', 'true')
    // Existing spans are positioned at the same stacking level and paint after this layer.
    row.prepend(layer)
    const motion = effect === 'resonance' ? resonance(layer) : electricity(layer)
    let visible = false
    function sync() {
      if (dispose !== cleanup) return
      if (!layer.isConnected || app.dataset.skin !== 'terminal') return cleanup()
      if (visible && !document.hidden && !reduced.matches) motion.play()
      else motion.pause()
    }
    const viewport = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      sync()
    })
    // Watch direct child changes along this branch only, including removal while paused.
    const removal = new MutationObserver(() => {
      if (!layer.isConnected || app.dataset.skin !== 'terminal') cleanup()
    })
    for (let node = row; node; node = node.parentNode) {
      removal.observe(node, node === app ? { childList: true, attributeFilter: ['data-skin'] } : { childList: true })
    }
    function cleanup() {
      viewport.disconnect()
      removal.disconnect()
      reduced.removeEventListener('change', sync)
      document.removeEventListener('visibilitychange', sync)
      motion.pause()
      motion.dispose?.()
      layer.remove()
      dispose = undefined
    }
    dispose = cleanup
    reduced.addEventListener('change', sync)
    document.addEventListener('visibilitychange', sync)
    viewport.observe(layer)
  }

  window.PRTSRecord = { show }
})()
