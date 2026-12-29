import test from 'node:test'
import assert from 'node:assert/strict'
import worker from '../worker.js'

const root = 'https://hexclouds.com'
const ctx = {waitUntil(){}}
const env = {
  ASSETS:{fetch:()=>new Response('static')},
  WEATHER_LIMIT:{limit:async()=>({success:true})}
}
test('canonical links keep the selected view and upgrade insecure requests', async()=>{
  for (const url of ['http://hexclouds.com/?about','https://www.hexclouds.com/?about']) {
    const response=await worker.fetch(new Request(url),env,ctx)
    assert.equal(response.status,308)
    assert.equal(response.headers.get('Location'),root+'/?about')
  }
  assert.equal(await (await worker.fetch(new Request(root),env,ctx)).text(),'static')
})

test('edge rejects cross-site requests and throttles without contacting weather providers',async t=>{
  t.mock.method(globalThis,'fetch',()=>assert.fail('unexpected upstream'))
  const url = root+'/api/weather?lat=40&lon=-110'
  const denied = await worker.fetch(new Request(url,{headers:{'Sec-Fetch-Site':'cross-site'}}),env,ctx)
  assert.equal(denied.status,403)
  const limited = await worker.fetch(new Request(url,{headers:{'CF-Connecting-IP':'192.0.2.5'}}),{
    WEATHER_LIMIT:{limit:async({key})=>({success:key!=='192.0.2.5'})}
  },ctx)
  assert.equal(limited.status,429)
  assert.equal(limited.headers.get('Retry-After'),'60')
  assert.match(limited.headers.get('Cache-Control'),/no-store/)
  for(const [path,status] of [['/api/weather?lat=40.13&lon=2',400],['/api/unknown',404]]) {
    assert.equal((await worker.fetch(new Request(root+path),env,ctx)).status,status)
  }
})

test('one IPv6 network shares a limit and a visitor who leaves cannot stall the next one',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:503}))
  const keys=[], kept=[]
  const call=ip=>worker.fetch(new Request(root+'/api/weather?lat=1&lon=1',{headers:{'CF-Connecting-IP':ip}}),{
    WEATHER_LIMIT:{limit:async({key})=>{ keys.push(key); return {success:true} }}
  },{waitUntil:reply=>kept.push(reply)})
  await Promise.all(['2001:db8:1:2::9','2001:db8:1:2:aaaa:bbbb:cccc:dddd','2001:db8::9','192.0.2.7'].map(call))
  assert.deepEqual(keys,['2001:db8:1:2','2001:db8:1:2','2001:db8:0:0','192.0.2.7'])
  assert.equal(kept.length,4)
  assert.equal((await kept[0]).status,503)
})
