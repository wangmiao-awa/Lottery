/* Adapted from https://github.com/ash-qw/dsh-theme-prts/tree/94cb266e84deed9934bc09130ddd485bd383d0a3
 * Copyright (c) 2026 dsh-theme-prts contributors. MIT notice in terminal-motion.js. */
// src/client/facility-geometry.js and facility-vector.js
;(() => {
  'use strict'
  const FACILITY_GEOMETRY = Object.freeze({
    stroke: 1,
    corner: 1,
    sideDepth: 14 / 17,
    sideOpening: 10,
    sideInner: 6,
    topOpening: 50,
    topInner: 40,
    topDepth: 10 / 3,
    sessionTopOpening: 50,
    sessionTopInner: 36.5,
    sessionTopDepth: 4.5,
  })

  function number(value) {
    return Number(value.toFixed(3)).toString()
  }

  function point(x, y) {
    return `${number(x)} ${number(y)}`
  }

  function createFacilityPath({ width, height, topNotch = false, sessionNotch = false, spine = false } = {}) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 2 || height <= FACILITY_GEOMETRY.sideOpening + 2) return ''

    const halfStroke = FACILITY_GEOMETRY.stroke / 2
    const left = halfStroke
    const right = width - halfStroke
    const top = halfStroke
    const bottom = height - halfStroke
    // Keep the original RIIC sidebar width ratio; align notch ends with the card face.
    const sideDepth = spine ? (width - FACILITY_GEOMETRY.stroke) * 2 / 17 : FACILITY_GEOMETRY.sideDepth
    const sideOpening = FACILITY_GEOMETRY.sideOpening
    const sideInner = FACILITY_GEOMETRY.sideInner
    const centerX = width / 2
    const centerY = height / 2
    const points = [point(left + FACILITY_GEOMETRY.corner, top)]

    const topOpening = sessionNotch ? FACILITY_GEOMETRY.sessionTopOpening : FACILITY_GEOMETRY.topOpening
    const topInner = sessionNotch ? FACILITY_GEOMETRY.sessionTopInner : FACILITY_GEOMETRY.topInner
    const topDepth = sessionNotch ? FACILITY_GEOMETRY.sessionTopDepth : FACILITY_GEOMETRY.topDepth
    if (topNotch && width >= topOpening + FACILITY_GEOMETRY.corner * 2 + FACILITY_GEOMETRY.stroke) {
      points.push(
        point(centerX - topOpening / 2, top),
        point(centerX - topInner / 2, top + topDepth),
        point(centerX + topInner / 2, top + topDepth),
        point(centerX + topOpening / 2, top),
      )
    }

    points.push(
      point(right - FACILITY_GEOMETRY.corner, top),
      point(right, top + FACILITY_GEOMETRY.corner),
      point(right, centerY - sideOpening / 2),
      point(right - sideDepth, centerY - sideInner / 2),
      point(right - sideDepth, centerY + sideInner / 2),
      point(right, centerY + sideOpening / 2),
      point(right, bottom - FACILITY_GEOMETRY.corner),
      point(right - FACILITY_GEOMETRY.corner, bottom),
      point(left + FACILITY_GEOMETRY.corner, bottom),
      point(left, bottom - FACILITY_GEOMETRY.corner),
      point(left, centerY + sideOpening / 2),
      point(left + sideDepth, centerY + sideInner / 2),
      point(left + sideDepth, centerY - sideInner / 2),
      point(left, centerY - sideOpening / 2),
      point(left, top + FACILITY_GEOMETRY.corner),
    )

    return `M ${points.join(' L ')} Z`
  }

  const SVG_NS = 'http://www.w3.org/2000/svg'
  const SILHOUETTE_TRACK_WIDTH = 512

  const SILHOUETTE_PATHS = Object.freeze({
    far: [
      'M0 38V26H14V22H30V25H43V18H60V22H73V15H84V11H89V6H93V2H97V6H101V11H106V20H121V16H138V22H151V13H158V9H163V4H168V9H173V13H180V21H196V17H211V12H226V20H241V23H253V15H270V19H285V11H293V7H297V3H301V7H305V11H313V18H329V21H342V14H360V19H374V22H388V16H401V12H405V8H409V12H413V16H422V20H438V13H454V18H470V24H484V20H499V23H512V26H512V38Z',
      'M326 19V7H329V19ZM317 7H346V9H317ZM340 9L350 16H347L337 9Z',
      'M218 12V7H220V12ZM214 7H224V9H214Z',
    ].join(' '),
    near: [
      'M0 38V32H16V29H31V33H48V26H61V31H78V28H94V34H112V30H126V32H141V25H156V29H174V33H191V27H206V31H223V34H240V29H256V26H270V32H289V30H305V34H324V27H340V31H357V29H374V34H392V30H410V26H425V31H443V33H460V28H477V31H494V27H512V32H512V38Z',
      'M94 28V20H97V28ZM90 20H102V22H90Z',
      'M203 27V23H219V25H205V27Z',
      'M267 26V18H270V26ZM263 18H274V20H263Z',
      'M418 26V21H421V26ZM414 21H425V23H414Z',
    ].join(' '),
  })

  function svg(tag, attributes) {
    const node = document.createElementNS(SVG_NS, tag)
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value)
    return node
  }

  function buildSkyline() {
    const target = document.querySelector('.prts-skyline')
    if (target.childElementCount) return
    for (const [layer, d] of Object.entries(SILHOUETTE_PATHS)) {
      const track = svg('svg', { viewBox: `0 0 ${2 * SILHOUETTE_TRACK_WIDTH} 38`, preserveAspectRatio: 'none', 'data-prts-silhouette-layer': layer })
      for (const x of [0, SILHOUETTE_TRACK_WIDTH]) track.append(svg('path', { d, transform: `translate(${x} 0)` }))
      target.append(track)
    }
  }

  // All rows share two sizes. Reuse a single vector background per size instead of
  // measuring hundreds of names or installing an observer for each record.
  const list = document.getElementById('recordList')
  const observer = new ResizeObserver(drawFaces)
  let mounted = false
  function drawFaces() {
    const row = list.querySelector('.record-item')
    if (!mounted || !row) return
    const width = row.offsetWidth - 5
    if (width < 1) return
    for (const height of [36, 52]) {
      const d = createFacilityPath({ width, height, topNotch: true, sessionNotch: true })
      const shape = `<svg xmlns="${SVG_NS}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none"><path d="${d}"/></svg>`
      list.style.setProperty(`--prts-face-${height}`, `url("data:image/svg+xml,${encodeURIComponent(shape)}")`)
    }
  }
  window.PRTSFacility = {
    sync(active) {
      if (active) {
        buildSkyline()
        if (!mounted) observer.observe(list)
        mounted = true
        drawFaces()
      } else if (mounted) {
        observer.disconnect()
        mounted = false
      }
    },
  }
})()
