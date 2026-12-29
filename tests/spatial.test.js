import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { spatialField, separation } from '../public/spatial.js'
import { project } from '../public/optics.js'

const point = km => ({lat:0,lon:km/6371*180/Math.PI})
const column = (km,z,cover) => ({...point(km), levels:[
  {p:325,z:z-510,cover:0}, {p:300,z,cover}, {p:275,z:z+540,cover:0}
]})
const left = column(-10,9400,10), right = column(10,9410,70)
const near = (a,b,tol=1e-8) => assert.ok(Math.abs(a-b)<tol,`${a} ≠ ${b}`)

test('cover and height interpolate continuously across the nearest-cell boundary',()=>{
  const {sample}=spatialField([left,right])
  const center=sample(point(0),300)
  near(center.cover,40)
  near(center.z,9405)
  const a=sample(point(-.0001),300), b=sample(point(.0001),300)
  assert.ok(a.cover<40 && b.cover>40)
  near(a.cover,b.cover,.01)
  assert.deepEqual(sample(left,300),left.levels[1])
  assert.equal(spatialField([left,column(8,9410,10)]).sample(point(1),300).cover,10)
})

test('hard cutoff, geographic wrap, single column and repeated model aliases',()=>{
  const single=spatialField([left])
  assert.equal(single.sample(point(25.001),300),null)
  assert.equal(single.sample(point(24.999),300).cover,10)
  const original=spatialField([left,right])
  const repeated=spatialField([left,structuredClone(left),column(-11,9400,10),right])
  assert.deepEqual(repeated.sample(point(0),300),original.sample(point(0),300))
  assert.equal(repeated.sample(point(-11),300).cover,10)
  const wrapped=spatialField([{...left,lon:-179.99},{...right,lon:179.99}])
  near(wrapped.sample({lat:0,lon:180},300).cover,40)
  const distant=spatialField([left,column(34.999,9600,95)])
  near(distant.sample(point(0),300).cover,10,1e-6)
})

test('a pressure gap is never interpolated vertically',()=>{
  const gap={...right,levels:right.levels.slice(1)}
  const field=spatialField([left,gap])
  assert.equal(field.sample(point(1),325),null)
  assert.equal(field.sample(point(0),350),null)
  assert.deepEqual([...spatialField([]).along(()=>point(0))],[])
})

test('a projected sample agrees with its blended pressure height on the same ray',()=>{
  const site=point(0), view={bearing:90,elevation:25}
  const field=spatialField([column(7,9400,60),column(27,9410,20)])
  const at=z=>project(site,view,z/1000)
  const levels=[...field.along(at)]
  assert.equal(levels.length,3)
  for (const row of levels) {
    assert.ok(separation(row.point,at(row.z))<.00003)
    near(field.sample(at(row.z),row.p).z,row.z,.01)
  }
})

test('grouped two-hour holdouts improve on nearest for both archived hours',()=>{
  const script=fileURLToPath(new URL('../scripts/spatial.js',import.meta.url))
  const results=JSON.parse(execFileSync(process.execPath,[script]))
  assert.equal(results.attempted,results.paired)
  assert.ok(results.folds>20)
  for (const {nearest,tapered} of results.byHour) {
    for (const metric of ['heightMAE','coverMAE','heightRMSE','coverRMSE','disagreementPercent']) {
      assert.ok(tapered[metric]<nearest[metric],metric)
    }
  }
})
