import assert from 'node:assert/strict'
import test from 'node:test'
import { bandText, floorText, heightText, scaleTop } from '../public/height.js'

test('near sunset there is no number, measured from the camera and not the sea', () => {
  for (const z of [0, .001, .09999999]) {
    assert.deepEqual(floorText(z), { text: 'Near sunset', lo: null, hi: null })
  }
  assert.equal(floorText(2.05, 2).text, 'Near sunset')
  assert.equal(floorText(2.35, 2).text, 'Above 2,300m')
})

test('a lower limit rounds down to 100 m and leaves the upper end open', () => {
  assert.deepEqual(floorText(3.199), { text: 'Above 3,100m', lo: 3.1, hi: null })
  assert.deepEqual(floorText(12), { text: 'Above 12,000m', lo: 12, hi: null })
})

test('both ends of a range round outwards', () => {
  assert.deepEqual(bandText(5.79, 7.21), { text: '5,700 - 7,300m', lo: 5.7, hi: 7.3 })
  assert.deepEqual(bandText(11.999999, 12.000001), { text: '11,900 - 12,100m', lo: 11.9, hi: 12.1 })
})

test('a height keeps its unrounded estimate, and the label cannot leave its range', () => {
  assert.deepEqual(heightText({lo: 5.23, hi: 6.98, estimate: 6.08}), {
    text: '≈ 6,100m', estimate: 6.08, range: '5,200 - 7,000m', lo: 5.2, hi: 7
  })
  const edge = heightText({lo: 3.96, hi: 4.5, estimate: 4.499})
  assert.equal(edge.text, '≈ 4,500m')
  assert.ok(edge.lo <= 4.5 && edge.hi >= 4.5)
})

test('a conditional median keeps its band in the details and rounds only the label', () => {
  const result = heightText({lo:5.61, hi:6.69, estimate:null, bandMedian:6.129})
  assert.equal(result.text,'≈ 6,100m')
  assert.equal(result.estimate,6.129)
  assert.equal(result.range,'5,600 - 6,700m')
})

test('a band without an estimate is its own headline', () => {
  const result = heightText({lo: 5.61, hi: 6.69, estimate: null})
  assert.equal(result.text, '5,600 - 6,700m')
  assert.equal(result.text, result.range)
  assert.equal(result.estimate, null)
})

test('floating-point noise cannot shift an endpoint', () => {
  assert.deepEqual(bandText(.3 - .2, .1 + .2), { text: '100 - 300m', lo: .1, hi: .3 })
  for (let n = 1; n <= 200; n++) {
    const z = n / 10
    const measured = (6371 + z) - 6371
    assert.equal(floorText(measured).lo, z)
    assert.equal(bandText(0, measured).hi, z)
  }
})

test('the scale starts at 12 km and grows in 6 km steps', () => {
  for (const h of [undefined, null, NaN, 0, 8, 12]) assert.equal(scaleTop(h), 12)
  for (const [h, top] of [[12.1,18], [18,18], [18.1,24], [20,24], [25,30]]) assert.equal(scaleTop(h), top)
})
