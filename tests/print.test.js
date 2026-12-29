import test from 'node:test'
import assert from 'node:assert/strict'
import { frames, width } from '../public/vapor.js'

test('the hex cloud changes gradually, including across the loop seam', () => {
  const masks = frames.map(rows => {
    const mask = new Uint8Array(rows.length * width)
    for (const [y, row] of rows.entries()) {
      if (!row) continue
      const [left, ...pixels] = Buffer.from(row, 'base64')
      assert.ok(left + pixels.length <= width)
      mask.set(pixels.map(value => value >> 5 ? 1 : 0), y * width + left)
    }
    return mask
  })
  for (const [i, mask] of masks.entries()) {
    const next = masks[(i + 1) % masks.length]
    assert.equal(next.length, mask.length)
    const area = mask.reduce((n, value) => n + value, 0)
    const changed = mask.reduce((n, value, j) => n + (value !== next[j]), 0)
    assert.ok(changed > 0 && changed < area * .05, 'unexpected silhouette change at phase ' + i)
  }
})
