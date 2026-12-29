import assert from 'node:assert/strict'
import test from 'node:test'
import { geometricProfile, illumination, knownRay, limbOffset, project, readLayers, separation, sightline, sunlit } from '../public/optics.js'

const site = {lat:34.99481,lon:135.711693,elevation:26.6}
const view = {elevation:30,bearing:270}
const time = Date.parse('2025-10-28T08:17:00Z')
const light = illumination(time,site,view)
// A strong orange patch in a gray-blue sky, and a pale one that blends in.
const vivid = {linear:[.6,.3,.12],surround:[.2,.2,.22]}
const pale = {linear:[.6,.55,.5],surround:[.6,.55,.5]}
const levels = (cover,...heights) => Array.from({length:31},(_,i)=>
  ({p:925-25*i,z:1000+i*500,cover:heights.includes(1+i*.5)?cover:0}))
const profile = (...heights) => ({...site,at:time,stations:[],levels:levels(75,...heights)})
const native = new Set([1000,925,850,700,600,500,400,300,250,200,150])
// ECMWF is damp wherever GFS has cloud.
const humid = p => ({...p,levels:p.levels.map(l=>native.has(l.p) ? {...l,rh:l.cover ? 98 : l.z<12000 ? 25 : 5} : l)})
const read = (patch,...profiles) => readLayers(time,site,view,patch,profiles)
const near = (a,b,tolerance=1e-9) => assert.ok(Math.abs(a-b)<=tolerance,`${a} is not ${b}`)

test('the shadow edge sits lower for higher clouds, as in the refraction ray trace',()=>{
  near(limbOffset(0),50/60)
  near(limbOffset(5)*60,56.4,.1)
  near(limbOffset(10)*60,59.3,.1)
  for (let z=1;z<20;z++) assert.ok(limbOffset(z)>=limbOffset(z-1))
  // Overhead heights from tracing a ray through the 1976 atmosphere.
  const sea={lat:0,lon:0,elevation:0}, noon=Date.parse('2026-03-20T18:00:00Z')
  for (const [depression,floor] of [[2,1.233],[3,4.164],[4,8.865]]) {
    let t=noon
    while (-illumination(t,sea,{elevation:90,bearing:0}).solar.altitude<depression) t+=1000
    near(illumination(t,sea,{elevation:90,bearing:0}).floor,floor,.12)
  }
})

test('unknown or uncertain aim can only lower the limit',()=>{
  assert.equal(light.state,'dusk')
  const partial=illumination(time,site,{elevation:30,bearing:null})
  const unknown=illumination(time,site,{})
  assert.ok(unknown.floor<partial.floor && partial.floor<light.floor)
  const loose=illumination(time,site,{...view,tiltError:1.5,headingError:15})
  const vague=illumination(time,{...site,accuracy:5000},view)
  assert.ok(loose.floor<light.floor && light.floor-loose.floor<1)
  assert.ok(vague.floor<light.floor && light.floor-vague.floor<.4)
  // Every aim within the stated error has a limit at least that high.
  for (const dE of [-1.5,0,1.5]) for (const dB of [-15,-6,0,8,15]) {
    assert.ok(illumination(time,site,{elevation:30+dE,bearing:270+dB}).floor>=loose.floor-1e-9)
  }
})

test('a slanted ray crosses the date line, overhead stays local and a missing heading stays unknown',()=>{
  const origin = {lat:0,lon:179.98}
  const projected = project(origin,{elevation:5,bearing:90},12)
  assert.ok(projected.lon < -178 && projected.distance>120)
  assert.ok(Math.abs(separation(origin,projected)-projected.distance)<1e-6)
  assert.ok(separation(origin,project(origin,{elevation:90,bearing:270},8))<1e-6)
  assert.equal(project(site,{elevation:40,bearing:null},10),null)
  assert.equal(project(site,view,0),null)
})

