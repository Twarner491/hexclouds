import test from 'node:test'
import assert from 'node:assert/strict'
import { sun, approxSun } from '../public/sky.js'
import { benchmark } from '../scripts/solar.js'
import { table } from '../public/almanac.js'

for(const holdout of [false,true]) {
  test('solar component against JPL '+(holdout?'unseen sites and dates':'development sites'),()=>{
    const report=benchmark(sun,holdout)
    const old=benchmark(approxSun,holdout)
    assert.equal(report.altitudeArcsec.n,108)
    assert.ok(report.altitudeArcsec.max<.05)
    assert.ok(report.azimuthArcsec.max<.05)
    assert.ok(report.shadowMeters.n>=2500)
    assert.ok(report.shadowMeters.max<.2)
    assert.ok(report.shadowMeters.mean<old.shadowMeters.mean/100)
  })
}

test('the almanac crosses UTC midnight smoothly at both sides of the date line',()=>{
  assert.ok(table.every(Number.isFinite))
  assert.equal(table.length%5,0)
  for (const lon of [-180,180]) {
    const point={lat:51,lon}
    const t=Date.UTC(2025,2,1)
    assert.ok(Math.abs(sun(t-1,point).altitude-sun(t+1,point).altitude)<.00001)
    for(const date of [Date.UTC(2019,1,1),Date.UTC(2030,1,1)]) {
      assert.deepEqual(sun(date,point),approxSun(date,point))
    }
  }
})
