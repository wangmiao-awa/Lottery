import assert from 'node:assert/strict'
import test from 'node:test'
import { terminalOptions } from '../src/app/terminal.ts'

test('观测终端旧版和无效偏好回落到夜间标准材质及声振粒子', () => {
  const defaults = { scheme: 'dark', glass: 'standard', effect: 'resonance', boot: true }
  for (const saved of [undefined, null, false, { scheme: 'bad', glass: true, effect: {}, boot: 'false', unused: 1 }]) {
    assert.deepEqual(terminalOptions(saved), defaults)
  }
})

test('观测终端保留昼夜、四档材质、记录效果和启动开关', () => {
  for (const scheme of ['dark', 'light']) {
    for (const glass of ['standard', 'soft', 'clear', 'off']) {
      for (const effect of ['resonance', 'lifeline', 'electricity', 'off']) {
        const saved = { scheme, glass, effect, boot: false }
        assert.deepEqual(terminalOptions(saved), saved)
      }
    }
  }
})
