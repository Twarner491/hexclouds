import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { Atmosphere, cells } from '../public/air.js'
import { project } from '../public/optics.js'
import { separation } from '../public/spatial.js'
import { weatherResponse } from '../functions/api/weather.js'

const site={lat:34.99481,lon:135.711693,elevation:26.6}
const view={elevation:5,bearing:270}
const time=Date.parse('2025-10-28T08:17:00Z')
function setup(t,offline=false) {
  globalThis.document={documentElement:{hasAttribute:()=>offline}}
  globalThis.location={protocol:'https:'}
  t.after(()=>{delete globalThis.document;delete globalThis.location})
  return new Atmosphere()
}

test('views use quarter-degree forecast nodes, and only a known direction adds distant ones',()=>{
  assert.deepEqual(cells(site,{}),[{lat:35,lon:135.75}])
  assert.deepEqual(cells({lat:-.05,lon:.1},{}),[{lat:0,lon:0}])
  const points=cells(site,view)
  assert.equal(points.length,6)
  assert.ok(points.at(-1).lon < 134)
  assert.deepEqual(cells(site,{elevation:90,bearing:270}),[points[0]])
})

test('projection waits for steady aim, fetches all columns, retains recent data and aborts on stop',async t=>{
  const air=setup(t), calls=[]
  const read=dt=>air.lookup(site,view,time+dt)
  t.mock.method(globalThis,'fetch',async (path,options)=>{
    calls.push({path,options})
    const {lat,lon}=Object.fromEntries(new URL(path,'https://example.org').searchParams)
    if (calls.length>6) throw new Error('Offline')
    return Response.json({lat:+lat,lon:+lon,at:time,ground:26,levels:[{p:400,z:7000,cover:80}],stations:[]})
  })
  assert.equal(read(0).complete,false)
  await setImmediate()
  assert.equal(read(500).profiles.length,1)
  assert.equal(calls.length,1)
  assert.equal(read(700).complete,false)
  await setImmediate()
  assert.equal(calls.length,6)
  assert.equal(read(900).complete,true)
  assert.equal(read(601_000).complete,true)
  await setImmediate()
  assert.equal(calls.length,12)
  assert.equal(read(602_000).complete,true)
  assert.equal(read(1201_000).profiles.length,0)
  const pending=calls.slice(12)
  air.clear()
  assert.ok(calls.every(c=>[...new URL(c.path,'https://example.org').searchParams.values()].every(x=>x*4%1===0)))
  assert.ok(pending.length && pending.every(c=>c.options.signal.aborted))
})

function paired(path,at) {
  const {lat,lon}=Object.fromEntries(new URL(path,'https://example.org').searchParams)
  const start=Math.floor(at/3_600_000)*3_600_000
  const levels=f=>[{p:400,z:7000+60*f,cover:60*f,rh:50}]
  const pair=[0,1].map(f=>({at:start+f*3_600_000,ground:26,levels:levels(f),stations:[]}))
  return {lat:+lat,lon:+lon,at,ground:26,levels:levels((at-start)/3_600_000),pair,
    stations:[{id:'TEST',lat:+lat,lon:+lon,at:start,layers:[{z:320}]}]}
}

test('cells served seconds apart agree at each frame and retain live station reports',async t=>{
  const air=setup(t)
  let count=0
  const read=dt=>air.lookup(site,view,time+dt)
  t.mock.method(globalThis,'fetch',async path=>Response.json(paired(path,time+1000*count++)))
  read(0)
  await setImmediate()
  read(700)
  await setImmediate()
  for (const dt of [3000,60_000]) {
    const {profiles,complete}=read(dt)
    assert.equal(complete,true)
    assert.equal(profiles.length,6)
    for (const p of profiles) {
      assert.equal(p.at,time+dt)
      assert.deepEqual(p.levels,profiles[0].levels)
      assert.equal(p.levels[0].z,7017+dt/60_000)
      assert.equal(p.stations[0].id,'TEST')
    }
  }
  assert.equal(count,6)
})

test('a column without humidity is served, and asked for again after a minute',async t=>{
  const air=setup(t)
  let now=time, damp=false
  const fetch=t.mock.method(globalThis,'fetch',async url=>{
    const {lat,lon}=Object.fromEntries(new URL(url,'https://example.org').searchParams)
    const start=Math.floor(now/3_600_000)*3_600_000
    const levels=[{p:400,z:7000,cover:50,...(damp && {rh:70})}]
    const pair=[0,1].map(f=>({at:start+f*3_600_000,ground:26,levels,stations:[]}))
    return Response.json({lat:+lat,lon:+lon,at:now,ground:26,levels,pair,stations:[]})
  })
  const read=()=>air.lookup(site,{elevation:90,bearing:null},now)
  read()
  await setImmediate()
  const calls=fetch.mock.calls.length
  assert.equal(read().complete,true)
  assert.equal(read().profiles[0].levels[0].rh,undefined)
  assert.equal(fetch.mock.calls.length,calls)
  damp=true
  now+=61_000
  read()
  await setImmediate()
  assert.equal(read().profiles[0].levels[0].rh,70)
  assert.equal(fetch.mock.calls.length,2*calls)
  now+=61_000
  read()
  assert.equal(fetch.mock.calls.length,2*calls)
})

