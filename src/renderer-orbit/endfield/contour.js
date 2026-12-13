/*
 * Canvas 2D terrain adapted from ymh0000123/dsh-theme-endfield, src/client/20-contour.js
 * https://github.com/ymh0000123/dsh-theme-endfield/blob/c7868c2870f0677f743f0a1825ef5f5b5e2e55a5/src/client/20-contour.js
 * Copyright (c) 2026 ymh0000123. MIT license, see adjacent LICENSE.
 */
function createContourPainter(canvas, contourSeed) {
  'use strict'

  let contourField = null
  let contourGeom = null
  let contourPaths = []
  let previousPhase = null
  // Rasterize the many small paths off the compositor's GPU queue as well.
  const ctx = canvas.getContext('2d', { willReadFrequently: true })

  const CONTOUR_STEP = 6      // balanced sampling/detail point for 1px contour strokes
  const CONTOUR_LEVELS = 20
  const CONTOUR_SPAN = 1.45   // levels span [-SPAN, +SPAN]
  const CONTOUR_MAX_CELLS = 60000
  const CONTOUR_MIN_BUMPSAMPLES = 4
  const CONTOUR_SMOOTH_FULL = 8000
  const CONTOUR_SMOOTH_LIMIT = 20000
  const CONTOUR_DENSITY_ANCHOR = 640 // short side at/above which density is the shipped one
  const CONTOUR_MIN_LEN = 40      // px of on-canvas stroke; below this it is a speck
  const CONTOUR_MIN_RING_BOX = 21 // px; one median line spacing
  const CONTOUR_KEEP_LEN = CONTOUR_MIN_LEN * 1.35
  const CONTOUR_KEEP_RING = CONTOUR_MIN_RING_BOX * 1.5
  const CONTOUR_MIN_CROSSINGS = 3
  const CONTOUR_MIN_INK = 80

  // One seed per page keeps the landscape reproducible across resizes.
  const contourRng = (seed) => {
    let a = seed >>> 0
    return () => {
      a = (a + 0x6D2B79F5) >>> 0
      let t = Math.imul(a ^ (a >>> 15), 1 | a)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }
  const contourStepFor = (w, h) => {
    let step = CONTOUR_STEP
    const cells = (s) => (Math.ceil(w / s) + 1) * (Math.ceil(h / s) + 1)
    while (step < 40 && cells(step) > CONTOUR_MAX_CELLS) step += 1
    return step
  }
  const contourMinSide = (w, h) => {
    return Math.min(w, h)
  }
  const contourDensityT = (w, h) => {
    return Math.max(0, Math.min(1,
      (contourMinSide(w, h) - 320) / (CONTOUR_DENSITY_ANCHOR - 320)))
  }
  const contourLevelsFor = (w, h) => {
    const t = contourDensityT(w, h)
    return Math.max(6, Math.round(10 + t * (CONTOUR_LEVELS - 10)))
  }
  const contourBumpsFor = (w, h) => {
    const t = contourDensityT(w, h)
    return Math.max(6, Math.round(10 + t * (22 - 10)))
  }

  // Score the sparsest region of each layout on an 8 × 5 grid before extracting lines.
  const contourBuild = (w, h) => {
    const attempts = 32
    const step = contourStepFor(w, h)
    let best = null
    for (let attempt = 0; attempt < attempts; attempt++) {
      const cand = contourBuildCandidate(w, h, attempt, step)
      const score = contourCoverageScore(cand, w, h)
      if (best === null || score.worst > best.score.worst
        || (score.worst === best.score.worst && score.ink > best.score.ink)) best = { cand, score }
      if (score.ok) break
    }
    contourField = best.cand.field
    contourGeom = { w, h }
    const { cols, rows } = contourField
    const hCount = (cols - 1) * rows
    const eCount = hCount + cols * (rows - 1)
    // Only the winning candidate needs edge storage and temporal smoothing.
    Object.assign(contourField, {
      hCount,
      previous: new Float32Array(cols * rows),
      hasPrevious: false,
      // Exact row-block bounds include both rows and the shared right vertex.
      // They reject empty regions without changing retained cells or path order.
      blockCols: Math.ceil((cols - 1) / 16),
      blockMin: new Float32Array(Math.ceil((cols - 1) / 16) * (rows - 1)),
      blockMax: new Float32Array(Math.ceil((cols - 1) / 16) * (rows - 1)),
      ex: new Float32Array(eCount),
      ey: new Float32Array(eCount),
      es: new Int32Array(eCount).fill(-1),
      n1: new Int32Array(eCount).fill(-1),
      n2: new Int32Array(eCount).fill(-1),
      seen: new Int32Array(eCount).fill(-1),
      touched: new Int32Array(eCount),
      seq: 0,
    })
  }

  // Stratified peaks and basins with three long sine ridges between them.
  const contourBuildCandidate = (w, h, salt, step) => {
    const cols = Math.ceil(w / step) + 1
    const rows = Math.ceil(h / step) + 1
    const K = contourBumpsFor(w, h)
    const rnd = contourRng((contourSeed + salt * 0x9E3779B1) >>> 0)
    const m = Math.min(w, h)
    const bx = new Float32Array(K), by = new Float32Array(K)
    const ba = new Float32Array(K), bs = new Float32Array(K)
    const dx = new Float32Array(K), dy = new Float32Array(K)
    const gx = Math.max(1, Math.round(Math.sqrt(K * (w / Math.max(1, h)))))
    const gy = Math.max(1, Math.ceil(K / gx))
    const cells = []
    for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) cells.push(i + j * gx)
    for (let i = cells.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1))
      const t = cells[i]; cells[i] = cells[j]; cells[j] = t
    }
    const spanX = 1.2 * w, spanY = 1.2 * h
    for (let k = 0; k < K; k++) {
      const cell = cells[k % cells.length]
      const ci = cell % gx
      const cj = Math.floor(cell / gx)
      // Random point inside this cell, in the over-scanned -0.1..1.1 space.
      bx[k] = -0.1 * w + ((ci + rnd()) / gx) * spanX
      by[k] = -0.1 * h + ((cj + rnd()) / gy) * spanY
      // Mixed sign gives peaks AND basins; equal signs would read as one blob.
      ba[k] = (rnd() < 0.5 ? -1 : 1) * (0.6 + rnd() * 0.9)
      bs[k] = Math.max(step * CONTOUR_MIN_BUMPSAMPLES, (0.05 + rnd() * 0.09) * m)
      dx[k] = rnd() * 2 - 1
      dy[k] = rnd() * 2 - 1
    }
    const W2 = new Float32Array(9)
    for (let i = 0; i < 3; i++) {
      W2[i * 3] = (0.35 + rnd() * 0.5) * (Math.PI * 2) / Math.max(1, w)  // x freq
      W2[i * 3 + 1] = (0.35 + rnd() * 0.5) * (Math.PI * 2) / Math.max(1, h) // y freq
      W2[i * 3 + 2] = rnd() * Math.PI * 2                                 // phase
    }
    // All rows and animation phases share the horizontal terms of sin(x + y).
    const sinX = new Float64Array(3 * cols), cosX = new Float64Array(3 * cols)
    for (let i = 0; i < 3; i++) {
      for (let x = 0; x < cols; x++) {
        const angle = W2[i * 3] * (x * step)
        sinX[i * cols + x] = Math.sin(angle)
        cosX[i * cols + x] = Math.cos(angle)
      }
    }
    const field = {
      cols, rows, step, K, bx, by, ba, bs, dx, dy, W2,
      sinX, cosX,
      F: new Float32Array(cols * rows),
      smooth: new Float32Array(cols * rows),
    }
    return { field }
  }

  const contourCoverageScore = (cand, w, h) => {
    const f = cand.field
    // Evaluate at phase 0: the accepted layout must be sound as first painted.
    contourEvaluate(0, f)
    const { cols, rows, F } = f
    const GX = 8, GY = 5
    const span = CONTOUR_SPAN
    const levelStep = (span * 2) / contourLevelsFor(w, h)
    let worst = Infinity
    let ok = true
    let ink = Infinity
    for (let gy = 0; gy < GY; gy++) {
      for (let gx = 0; gx < GX; gx++) {
        const i0 = Math.floor(gx * (cols - 1) / GX), i1 = Math.ceil((gx + 1) * (cols - 1) / GX)
        const j0 = Math.floor(gy * (rows - 1) / GY), j1 = Math.ceil((gy + 1) * (rows - 1) / GY)
        let mn = Infinity, mx = -Infinity
        let regionInk = 0
        for (let j = j0; j <= j1 && j < rows; j++) {
          const row = j * cols
          for (let i = i0; i <= i1 && i < cols; i++) {
            const v = F[row + i]
            if (v < mn) mn = v
            if (v > mx) mx = v
            if (j < j1 && j < rows - 1 && i < i1 && i < cols - 1) {
              const a = v, b = F[row + i + 1]
              const c = F[row + cols + i], d = F[row + cols + i + 1]
              let qmn = a < b ? a : b, qmx = a > b ? a : b
              if (c < qmn) qmn = c; if (c > qmx) qmx = c
              if (d < qmn) qmn = d; if (d > qmx) qmx = d
              if (qmn < -span) qmn = -span
              if (qmx > span) qmx = span
              if (qmx > qmn) regionInk += Math.floor(qmx / levelStep) - Math.ceil(qmn / levelStep) + 1
            }
          }
        }
        // Clamp to the drawn level range: values beyond +/-SPAN produce no lines.
        const lo = Math.max(mn, -span), hi = Math.min(mx, span)
        // How many level boundaries fall inside this cell's clamped range.
        const crossings = hi <= lo ? 0
          : Math.floor(hi / levelStep) - Math.ceil(lo / levelStep) + 1
        if (crossings < worst) worst = crossings
        if (crossings < CONTOUR_MIN_CROSSINGS) ok = false
        if (regionInk < ink) ink = regionInk
        if (regionInk < CONTOUR_MIN_INK) ok = false
      }
    }
    return { ok, worst, ink }
  }

  // Scatter each drifting Gaussian within 2.6 sigma, then smooth across space and time.
  const contourEvaluate = (phase, f) => {
    const { cols, rows, step, K, bx, by, ba, bs, dx, dy, F, W2, sinX, cosX } = f
    const BASE = 0.62
    for (let i = 0; i < 3; i++) {
      const fy = W2[i * 3 + 1], ph = W2[i * 3 + 2] + phase * 0.11
      const amp = BASE / 3
      for (let j = 0; j < rows; j++) {
        const yb = fy * (j * step) + ph
        const sy = Math.sin(yb), cy2 = Math.cos(yb)
        const row = j * cols
        for (let c2 = 0; c2 < cols; c2++) {
          const index = i * cols + c2
          const v = sinX[index] * cy2 + cosX[index] * sy
          if (i === 0) F[row + c2] = amp * v
          else F[row + c2] += amp * v
        }
      }
    }
    for (let k = 0; k < K; k++) {
      const s = bs[k]
      const amp = s * 0.55
      const cx = bx[k] + Math.sin(phase * dx[k] + k * 1.7) * amp
      const cy = by[k] + Math.cos(phase * dy[k] + k * 2.3) * amp
      const a = ba[k]
      const inv = 1 / (2 * s * s)
      const rad = 2.6 * s
      let i0 = Math.floor((cx - rad) / step)
      let i1 = Math.ceil((cx + rad) / step)
      let j0 = Math.floor((cy - rad) / step)
      let j1 = Math.ceil((cy + rad) / step)
      if (i0 < 0) i0 = 0
      if (j0 < 0) j0 = 0
      if (i1 > cols - 1) i1 = cols - 1
      if (j1 > rows - 1) j1 = rows - 1
      for (let j = j0; j <= j1; j++) {
        const ddy = j * step - cy
        const dy2 = ddy * ddy
        const row = j * cols
        for (let i = i0; i <= i1; i++) {
          const ddx = i * step - cx
          const q = (ddx * ddx + dy2) * inv
          if (q < 6.76) {
            let weight = Math.exp(-q)
            if (q > 4.8) {
              const t = (q - 4.8) / (6.76 - 4.8)
              const fade = 1 - t * t * (3 - 2 * t)
              weight *= fade
            }
            F[row + i] += a * weight
          }
        }
      }
    }
    const smooth = f.smooth
    for (let pass = 0; pass < 5; pass++) {
      for (let j = 0; j < rows; j++) {
        const row = j * cols
        for (let i = 0; i < cols; i++) {
          const left = F[row + Math.max(0, i - 1)]
          const center = F[row + i]
          const right = F[row + Math.min(cols - 1, i + 1)]
          smooth[row + i] = (left + 2 * center + right) * 0.25
        }
      }
      for (let j = 0; j < rows; j++) {
        const row = j * cols
        const up = Math.max(0, j - 1) * cols
        const down = Math.min(rows - 1, j + 1) * cols
        for (let i = 0; i < cols; i++) {
          F[row + i] = (smooth[up + i] + 2 * smooth[row + i] + smooth[down + i]) * 0.25
        }
      }
    }
    if (f.hasPrevious && f.previous !== undefined) {
      for (let i = 0; i < F.length; i++) {
        f.previous[i] = f.previous[i] * 0.65 + F[i] * 0.35
        F[i] = f.previous[i]
      }
    } else if (f.previous !== undefined) {
      f.previous.set(F)
    }
    f.hasPrevious = true
  }

  // Marching squares. Shared edge IDs stitch adjacent cells into continuous polylines.
  const contourExtractLevel = (L, out) => {
    const f = contourField
    const { cols, rows, step, F, ex, ey, es, n1, n2, seen, touched, hCount } = f
    const st = ++f.seq
    let tn = 0
    const pt = (id, i0, j0, i1, j1) => {
      if (es[id] === st) return id
      const a = F[j0 * cols + i0]
      const b = F[j1 * cols + i1]
      let t = (L - a) / (b - a)
      if (!(t >= 0)) t = 0
      else if (t > 1) t = 1
      ex[id] = (i0 + (i1 - i0) * t) * step
      ey[id] = (j0 + (j1 - j0) * t) * step
      es[id] = st
      n1[id] = -1
      n2[id] = -1
      touched[tn++] = id
      return id
    }
    const link = (a, b) => {
      if (n1[a] < 0) n1[a] = b
      else if (n2[a] < 0) n2[a] = b
      if (n1[b] < 0) n1[b] = a
      else if (n2[b] < 0) n2[b] = a
    }
    for (let j = 0; j < rows - 1; j++) {
      const row = j * cols
      for (let i = 0; i < cols - 1; i++) {
        if (i % 16 === 0) {
          const block = j * f.blockCols + Math.floor(i / 16)
          if (L <= f.blockMin[block] || L > f.blockMax[block]) {
            i = Math.min(i + 16, cols - 1) - 1
            continue
          }
        }
        const p0 = row + i
        const p1 = p0 + 1
        const p3 = p0 + cols
        const p2 = p3 + 1
        const v0 = F[p0], v1 = F[p1], v2 = F[p2], v3 = F[p3]
        let mn = v0, mx = v0
        if (v1 < mn) mn = v1; else if (v1 > mx) mx = v1
        if (v2 < mn) mn = v2; else if (v2 > mx) mx = v2
        if (v3 < mn) mn = v3; else if (v3 > mx) mx = v3
        // Whole cell on one side of the level: nothing crosses it.
        if (L <= mn || L > mx) continue
        const idx = (v0 > L ? 1 : 0) | (v1 > L ? 2 : 0) | (v2 > L ? 4 : 0) | (v3 > L ? 8 : 0)
        const T = () => pt(j * (cols - 1) + i, i, j, i + 1, j)
        const B = () => pt((j + 1) * (cols - 1) + i, i, j + 1, i + 1, j + 1)
        const Le = () => pt(hCount + j * cols + i, i, j, i, j + 1)
        const Ri = () => pt(hCount + j * cols + i + 1, i + 1, j, i + 1, j + 1)
        switch (idx) {
          case 1: case 14: link(T(), Le()); break
          case 2: case 13: link(T(), Ri()); break
          case 3: case 12: link(Le(), Ri()); break
          case 4: case 11: link(Ri(), B()); break
          case 6: case 9: link(T(), B()); break
          case 7: case 8: link(Le(), B()); break
          // Ambiguous saddles use the bilinear asymptotic decider. The sign of
          // a*c-b*d selects whether the diagonal high/low regions are connected;
          // using the cell average alone is wrong when opposite corners differ in
          // magnitude and produces the long V-shaped joins seen in the render.
          case 5: {
            const a = v0 - L, b = v1 - L, c = v2 - L, d = v3 - L
            const saddle = a * c - b * d
            if (saddle > 0) { link(T(), Ri()); link(Le(), B()) }
            else { link(T(), Le()); link(Ri(), B()) }
            break
          }
          case 10: {
            const a = v0 - L, b = v1 - L, c = v2 - L, d = v3 - L
            const saddle = a * c - b * d
            if (saddle < 0) { link(T(), Le()); link(Ri(), B()) }
            else { link(T(), Ri()); link(Le(), B()) }
            break
          }
        }
      }
    }
    const walk = (start) => {
      const path = []
      let cur = start
      let prev = -1
      for (;;) {
        path.push(ex[cur], ey[cur])
        seen[cur] = st
        const a = n1[cur]
        const b = n2[cur]
        let nx = -1
        if (a >= 0 && a !== prev && seen[a] !== st) nx = a
        else if (b >= 0 && b !== prev && seen[b] !== st) nx = b
        if (nx < 0) {
          // Closed loop: step back onto the first point so the ring has no gap.
          if ((a === start || b === start) && path.length > 4) path.push(ex[start], ey[start])
          break
        }
        prev = cur
        cur = nx
      }
      return path
    }
    const W = contourGeom !== null ? contourGeom.w : 0
    const H = contourGeom !== null ? contourGeom.h : 0
    const keep = (p) => {
      if (p.length < 8) return false
      // Visible length, plus the bounding box of the part actually on screen.
      let vis = 0
      let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity
      let seenIn = false
      for (let k = 0; k < p.length; k += 2) {
        const x = p[k], y = p[k + 1]
        const inside = x >= 0 && x <= W && y >= 0 && y <= H
        if (inside) {
          seenIn = true
          if (x < minx) minx = x
          if (x > maxx) maxx = x
          if (y < miny) miny = y
          if (y > maxy) maxy = y
        }
        if (k >= 2) {
          const px2 = p[k - 2], py2 = p[k - 1]
          const prevIn = px2 >= 0 && px2 <= W && py2 >= 0 && py2 <= H
          if (inside && prevIn) {
            const dx = x - px2, dy = y - py2
            vis += Math.sqrt(dx * dx + dy * dy)
          }
        }
      }
      if (!seenIn) return false            // entirely off-canvas: pure debris
      if (vis < CONTOUR_KEEP_LEN) return false
      const gapx = p[0] - p[p.length - 2]
      const gapy = p[1] - p[p.length - 1]
      const closed = (gapx * gapx + gapy * gapy) < 4
      if (closed && (maxx - minx) < CONTOUR_KEEP_RING
        && (maxy - miny) < CONTOUR_KEEP_RING) return false
      return true
    }
    // Collapse hairpin turns narrower than two pixels.
    const deneedle = (p) => {
      const n = p.length / 2
      if (n < 4) return p
      let found = false
      for (let k = 1; k < n - 1; k++) {
        const bx = p[(k + 1) * 2] - p[(k - 1) * 2]
        const by = p[(k + 1) * 2 + 1] - p[(k - 1) * 2 + 1]
        if (bx * bx + by * by >= 4) continue          // base >= 2px: keep
        const ax = p[k * 2] - p[(k - 1) * 2]
        const ay = p[k * 2 + 1] - p[(k - 1) * 2 + 1]
        const cx = p[(k + 1) * 2] - p[k * 2]
        const cy = p[(k + 1) * 2 + 1] - p[k * 2 + 1]
        // turn > 90 degrees <=> the two segment vectors point against each other.
        if (ax * cx + ay * cy < 0) { found = true; break }
      }
      if (!found) return p
      const gx = p[0] - p[(n - 1) * 2]
      const gy = p[1] - p[(n - 1) * 2 + 1]
      const closed = (gx * gx + gy * gy) < 4
      const q = [p[0], p[1]]
      let k = 1
      while (k < n - 1) {
        const px = q[q.length - 2], py = q[q.length - 1]
        const bx = p[(k + 1) * 2] - px, by = p[(k + 1) * 2 + 1] - py
        if (bx * bx + by * by < 4) {
          const ax = p[k * 2] - px, ay = p[k * 2 + 1] - py
          const cx = p[(k + 1) * 2] - p[k * 2], cy = p[(k + 1) * 2 + 1] - p[k * 2 + 1]
          if (ax * cx + ay * cy < 0) {
            if (k + 1 < n - 1) {
              q[q.length - 2] = (px + p[(k + 1) * 2]) / 2
              q[q.length - 1] = (py + p[(k + 1) * 2 + 1]) / 2
              k += 2
              continue
            }
            // The far neighbour is the final vertex, which must survive to keep an
            // endpoint (or a ring's closure) intact: consume only the apex.
            k += 1
            continue
          }
        }
        q.push(p[k * 2], p[k * 2 + 1])
        k += 1
      }
      q.push(p[(n - 1) * 2], p[(n - 1) * 2 + 1])
      if (closed) {
        q[q.length - 2] = q[0]
        q[q.length - 1] = q[1]
      }
      return q
    }
    // Open chains first (they have a free end), then whatever remains is a loop.
    // Doing it in this order stops a ring being entered mid-way and split in two.
    for (let k = 0; k < tn; k++) {
      const id = touched[k]
      if (seen[id] !== st && n2[id] < 0) {
        const p = deneedle(walk(id))
        if (keep(p)) out.push(p)
      }
    }
    for (let k = 0; k < tn; k++) {
      const id = touched[k]
      if (seen[id] !== st) {
        const p = deneedle(walk(id))
        if (keep(p)) out.push(p)
      }
    }
  }

  const contourExtract = (phase) => {
    const f = contourField
    contourEvaluate(phase, f)
    // One O(cells) range pass is shared by all 21 extraction levels. Scratch
    // survives across frames; no resolution, smoothing or density is reduced.
    for (let j = 0; j < f.rows - 1; j++) {
      const row = j * f.cols
      for (let block = 0; block < f.blockCols; block++) {
        const begin = block * 16
        const end = Math.min(begin + 16, f.cols - 1)
        let min = Infinity, max = -Infinity
        for (let i = begin; i <= end; i++) {
          const a = f.F[row + i], b = f.F[row + f.cols + i]
          if (a < min) min = a
          if (a > max) max = a
          if (b < min) min = b
          if (b > max) max = b
        }
        const k = j * f.blockCols + block
        f.blockMin[k] = min
        f.blockMax[k] = max
      }
    }
    contourPaths = []
    const span = CONTOUR_SPAN
    const levels = contourLevelsFor(contourGeom.w, contourGeom.h)
    const stepL = (span * 2) / levels
    for (let n = 0; n <= levels; n++) {
      contourExtractLevel(-span + n * stepL, contourPaths)
    }
  }

  // Keep geometry in CSS pixels, including the one-pixel stroke, at every display scale.
  const contourDrawLines = (stroke) => {
    const { w, h } = contourGeom
    ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0)
    ctx.clearRect(0, 0, w, h)
    ctx.strokeStyle = stroke
    ctx.lineWidth = 1
    ctx.lineJoin = 'round'
    // Chaikin corner cutting, followed by a constrained Catmull-Rom spline.
    const smoothPath = (source) => {
      const count = source.length / 2
      if (count < 3) return source
      const closed = (source[0] - source[source.length - 2]) ** 2
        + (source[1] - source[source.length - 1]) ** 2 < 4
      let points = closed ? source.slice(0, source.length - 2) : source.slice()
      const passes = count <= CONTOUR_SMOOTH_FULL ? 3 : (count <= CONTOUR_SMOOTH_LIMIT ? 2 : 1)
      for (let pass = 0; pass < passes; pass++) {
        const n = points.length / 2
        const limit = closed ? n : n - 1
        const next = new Array(n * 4)
        let w2 = 0
        if (!closed) { next[w2++] = points[0]; next[w2++] = points[1] }
        for (let k = 0; k < limit; k++) {
          const a = k * 2
          const b = ((k + 1) % n) * 2
          const ax = points[a], ay = points[a + 1]
          const bx = points[b], by = points[b + 1]
          next[w2++] = ax * 0.75 + bx * 0.25
          next[w2++] = ay * 0.75 + by * 0.25
          next[w2++] = ax * 0.25 + bx * 0.75
          next[w2++] = ay * 0.25 + by * 0.75
        }
        if (!closed) { next[w2++] = points[points.length - 2]; next[w2++] = points[points.length - 1] }
        points = w2 === next.length ? next : next.slice(0, w2)
      }
      if (!closed) return points
      // Re-anchor the repeated start vertex so the ring stays exactly closed.
      const out = points.slice()
      out.push(out[0], out[1])
      return out
    }
    const drawSmoothPath = (source) => {
      const count = source.length / 2
      if (count < 3) {
        ctx.moveTo(source[0], source[1])
        for (let k = 2; k < source.length; k += 2) ctx.lineTo(source[k], source[k + 1])
        return
      }
      const closed = (source[0] - source[source.length - 2]) ** 2
        + (source[1] - source[source.length - 1]) ** 2 < 4
      const limit = closed ? count - 1 : count
      const at = (index) => {
        const k = closed
          ? (index + limit) % limit
          : Math.max(0, Math.min(limit - 1, index))
        return k * 2
      }
      const tangentAt = (index, out) => {
        const i = at(index)
        const p = at(index - 1)
        const n = at(index + 1)
        const cx = source[i], cy = source[i + 1]
        const inX = cx - source[p], inY = cy - source[p + 1]
        const outX = source[n] - cx, outY = source[n + 1] - cy
        let tx, ty, cap
        if (!closed && index === 0) {
          tx = outX * 0.4
          ty = outY * 0.4
          cap = Math.sqrt(outX * outX + outY * outY) * 0.55
        } else if (!closed && index === limit - 1) {
          tx = inX * 0.4
          ty = inY * 0.4
          cap = Math.sqrt(inX * inX + inY * inY) * 0.55
        } else {
          tx = (source[n] - source[p]) * 0.32
          ty = (source[n + 1] - source[p + 1]) * 0.32
          cap = Math.sqrt(Math.min(inX * inX + inY * inY, outX * outX + outY * outY)) * 0.62
        }
        const len2 = tx * tx + ty * ty
        if (len2 > cap * cap && len2 > 0) {
          const s = cap / Math.sqrt(len2)
          tx *= s
          ty *= s
        }
        out[0] = tx
        out[1] = ty
      }
      ctx.moveTo(source[0], source[1])
      const segments = closed ? limit : limit - 1
      const t0 = [0, 0]
      const t1 = [0, 0]
      for (let k = 0; k < segments; k++) {
        const s = at(k)
        const e = at(k + 1)
        tangentAt(k, t0)
        tangentAt(k + 1, t1)
        ctx.bezierCurveTo(
          source[s] + t0[0], source[s + 1] + t0[1],
          source[e] - t1[0], source[e + 1] - t1[1],
          source[e], source[e + 1],
        )
      }
      if (closed) ctx.closePath()
    }
    const isRing = (p) => {
      const n = p.length - 2
      return n >= 2 && (p[0] - p[n]) ** 2 + (p[1] - p[n + 1]) ** 2 < 4
    }
    // Draw rings first to bound closePath costs. One stroke avoids dark overlaps.
    ctx.beginPath()
    for (let i = 0; i < contourPaths.length; i++) {
      const p = contourPaths[i]
      if (isRing(p)) drawSmoothPath(smoothPath(p))
    }
    for (let i = 0; i < contourPaths.length; i++) {
      const p = contourPaths[i]
      if (!isRing(p)) drawSmoothPath(smoothPath(p))
    }
    ctx.stroke()
  }

  return ({ w, h, bw, bh, phase, stroke }) => {
    if (!ctx) return
    const resized = contourGeom?.w !== w || contourGeom?.h !== h
    if (resized) contourBuild(w, h)
    if (resized || phase !== previousPhase) contourExtract(phase)
    previousPhase = phase
    if (canvas.width !== bw) canvas.width = bw
    if (canvas.height !== bh) canvas.height = bh
    contourDrawLines(stroke)
  }
}

