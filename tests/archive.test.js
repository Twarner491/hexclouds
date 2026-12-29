import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { PhotoArchive } from '../public/archive.js'
import { cells } from '../public/air.js'

const time=Date.parse('2025-10-28T08:17:00Z')
const hour=Math.floor(time/3600000)*3600
const info={lat:34.99481,lon:135.711693,elevation:26.6,time}
const west={elevation:10,bearing:270}

function response({lat,lon},start=hour) {
  return {lat,lon,hour:start,profiles:[0,3600].map(offset=>({
    ground:3,stations:[],at:(start+offset)*1000,
    levels:[{p:500,z:5400+offset/60,cover:50,rh:50}]
  }))}
}
function server(t,revise=r=>r) {
  globalThis.location={protocol:'https:'}
  globalThis.document={documentElement:{hasAttribute:()=>false}}
  t.after(()=>{ delete globalThis.location; delete globalThis.document })
  t.mock.method(Date,'now',()=>time+3600000)
  return t.mock.method(globalThis,'fetch',async path=>{
    const params=new URL(path,'https://example.org').searchParams
    const lat=+params.get('lat'),lon=+params.get('lon')
    return Response.json(revise(response({lat,lon},+params.get('hour'))))
  })
}

test('ordinary photos fetch only rounded cells for the active ray, with no repeat on a nearby drag',async t=>{
  const fetch=server(t),update=t.mock.fn()
  const archive=new PhotoArchive(info,update,[])
  const points=cells(info,west)
  assert.equal(points.length,5)
  assert.equal(archive.lookup(west,true).complete,false)
  assert.equal(fetch.mock.calls.length,0)
  archive.lookup(west,false)
  await setImmediate()
  const result=archive.lookup(west,false)
  assert.equal(result.complete,true)
  assert.equal(update.mock.calls.length,1)
  assert.ok(result.profiles.every(p=>p.at===time && p.levels[0].z===5417))
  assert.deepEqual(fetch.mock.calls.map(c=>c.arguments[0]),
    points.map(({lat,lon})=>'/api/weather?lat='+lat+'&lon='+lon+'&hour='+hour))
  archive.lookup({elevation:10,bearing:90},true)
  archive.lookup(null,false)
  assert.equal(archive.loading,false)
  assert.equal(archive.active.length,0)
  archive.close()
  assert.equal(archive.controller.signal.aborted,true)
})

test('opening the palette can fill five extra cells per photo without displacing the active reading',async t=>{
  const fetch=server(t),update=t.mock.fn()
  const archive=new PhotoArchive(info,update,[])
  const east={elevation:10,bearing:90}
  archive.lookup(west,false)
  await setImmediate()
  const before=fetch.mock.calls.length,key=archive.key
  assert.equal(archive.cached(east),null)
  assert.equal(fetch.mock.calls.length,before)
  assert.equal(await archive.fillPalette([east,west,east]),true)
  assert.ok(archive.cached(east))
  await archive.fillPalette([{elevation:5,bearing:0},{elevation:6,bearing:180}])
  assert.equal(await archive.fillPalette([east,west]),false)
  assert.equal(archive.key,key)
  assert.equal(archive.lookup(west,false).complete,true)
  assert.equal(update.mock.calls.length,1)
  assert.ok(fetch.mock.calls.length<=before+5)
  archive.close()
})

test('scans older than the forecast archive skip weather requests for the reading and palette',async t=>{
  const fetch=server(t)
  const archive=new PhotoArchive({...info,time:Date.UTC(1997,8,3)},()=>{},[])
  assert.deepEqual(archive.lookup(west,false),{profiles:[],complete:false})
  assert.equal(archive.loading,false)
  assert.equal(await archive.fillPalette([west]),false)
  assert.equal(fetch.mock.calls.length,0)
  archive.close()
})

test('a stalled body still allows partial updates and leaves the archive idle after timeout',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const fetch=server(t)
  fetch.mock.mockImplementationOnce(async()=>({ok:true,json:()=>new Promise(()=>{})}))
  const update=t.mock.fn()
  const archive=new PhotoArchive(info,update,[])
  const read=()=>archive.lookup(west,false)
  read()
  await setImmediate()
  assert.ok(update.mock.calls.length>0)
  assert.equal(read().profiles.length,4)
  assert.equal(archive.loading,true)
  const count=update.mock.calls.length
  t.mock.timers.tick(30_000)
  await setImmediate()
  assert.equal(fetch.mock.calls[0].arguments[1].signal.aborted,true)
  assert.equal(archive.controller.signal.aborted,false)
  assert.equal(update.mock.calls.length,count+1)
  assert.equal(read().complete,false)
  assert.equal(archive.loading,false)
  assert.equal(fetch.mock.calls.length,5)
  archive.close()
})

