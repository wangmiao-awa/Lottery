// Lottery adapter for the palette, contour and presentation layers. See LICENSE.
;(() => {
  'use strict'
  const app = document.getElementById('app')
  const panel = document.getElementById('endfieldOptions')
  const canvas = document.getElementById('endfieldContour')
  const fields = Array.from(panel.querySelectorAll('[data-ef]'))
  const normalize = window.LotteryDomain.endfieldOptions
  let options = normalize()

  function sync(entering = false) {
    const active = app.dataset.skin === 'endfield'
    canvas.hidden = !active || options.contour === 'off'
    if (!active) {
      window.EndfieldContour.sync({ enabled: false })
      window.EndfieldSequence.stop()
      return
    }
    app.dataset.efPalette = options.palette
    for (const key of ['dark', 'rounded', 'watermark']) app.toggleAttribute('data-ef-' + key, options[key])
    for (const field of fields) {
      const key = field.dataset.ef
      if (key === 'fps' || key === 'speed') field.disabled = options.contour !== 'animated'
    }
    window.EndfieldContour.sync({
      enabled: !canvas.hidden, animated: options.contour === 'animated',
      fps: options.fps, speed: options.speed, dark: options.dark,
      color: getComputedStyle(app).getPropertyValue('--edge-accent').trim(),
    })
    if (options.thunder) document.fonts.load('16px "Endfield Sarkaz"').catch(() => {})
    if (entering && options.boot) window.EndfieldSequence.boot()
  }

  function restore(saved) {
    options = normalize(saved)
    for (const field of fields) {
      const value = options[field.dataset.ef]
      if (field.type === 'checkbox') field.checked = value
      else field.value = String(value)
    }
  }

  function init(onError) {
    restore()
    panel.addEventListener('change', event => {
      const field = event.target
      if (!fields.includes(field)) return
      const key = field.dataset.ef
      const value = field.type === 'checkbox' ? field.checked
        : typeof options[key] === 'number' ? Number(field.value) : field.value
      options = normalize({ ...options, [key]: value })
      sync()
      window.lottery?.saveSettings?.({ endfield: options }).catch(onError)
    })
  }

  function reveal(name) {
    if (options.thunder) window.EndfieldSequence.reveal(name)
  }
  window.LotteryEndfield = { init, restore, sync, reveal }
})()