test('an hourly pair expires at the UTC boundary and cannot fall back to a mismatched reading',async t=>{
  const air=setup(t)
  const boundary=Date.parse('2025-10-28T09:00:00Z')
  const read=dt=>air.lookup(site,{},boundary+dt)
  let at=boundary-1000
  const call=t.mock.method(globalThis,'fetch',async path=>{
    const data=paired(path,at)
    if (at===boundary) data.pair[1].at+=3600_000
    return Response.json(data)
  })
  read(-1000)
  await setImmediate()
  assert.equal(read(-500).complete,true)
  at=boundary
  assert.equal(read(0).complete,false)
  await setImmediate()
  assert.deepEqual(read(1000),{profiles:[],complete:false})
  at+=60_000
  read(60_000)
  await setImmediate()
  assert.equal(read(60_001).complete,true)
  assert.equal(call.mock.calls.length,3)
})

test('a stalled live connection times out without cancelling later attempts',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const air=setup(t)
  const call=t.mock.method(globalThis,'fetch',()=>new Promise(()=>{}))
  air.lookup(site,{},time)
  const signal=call.mock.calls[0].arguments[1].signal
  t.mock.timers.tick(10_000)
  await setImmediate()
  assert.equal(signal.aborted,true)
  assert.equal(air.controller.signal.aborted,false)
  air.lookup(site,{},time+60_000)
  assert.equal(call.mock.calls.length,2)
  air.clear()
  assert.equal(call.mock.calls[1].arguments[1].signal.aborted,true)
})

test('wrong cells, stale timestamps and malformed live levels cannot count toward coverage', async t=>{
  const air=setup(t)
  const column={lat:35,lon:135.75,at:time,ground:26,levels:[{p:400,z:7000,cover:80}],stations:[]}
  const failures=[
    {lon:135.5}, {at:time-20*60_000}, {at:time+20*60_000}, {levels:[null]},
    {levels:[{p:400,z:7000,cover:null}]}, {levels:[...column.levels,...column.levels]}
  ]
  let response
  const fetch=t.mock.method(globalThis,'fetch',async ()=>Response.json(response))
  const read=()=>air.lookup(site,{},time)
  for (const failure of failures) {
    response={...column,...failure}
    air.clear()
    read()
    await setImmediate()
    assert.deepEqual(read(),{profiles:[],complete:false})
  }
  const options=fetch.mock.calls[0].arguments[1]
  assert.equal(options.mode,'same-origin')
  assert.equal(options.redirect,'error')
})

test('a malformed station does not invalidate a complete live model column', async t=>{
  const air=setup(t)
  t.mock.method(globalThis,'fetch',async ()=>Response.json({
    lat:35,lon:135.75,at:time,ground:26,levels:[{p:400,z:7000,cover:80}],
    stations:[null,{id:'TEST',lat:35,lon:135.7,at:time,layers:[]}]
  }))
  air.lookup(site,{},time)
  await setImmediate()
  const result=air.lookup(site,{},time)
  assert.equal(result.complete,true)
  assert.deepEqual(result.profiles[0].stations,[])
})

test('offline edition makes no weather requests',t=>{
  const air=setup(t,true)
  const fetch=t.mock.method(globalThis,'fetch',async ()=>null)
  assert.deepEqual(air.lookup(site,view,time),{profiles:[],complete:false})
  assert.equal(fetch.mock.calls.length,0)
})

test('the proxy rejects precise coordinates, extra data, duplicates, out-of-range cells and writes locally',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',async ()=>{throw new Error('Unavailable')})
  const get=(params,method)=>weatherResponse('http://local/api/weather?'+params,method)
  for (const query of ['lat=34.99&lon=135.7','lat=35.255&lon=135','lat=35.5&lon=135.12','lat=&lon=0','lat=0&lon=-181','lat=2&lat=2','lat=1&lon=1&img=x','lon=1']) {
    assert.equal((await get(query)).status,400)
  }
  assert.equal((await get('lat=1&lon=1','POST')).status,405)
  assert.equal(fetch.mock.calls.length,0)
  assert.equal((await get('lat=35.25&lon=135.75')).status,503)
  assert.equal(fetch.mock.calls.length,3)
})

test('views near the horizon leave no height without a forecast column',()=>{
  for (const elevation of [5,5.5,6,7]) for (let bearing=0;bearing<360;bearing+=15) {
    const view={elevation,bearing}, columns=cells(site,view)
    assert.ok(columns.length<=6)
    for (let z=1;z<=15;z+=.5) {
      const point=project(site,view,z)
      assert.ok(Math.min(...columns.map(c=>separation(point,c)))<35.5, `${elevation} ${bearing} ${z}`)
    }
  }
})
