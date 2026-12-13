import { test } from 'node:test'
import assert from 'node:assert/strict'
import { endfieldOptions } from '../src/app/endfield.ts'

test('旧设置和无效字段使用终末地默认值', () => {
  const defaults = {
    palette: 'valley', dark: true, rounded: false, contour: 'animated', fps: 24, speed: 2,
    boot: true, watermark: true, thunder: true,
  }
  for (const saved of [null, undefined, 'bad', { palette: 'invalid', fps: 500, speed: '4', dark: 'true', contour: 1, other: 0 }]) {
    assert.deepEqual(endfieldOptions(saved), defaults)
  }
})

test('终末地五套配色、静态和关闭偏好可往返，保留显式 false', () => {
  for (const palette of ['valley', 'wuling', 'ember', 'abyss', 'foundation']) {
    for (const contour of ['off', 'static', 'animated']) {
      const saved = { palette, contour, speed: 4, fps: 120, dark: false, rounded: true, boot: false, watermark: false, thunder: false }
      assert.deepEqual(endfieldOptions(JSON.parse(JSON.stringify(saved))), saved)
    }
  }
})
