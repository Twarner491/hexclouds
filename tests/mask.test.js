import assert from 'node:assert/strict'
import test from 'node:test'
import { coverage, inside, highlight } from '../public/mask.js'
import { fillCracks, selectStill } from '../public/finder.js'
import { frame } from '../public/sample.js'

function twoClouds() {
  const map={w:40,h:20,mask:new Uint8Array(800)}
  for(let y=4;y<17;y++) for(let x=4;x<36;x++) if(x<17 || x>20) map.mask[y*40+x]=2
  map.mask[10*40+9]=0
  map.mask[2*40+2]=2
  fillCracks(map)
  map.field=coverage(map)
  return map
}

test('cloud interiors survive small holes while the open gap, isolated dot and margins stay excluded',()=>{
  const map=twoClouds()
  for (const x of [6,9,14,24,33]) assert.ok(inside(map,(x+.5)/40,10.5/20))
  assert.equal(inside(map,2.5/40,2.5/20),false)
  for (const u of [-.1,0,.46,.48,.99,1]) assert.equal(inside(map,u,.5),false)
})

test('the veil and hit test agree on both sides of the contour',()=>{
  const map=twoClouds()
  const {data,width,height}=highlight(map,{createImageData:(width,height)=>
    ({width,height,data:new Uint8ClampedArray(width*height*4)})})
  for(let i=0;i<width*height;i++) {
    const selected=inside(map,(i%width+.5)/width,(Math.floor(i/width)+.5)/height)
    if(!data[i*4+3]) assert.ok(selected)
    if(data[i*4+3]>50 && data[i*4]===20) assert.equal(selected,false)
  }
})

test('a cool thumbnail winner gives way to a warm interior without changing the selectable mask',()=>{
  const map=twoClouds()
  const saved=map.mask.slice()
  map.scores=Float32Array.from(map.mask,(_,i)=>i%40<20 ? 1 : .99)
  const first=selectStill(map,()=>({warm:true}))
  const second=selectStill(map,p=>({warm:p.u>first.u+.05}))
  assert.ok(second.u>first.u+.05)
  assert.deepEqual(selectStill(map,()=>({warm:false})),first)
  assert.equal(selectStill(map,()=>({sharp:true,warm:false})),null)
  assert.ok(selectStill(map,p=>({usable:p.u>first.u+.05,warm:false})).u>first.u+.05)
  const fallback=selectStill(map,p=>({sharp:p.u===first.u,warm:false}))
  assert.ok(fallback && fallback.u!==first.u)
  assert.deepEqual(map.mask,saved)
})

test('point and screen transforms preserve the JPEG coordinates with a non-centered cover crop',()=>{
  for(const [w,h] of [[818,518],[304,480],[413,176]]) {
    const box=frame(w,h,916,1104,.36)
    const {u,v}=box.screen(550,375)
    const {x,y}=box.point(u,v)
    assert.ok(u>0 && u<1 && v>0 && v<1)
    assert.ok(Math.hypot(x-550,y-375)<1e-8)
  }
})
