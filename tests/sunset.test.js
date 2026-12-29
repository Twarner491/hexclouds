import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shadowHeight } from '../public/sky.js'
import { section } from '../public/sunset.js'

const radius=p=>Math.hypot(p.x-326,p.y-345)
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8)

test('the tangent rises as the sun drops and the ray stops at the near surface',()=>{
  let previous=105,changes=0,visible=true
  for(let i=0;i<=220;i++) {
    const {sun,tangent,along,lit,end,limit}=section(12+i/10)
    assert.ok(sun.y>105 && radius(sun)>240+22)
    assert.ok(limit.y<previous)
    previous=limit.y
    near(radius(tangent),240)
    near((326-tangent.x)*along.x+(345-tangent.y)*along.y,0)
    near((limit.x-tangent.x)*along.y-(limit.y-tangent.y)*along.x,0)
    near((end.x-sun.x)*along.y-(end.y-sun.y)*along.x,0)
    assert.ok(end.x>sun.x)
    assert.equal(lit,limit.y>=70)
    if (lit) assert.deepEqual(end,{x:326,y:70})
    else {
      near(radius(end),240)
      assert.ok(end.x<tangent.x)
    }
    if (lit!==visible) changes++
    visible=lit
  }
  assert.equal(changes,1)
})

test('the shadow edge has the same height relative to radius as the overhead model',()=>{
  for (const angle of [12,18,24,30,34]) {
    near((105-section(angle).limit.y)/240,shadowHeight(angle,90,0)/6371)
  }
})
