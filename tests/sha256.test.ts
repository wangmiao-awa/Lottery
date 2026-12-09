import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { concatBytes, fromHex, sha256, sha256Hex, toHex } from '../src/domain/sha256.ts'

test('SHA-256 标准测试向量', () => {
  const vectors: Array<[string, string]> = [
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    [
      'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    ],
  ]
  for (const [input, expected] of vectors) {
    assert.equal(sha256Hex(input), expected, `输入: "${input.slice(0, 20)}…"`)
  }
})

test('SHA-256 与 node:crypto 对随机数据一致（跨实现验证）', () => {
  for (const len of [0, 1, 55, 56, 57, 63, 64, 65, 127, 128, 1000, 4096]) {
    const data = crypto.getRandomValues(new Uint8Array(len))
    const expected = createHash('sha256').update(data).digest('hex')
    assert.equal(toHex(sha256(data)), expected, `长度 ${len}`)
  }
})

test('SHA-256 对 100 条随机数据与 node:crypto 一致', () => {
  for (let i = 0; i < 100; i++) {
    const len = Math.floor(Math.random() * 300)
    const data = crypto.getRandomValues(new Uint8Array(len))
    assert.equal(
      toHex(sha256(data)),
      createHash('sha256').update(data).digest('hex'),
      `第 ${i} 条，长度 ${len}`,
    )
  }
})

test('hex 往返', () => {
  for (let i = 0; i < 50; i++) {
    const bytes = crypto.getRandomValues(new Uint8Array(32))
    assert.deepEqual(fromHex(toHex(bytes)), bytes)
  }
})

test('concatBytes', () => {
  const a = new Uint8Array([1, 2, 3])
  const b = new Uint8Array([4, 5])
  assert.deepEqual(concatBytes(a, b), new Uint8Array([1, 2, 3, 4, 5]))
  assert.deepEqual(concatBytes(), new Uint8Array([]))
})