test('a sunlit patch has to stand out from the sky, whatever the white balance and exposure',()=>{
  assert.equal(sunlit(vivid),true)
  assert.equal(sunlit(pale),false)
  for (const gain of [[.5,.5,.5],[1.3,1,.7]]) {
    const cast=({linear,surround})=>({linear:linear.map((x,i)=>x*gain[i]),surround:surround.map((x,i)=>x*gain[i])})
    assert.equal(sunlit(cast(vivid)),true)
    assert.equal(sunlit(cast(pale)),false)
  }
})

test('only GFS heights change datum and only once before projecting the ray',()=>{
  const raw = {datum:'geopotential',ground:50,stations:[{layers:[{z:600}]}],
    levels:[{p:275,z:10000,cover:21}]}
  const geo = geometricProfile(raw)
  assert.ok(Math.abs(geo.levels[0].z-10015.721)<.001)
  assert.equal(raw.levels[0].z,10000)
  assert.equal(geo.stations[0].layers[0].z,600)
  assert.equal(geo.ground,50)
  assert.equal(geometricProfile(geo),geo)
})

test('a local forecast cannot justify a distant cloud without its direction',()=>{
  assert.ok(project(site,{elevation:5,bearing:270},11).distance>100)
  for (const angle of [{elevation:5},{bearing:270},{},{elevation:45,bearing:NaN}]) {
    assert.equal(illumination(time,site,angle).state,'dusk')
    assert.equal(knownRay(angle),false)
    assert.deepEqual(sightline(time,site,angle,[profile(11)]),[])
    assert.equal(readLayers(time,site,angle,vivid,[profile(11)]).reason,'missing')
  }
  assert.ok(knownRay({elevation:90,bearing:null}))
})

test('the sightline reads each level once, lowest first, with humidity only when no column has a gap',()=>{
  const wx=humid(profile(7))
  const column=sightline(time,site,view,[wx,wx,structuredClone(wx)])
  assert.equal(column.length,31)
  assert.ok(column.every((l,i)=>!i || l.z>column[i-1].z))
  assert.deepEqual(column.filter(l=>l.rh!=null).map(l=>l.p),[...native].filter(p=>p<=925 && p>=175))
  assert.equal(column.find(l=>l.z===7).cover,75)
  const gap=structuredClone(wx)
  delete gap.levels.find(l=>l.p===500).rh
  assert.ok(sightline(time,site,view,[gap]).every(l=>l.rh==null))
  assert.deepEqual(sightline(time,site,view,[{...wx,at:time-20*60_000}]),[])
  assert.deepEqual(sightline(time,site,view,[]),[])
})

test('one deck in both forecasts gives a narrow range that reaches into it',()=>{
  const result=read(pale,humid(profile(6,6.5,7,7.5)))
  assert.equal(result.kind,'range')
  assert.ok(result.lo<7.5 && result.hi>6 && result.hi-result.lo<3,JSON.stringify(result))
  assert.ok(result.lo<=result.estimate && result.estimate<=result.hi)
})

test('no cloud, thin replies and stale weather give no height',()=>{
  assert.deepEqual(read(vivid,humid(profile())),{kind:'open',reason:'clear'})
  // The same without humidity.
  assert.deepEqual(read(vivid,profile()),{kind:'open',reason:'clear'})
  const thin=profile(7)
  thin.levels=thin.levels.slice(0,3)
  assert.equal(read(vivid,thin).reason,'missing')
  assert.equal(read(vivid).reason,'missing')
  assert.equal(read(vivid,{...profile(7),at:time-20*60_000}).reason,'missing')
})

test('a sunlit patch never gets a height that is wholly in shadow',()=>{
  const low=humid(profile(1,1.5))
  assert.equal(read(pale,low).kind,'range')
  assert.ok(read(pale,low).hi<light.floor)
  const result=read(vivid,low)
  assert.ok(result.kind==='open' || result.hi>=light.floor,JSON.stringify(result))
})
