import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { readMetadata } from '../public/metadata.js'
import { resolvePhoto } from '../public/photo.js'
import { detectHorizon, photoView } from '../public/view.js'
import { selectStill, skyMask } from '../public/finder.js'
import { readPatch } from '../public/sample.js'
import { PhotoArchive } from '../public/archive.js'
import { illumination, readLayers, sunlit } from '../public/optics.js'

const jpeg=readFileSync(new URL('../public/lands-end.jpg',import.meta.url))

test('the example JPEG records the rounded site, capture time and adjusted crop optics', async()=>{
  assert.deepEqual(await readMetadata(new Blob([jpeg])), {
    lat:37.8, lon:-122.5, elevation:20,
    time:Date.parse('2026-11-14T17:18:14-08:00'), localTime:'2026-11-14T17:18:14',
    bearing:248.94, focal35:70, focalAspect:1104/916
  })
})

// Stand in for the browser's JPEG decoder and canvas without saving files.
// Production code still chooses the frame, pixel, patch and reference areas.
function decode(input,...args) {
  return execFileSync('magick',['jpeg:-','-auto-orient',...args],{input,maxBuffer:2*1024*1024})
}

function pixels(bytes,w,h,...crop) {
  return decode(bytes,...crop,'-resize',w+'x'+h+'!','-depth','8','rgba:-')
}

async function measure(file) {
  const bytes=Buffer.from(await file.arrayBuffer())
  const [width,height]=decode(bytes,'-format','%w %h','info:').toString().split(' ').map(Number)
  function preview(size) {
    const scale=size/Math.max(width,height)
    const w=Math.round(width*scale), h=Math.round(height*scale)
    return {width:w,height:h,data:pixels(bytes,w,h)}
  }
  const info=resolvePhoto(await readMetadata(file))
  const horizon=detectHorizon(preview(640))
  assert.ok(horizon,'no sea horizon found')
  Object.assign(info,{width,height,horizon})
  const image=preview(192)
  const map=skyMask(image.data,image.width,image.height,info)
  const ctx={
    drawImage(input,x,y,w,h,dx,dy,outW,outH) {
      const [left,top,sw,sh]=[x,y,w,h].map(Math.round)
      this.data=pixels(input,outW,outH,'-crop',sw+'x'+sh+'+'+left+'+'+top,'+repage')
    },
    getImageData() { return {data:this.data} }
  }
  const sample=({x,y})=>readPatch(ctx,bytes,{x,y},width,height)
  const best=selectStill(map,({u,v})=>{
    const patch=sample({x:u*width,y:v*height})
    return {...patch,sunlit:sunlit(patch)}
  })
  assert.ok(best,'no cloud selected')
  const point={x:best.u*width,y:best.v*height}
  const view={...photoView(info,point.x,point.y),headingError:15}
  assert.ok(view.elevation>=5 && Number.isFinite(view.bearing))
  const patch=sample(point)
  assert.ok(patch.usable)
  const light=illumination(info.time,info,view)
  assert.equal(light.state,'dusk')
  const archive=new PhotoArchive(info,()=>{})
  archive.fetch=()=>assert.fail('the bundled hourly profiles should cover this sightline offline')
  try {
    const {profiles,complete}=archive.lookup(view,false)
    assert.ok(complete)
    // One case, not proof. San Francisco airport, 23 km away and off this
    // view, reported broken cloud at 5.5 and 6.1 km within the hour.
    const reading=readLayers(info.time,info,view,patch,profiles)
    assert.equal(reading.kind,'likely')
    assert.ok(reading.lo<=reading.bandMedian && reading.bandMedian<=reading.hi)
    assert.ok(reading.lo>5 && reading.hi<7.5, JSON.stringify(reading))
    return {point,view,hex:patch.hex,reading}
  } finally {
    archive.close()
  }
}

const absent=spawnSync('magick',['-version']).error?.code==='ENOENT'
test('automatic measurement agrees for the bundled JPEG and a renamed upload of the same bytes',
  {skip:absent && 'ImageMagick is unavailable'},async()=>{
    const example=await measure(new Blob([jpeg],{type:'image/jpeg'}))
    const upload=await measure(new File([jpeg],'IMG_4721.jpg',{type:'image/jpeg',lastModified:0}))
    assert.deepEqual(upload,example)
  })