test('a partial forecast can never authorize the single-layer estimate',async t=>{
  server(t,r=>r.lon===135.75 ? r : {...r,profiles:[]})
  const update=t.mock.fn()
  const archive=new PhotoArchive(info,update,[])
  archive.lookup(west,false)
  await setImmediate()
  const partial=archive.lookup(west,false)
  assert.equal(partial.complete,false)
  assert.equal(partial.profiles.length,1)
  assert.equal(archive.loading,false)
  assert.equal(archive.lookup({},false).complete,true)
  archive.close()
})

test('a transient archive miss retries only the failed cell after a minute',async t=>{
  let fail=true
  const fetch=server(t,r=>fail && r.lon===135.75 ? {...r,profiles:[]} : r)
  const archive=new PhotoArchive(info,t.mock.fn(),[])
  const read=()=>archive.lookup(west,false)
  read()
  await setImmediate()
  fail=false
  assert.equal(read().complete,false)
  assert.equal(archive.loading,false)
  assert.equal(fetch.mock.calls.length,5)
  Date.now.mock.mockImplementation(()=>time+3_660_000)
  assert.equal(read().complete,false)
  assert.equal(archive.loading,true)
  await setImmediate()
  assert.equal(read().complete,true)
  assert.equal(archive.loading,false)
  assert.equal(fetch.mock.calls.length,6)
  archive.close()
})

test('missing humidity keeps the column and is asked for once more',async t=>{
  let fail=true
  const recent=Date.parse('2026-06-01T03:17:00Z'),start=Math.floor(recent/3600000)*3600
  const fetch=server(t,r=>({...r,profiles:r.profiles.map(p=>({...p,levels:p.levels.map(({rh,...l})=>fail?l:{...l,rh})}))}))
  Date.now.mock.mockImplementation(()=>recent+3600000)
  const archive=new PhotoArchive({...info,time:recent},t.mock.fn(),[])
  const read=()=>archive.lookup({},false)
  read()
  await setImmediate()
  assert.equal(read().complete,true)
  assert.equal(read().profiles[0].levels[0].rh,undefined)
  assert.equal(fetch.mock.calls.length,1)
  fail=false
  Date.now.mock.mockImplementation(()=>recent+3_660_001)
  read()
  await setImmediate()
  assert.equal(read().profiles[0].levels[0].rh,50)
  Date.now.mock.mockImplementation(()=>recent+9_000_000)
  read()
  assert.equal(fetch.mock.calls.length,2)
  archive.close()
})

test('an archive is scoped to the hour and location, and closing suppresses late refreshes',async t=>{
  const fetch=server(t),update=t.mock.fn(),site=cells(info,{})[0]
  const archive=new PhotoArchive(info,update,[
    response(site,hour-3600),response({...site,lon:site.lon+.25})
  ])
  assert.equal(archive.lookup({},false).complete,false)
  archive.close()
  await setImmediate()
  assert.equal(fetch.mock.calls.length,1)
  assert.equal(fetch.mock.calls[0].arguments[1].signal.aborted,true)
  assert.equal(update.mock.calls.length,0)
})

test('a failed cell is tried once more on its own, and never again without an interaction',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const fetch=server(t,r=>({...r,profiles:[]}))
  const archive=new PhotoArchive(info,()=>archive.lookup({},false),[])
  archive.lookup({},false)
  await setImmediate()
  assert.equal(fetch.mock.calls.length,1)
  Date.now.mock.mockImplementation(()=>time+3_661_000)
  t.mock.timers.tick(60_100)
  await setImmediate()
  assert.equal(fetch.mock.calls.length,2)
  Date.now.mock.mockImplementation(()=>time+3_800_000)
  t.mock.timers.tick(600_000)
  await setImmediate()
  assert.equal(fetch.mock.calls.length,2)
  archive.close()
})
