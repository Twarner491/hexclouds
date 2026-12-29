import assert from 'node:assert/strict'
import test from 'node:test'
import { segment, strongest, indexAt } from '../public/clouds.js'
import { forest } from '../public/forest.js'
import { dimensions } from '../public/features.js'

function landscape(cloud) {
  const w=192,h=128
  const pixels=new Uint8ClampedArray(w*h*4)
  for(let i=0;i<w*h;i++) {
    const x=i%w,y=Math.floor(i/w)
    const ground=y>=89+Math.floor(Math.sin(x/10)*5)
    const pink=cloud && ((x-96)/60)**2+((y-52)/18)**2<1
    const texture=10*Math.sin(y/3)+8*Math.cos(x/5)
    pixels.set(ground ? [90,65,35,255] : pink ? [229+texture,148+texture,128+texture,255]
      : [61+y,136+y*.6,203+y*.3,255],i*4)
  }
  return segment(pixels,w,h)
}

test('tree jumps are within the model and leaves are probability triples',()=>{
  assert.equal(forest.length,16)
  for(const tree of forest) {
    for(let j=0;j<tree.length;j+=4) {
      if(tree[j]===255) {
        assert.ok(Math.abs(255-tree[j+1]-tree[j+2]-tree[j+3])<=1)
      } else {
        const right=4*(tree[j+2]+256*tree[j+3])
        assert.ok(tree[j]<dimensions && right>j+4 && right<tree.length)
      }
    }
  }
})

test('a crisp horizon, clear gradient and flat warm wall have no cloud to select',()=>{
  const clear=landscape(false)
  assert.equal(strongest(clear),null)
  assert.equal(clear.mask.filter(Boolean).length,0)
  const wall=new Uint8Array(100*120*4)
  for(let i=0;i<wall.length;i+=4) wall.set([238,162,116,255],i)
  assert.equal(strongest(segment(wall,100,120)),null)
})

test('the ring can sample a textured sunlit cloud, but not clear sky or ground',()=>{
  const clouds=landscape(true)
  const best=strongest(clouds)
  assert.ok(best)
  assert.ok(clouds.mask[indexAt(clouds,best.u,best.v)])
  assert.ok(clouds.mask[indexAt(clouds,.5,.4)])
  assert.equal(clouds.mask[indexAt(clouds,.5,.1)],0)
  assert.equal(clouds.mask[indexAt(clouds,.5,.9)],0)
  assert.equal(indexAt(clouds,1,.4),-1)
  assert.equal(indexAt(clouds,.2,-.1),-1)
  assert.equal(strongest(clouds,best),best)
})

test('camera prefers a usable lens-axis sample while a photo may prefer the stronger cloud',()=>{
  const w=80,h=60,mask=new Uint8Array(w*h),scores=new Float32Array(w*h)
  const map={w,h,mask,scores}
  for(let x=14;x<27;x++) for(let y=10;y<24;y++) {
    mask[y*w+x]=2
    scores[y*w+x]=1.2
  }
  const center=indexAt(map,.5,.5)
  mask[center]=2
  scores[center]=.73
  assert.ok(strongest(map).u<.35)
  assert.deepEqual(strongest(map,null,true),{u:.5,v:.5})
  mask[center]=0
  assert.ok(strongest(map,{u:.5,v:.5},true).u<.35)
})

test('a scan artifact confined to an upper corner is never the automatic target',()=>{
  const w=80,h=60,mask=new Uint8Array(w*h),scores=new Float32Array(w*h)
  const map={w,h,mask,scores}
  for(let y=6;y<14;y++) for(let x=6;x<17;x++) {
    mask[y*w+x]=2
    scores[y*w+x]=1.1
  }
  assert.equal(strongest(map),null)
  const middle=indexAt(map,.5,.5)
  mask[middle]=2
  scores[middle]=1.2
  assert.deepEqual(strongest(map),{u:.5,v:.5})
})