function runContourWorker() {
  const surface = new OffscreenCanvas(1, 1)
  let paint
  self.onmessage = ({ data }) => {
    paint ??= createContourPainter(surface, data.seed)
    paint(data)
    const bitmap = surface.transferToImageBitmap()
    self.postMessage(bitmap, [bitmap])
  }
}

;(() => {
  'use strict'

  // Original stroke pairs in light / dark order, including the deeper shades on paper.
  const strokes = {
    '#fff500': ['#beaf006b', '#fff50033'],
    '#14d0d0': ['#14d0d07a', '#14d0d045'],
    '#ff3b2e': ['#ff3b2e36', '#ff3b2e66'],
    '#7d6fff': ['#2831cc26', '#7d6fff61'],
    '#4b93ff': ['#1b3fb022', '#4b93ff55'],
  }
  const strokeFor = (color, dark) => {
    let hex = String(color).trim().toLowerCase()
    if (/^#[\da-f]{3}$/.test(hex)) hex = hex.replace(/[\da-f]/g, digit => digit + digit)
    if (!/^#[\da-f]{6}$/.test(hex)) hex = '#fff500'
    return strokes[hex]?.[dark ? 1 : 0] ?? hex + (dark ? '55' : '40')
  }

  const seed = crypto.getRandomValues(new Uint32Array(1))[0]
  const canvas = document.getElementById('endfieldContour')
  const pixelBudget = 1920 * 1080
  let worker = null
  let display = null
  let paint = null
  let fallbackSurface = null
  let options = null
  let geometry = null
  let pending = false
  let revision = 0
  let dirty = true
  let contourPhase = 0
  let previousFrame = null
  let deadline = 0
  let frame = null
  let timer = null
  let resizeTimer = null
  let observer = null
  let resolution = null

  const cancelFrame = () => {
    if (frame !== null) cancelAnimationFrame(frame)
    if (timer !== null) clearTimeout(timer)
    frame = timer = null
  }

  const ready = () => options && geometry && !document.hidden && resizeTimer === null

  const schedule = () => {
    if (!ready() || pending || frame !== null || timer !== null || (!options.animated && !dirty)) return
    const remaining = deadline - performance.now()
    if (remaining > 20) {
      timer = setTimeout(() => { timer = null; schedule() }, remaining - 12)
    } else {
      frame = requestAnimationFrame(tick)
    }
  }

  const present = (bitmap) => {
    if (canvas.width !== bitmap.width) canvas.width = bitmap.width
    if (canvas.height !== bitmap.height) canvas.height = bitmap.height
    display.transferFromImageBitmap(bitmap)
  }

  const tick = () => {
    frame = null
    if (!ready()) return
    const start = performance.now()
    if (start < deadline - 1) return schedule()
    if (options.animated && previousFrame !== null) {
      // Keep the 24 FPS animation speed across different displays and frame rates.
      contourPhase += Math.min(100, start - previousFrame) * options.speed * 24 / 150000
    }
    previousFrame = start
    dirty = false
    const data = { ...geometry, seed, phase: contourPhase, stroke: options.stroke }
    const period = 1000 / (worker ? options.fps : Math.min(options.fps, 24))
    deadline = Math.max(deadline + period, start + period / 2)
    if (worker) {
      // At most one bitmap in flight. A slow compositor never builds a queue of frames.
      pending = true
      const renderingWorker = worker
      const requestRevision = revision
      renderingWorker.onmessage = ({ data: bitmap }) => {
        if (renderingWorker !== worker) { bitmap.close(); return }
        pending = false
        if (ready() && requestRevision === revision) present(bitmap)
        else bitmap.close()
        schedule()
      }
      renderingWorker.postMessage(data)
    } else {
      paint ??= createContourPainter(fallbackSurface ?? canvas, seed)
      paint(data)
      if (fallbackSurface) present(fallbackSurface.transferToImageBitmap())
      deadline = Math.max(deadline, start + (performance.now() - start) * 2)
      schedule()
    }
  }

  const refresh = () => {
    cancelFrame()
    revision++
    dirty = true
    previousFrame = null
    deadline = performance.now()
    const { width, height } = canvas.getBoundingClientRect()
    geometry = null
    if (width > 0 && height > 0) {
      const w = Math.max(1, Math.round(width)), h = Math.max(1, Math.round(height))
      // Keep fine lines at common resolutions without rasterizing a full HiDPI wallpaper every frame.
      const scale = Math.min(window.devicePixelRatio || 1, Math.sqrt(pixelBudget / (w * h)))
      geometry = { w, h, bw: Math.max(1, Math.floor(w * scale)), bh: Math.max(1, Math.floor(h * scale)) }
    }
    schedule()
  }

  const onResize = () => {
    cancelFrame()
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(() => { resizeTimer = null; refresh() }, 80)
  }

  const watchResolution = () => {
    resolution?.removeEventListener('change', watchResolution)
    resolution = window.matchMedia?.(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
    resolution?.addEventListener('change', watchResolution)
    refresh()
  }

  const detach = () => {
    cancelFrame()
    clearTimeout(resizeTimer)
    resizeTimer = null
    worker?.terminate()
    worker = paint = fallbackSurface = null
    pending = false
    observer?.disconnect()
    resolution?.removeEventListener('change', watchResolution)
    window.removeEventListener('resize', onResize)
    document.removeEventListener('visibilitychange', refresh)
    canvas.width = 0
    observer = resolution = options = geometry = null
  }

  const attach = () => {
    display ??= typeof OffscreenCanvas === 'function' && canvas.getContext('bitmaprenderer')
    if (display) {
      // A Blob URL also works when Electron loads the renderer directly from file://.
      const source = `${createContourPainter}\n(${runContourWorker})()`
      const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
      try {
        const renderingWorker = new Worker(url, { name: 'endfield-contour' })
        worker = renderingWorker
        renderingWorker.onerror = (error) => {
          error.preventDefault()
          if (renderingWorker !== worker) return
          renderingWorker.terminate()
          worker = null
          pending = false
          fallbackSurface = new OffscreenCanvas(1, 1)
          refresh()
        }
      } catch {
        fallbackSurface = new OffscreenCanvas(1, 1)
      } finally {
        URL.revokeObjectURL(url)
      }
    }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('resize', onResize)
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(onResize)
      observer.observe(canvas)
    }
    watchResolution()
  }

  const sync = ({ enabled, animated, fps, speed, dark, color } = {}) => {
    if (!enabled) {
      if (options) detach()
      return
    }
    const stroke = strokeFor(color, dark)
    const next = { animated, fps, speed, stroke }
    if (!options) {
      options = next
      attach()
    } else if (Object.keys(next).some(key => next[key] !== options[key])) {
      options = next
      refresh()
    }
  }

  window.EndfieldContour = { sync }
})()
