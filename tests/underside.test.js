import assert from 'node:assert/strict'
import test from 'node:test'
import { answer, contrast, forecast, shade, shortest } from '../public/underside.js'

// Levels every 500 m, with cloud and damp air between two heights and a dry
// stratosphere.
const sky = (...decks) => Array.from({length:32}, (_, i) => {
  const z = .25 + i*.5, cloud = decks.some(([lo,hi]) => z >= lo && z <= hi)
  return {z, cover:cloud ? 80 : 0, rh:cloud ? 97 : z < 12 ? 25 : 5}
})
const total = P => P.p.reduce((a,b) => a+b, 0)
const near = (a, b, tolerance=1e-9) => assert.ok(Math.abs(a-b) <= tolerance, `${a} is not ${b}`)
const read = (levels, value=0, edge=0) => {
  const P = forecast(levels, 0)
  return answer(shade(P, value, edge), value, edge)
}

test('the probability adds up to one and gathers just inside the base of the layer', () => {
  const P = forecast(sky([6,8]), 0)
  near(total(P), 1)
  assert.ok(P.p.every(v => v >= 0))
  const {lo,hi} = shortest(P, .5)
  assert.ok(lo > 5 && hi < 7, `${lo} - ${hi}`)
})

test('higher ground cannot have cloud below it', () => {
  const P = forecast(sky([6,8]), 2.3)
  assert.ok(shortest(P, 1).lo >= 2.3)
  near(total(P), 1)
})

test('the shortest interval holds its share, and a larger share is never narrower', () => {
  const P = forecast(sky([2,3],[9,10]), 0)
  let last = 0
  for (const share of [.3,.5,.8,.95]) {
    const {lo,hi} = shortest(P, share)
    const held = P.p.reduce((sum, v, i) =>
      sum + v*Math.max(0, Math.min(1, (hi - i*.125)/.125) - Math.max(0, (lo - i*.125)/.125)), 0)
    near(held, share, 1e-6)
    assert.ok(hi - lo >= last)
    last = hi - lo
  }
})

test('a likely band has its own median even with probability below the band', () => {
  const p = new Float64Array(120)
  p.fill(.01,0,20)
  p[32] = .4
  p[33] = .12
  p.fill(.007,80)
  const ground = .123
  const found = answer({p, ground, clear:0}, 0, 0)
  assert.equal(found.kind, 'likely')
  assert.equal(found.estimate, null)
  near(found.lo, ground+4)
  near(found.bandMedian, ground+4+.125*.25/.4)
  assert.ok(found.lo < found.bandMedian && found.bandMedian < found.hi)
  assert.deepEqual(answer({p, ground, clear:0}, 1.2, 9), {kind:'open', reason:'shaded'})
})

test('without humidity the answer still works, and is wider', () => {
  const levels = sky([6,8]), alone = levels.map(({z,cover}) => ({z,cover}))
  const width = P => { const {lo,hi} = shortest(P, .8); return hi - lo }
  assert.ok(width(forecast(alone, 0)) > width(forecast(levels, 0)))
  assert.equal(forecast(levels.slice(0,3), 0), null)
})

test('a clear forecast and a vague one give no height', () => {
  assert.deepEqual(read(sky()), {kind:'open', reason:'clear'})
  const flat = {p:Array(128).fill(1/128), ground:0, clear:0}
  assert.deepEqual(answer(flat, 0, 0), {kind:'open', reason:'several'})
  // Nothing was fitted above 14 km.
  const high = Array(128).fill(0).fill(1/8, 112, 120)
  assert.deepEqual(answer({p:high, ground:0, clear:0}, 0, 0), {kind:'open', reason:'high'})
})

test('contrast ignores white balance and exposure', () => {
  const patch = {linear:[.6,.3,.12], surround:[.2,.2,.22]}
  for (const gain of [[.5,.5,.5],[1.3,1,.7]]) {
    const cast = x => x.map((v, i) => v*gain[i])
    near(contrast({linear:cast(patch.linear), surround:cast(patch.surround)}), contrast(patch), .02)
  }
})

test('color moves the answer smoothly and a vivid patch moves it out of the shadow', () => {
  const P = forecast(sky([2,3],[9,10]), 0), edge = 6
  const above = value => shade(P, value, edge).p.reduce((sum, v, i) => sum + (i*.125 > edge ? v : 0), 0)
  let last = above(-1.5)
  for (let value = -1.49; value < 3; value += .01) {
    const next = above(value)
    assert.ok(Math.abs(next-last) < .03, `jump at ${value}`)
    last = next
  }
  assert.ok(above(-1) < above(.6) && above(.6) < above(2))
  near(total(shade(P, 2, edge)), 1)
})

test('a sunlit patch and a cloud wholly in shadow do not go together', () => {
  assert.equal(read(sky([1,2]), 0, 8).kind, 'range')
  assert.deepEqual(read(sky([1,2]), 1.2, 8), {kind:'open', reason:'shaded'})
})
