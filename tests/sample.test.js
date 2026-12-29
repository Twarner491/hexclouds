import assert from 'node:assert/strict'
import test from 'node:test'
import { colorOf, frame, readPatch } from '../public/sample.js'

function near(actual, expected, tolerance = 1e-8) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `Expected ${expected}, got ${actual}`)
}

test('hex reports the mean camera bytes, zero-padded and independent of alpha', () => {
  const sample = colorOf([0, 0, 2, 255, 2, 4, 28, 0])
  assert.equal(sample.hex, '#01020F')
  assert.deepEqual(sample.rgb, [1, 2, 15])
  assert.equal(sample.warm, false)
  const warm = colorOf([227, 171, 137, 255])
  assert.equal(warm.hex, '#E3AB89')
  assert.equal(warm.warm, true)
})

test('the model averages in linear light before rounding the displayed sRGB color', () => {
  const sample = colorOf([0, 0, 128, 255, 255, 10, 128, 255])
  assert.deepEqual(sample.rgb, [128, 5, 128])
  near(sample.linear[0], .5)
  near(sample.linear[1], 5 / (255 * 12.92))
  near(sample.linear[2], .2158605)
})

test('neutral, dark and blue patches are not warm, but only dark and clipped ones are unreadable', () => {
  for (const [r, g, b] of [[222,220,210], [50,20,9], [155,180,200], [220,90,150]]) {
    assert.equal(colorOf([r,g,b,255]).warm, false)
    assert.equal(colorOf([r,g,b,255]).exposed, true)
  }
  assert.equal(colorOf([49,20,9,255]).exposed, false)
  const ordinary = [200, 120, 100, 255]
  const quarterClipped = [252, 120, 100, 255, ...ordinary, ...ordinary, ...ordinary]
  assert.equal(colorOf(quarterClipped).exposed, false)
  assert.equal(colorOf([...quarterClipped, ...ordinary]).exposed, true)
})

test('cover crop with centered positioning trims the longer image dimension', () => {
  const tallScreen = frame(320, 640, 1920, 1080)
  assert.deepEqual(tallScreen.point(0, 0), { x: 690, y: 0 })
  assert.deepEqual(tallScreen.point(1, 1), { x: 1230, y: 1080 })
  const wideScreen = frame(640, 320, 1080, 1920)
  assert.deepEqual(wideScreen.point(0, 0), { x: 0, y: 690 })
  assert.deepEqual(wideScreen.point(1, 1), { x: 1080, y: 1230 })
})

test('screen and source coordinates round-trip across mobile and laptop crops', () => {
  for (const [w,h] of [[320,568], [1280,720], [844,390], [1024,1366]]) {
    for (const [iw,ih] of [[1920,1080], [1080,1920], [640,480]]) {
      const crop = frame(w,h,iw,ih)
      assert.deepEqual(crop.point(.5,.5), {x:iw/2, y:ih/2})
      for (const [u,v] of [[0,0], [.21,.8], [1,1]]) {
        const { x, y } = crop.point(u,v)
        const screen = crop.screen(x,y)
        near(screen.u, u)
        near(screen.v, v)
      }
    }
  }
})

const orange = [227, 171, 137]
const blue = [64, 128, 192]

function camera(background = blue) {
  const draws = []
  return {
    draws,
    drawImage(...args) { draws.push(args) },
    getImageData(x, y, w, h) {
      assert.deepEqual(draws.at(-1).slice(5), [x,y,w,h])
      const data = new Uint8ClampedArray(w*h*4)
      for (let i = 0; i < w*h; i++) {
        const center = Math.abs(i%9 - 4) <= 1 && Math.abs(Math.floor(i/9) - 4) <= 1
        data.set([...(w === 15 || center ? orange : background), 255], i*4)
      }
      return { data }
    }
  }
}

test('a raised warm patch keeps the central 3×3 out of the surrounding color', () => {
  const ctx = camera()
  const sample = readPatch(ctx, 'camera', { x:500.3, y:249.8 }, 1000, 500)
  assert.deepEqual(ctx.draws[0], ['camera',493,243,15,15,0,0,15,15])
  assert.deepEqual(ctx.draws[1], ['camera',430,180,140,140,0,0,9,9])
  assert.equal(sample.warm, true)
  assert.deepEqual(sample.rgb, orange)
  const light = colorOf([...blue,255]).linear
  for (const [i, x] of light.entries()) near(sample.surround[i], x)
  const luma = ([r,g,b]) => .2126*r + .7152*g + .0722*b
  near(sample.contrast, luma(orange) - luma(blue), 1e-4)
})

test('a featureless orange field keeps its color but is not a cloud detection', () => {
  const sample = readPatch(camera(orange), 'camera', { x:0, y:0 }, 640, 480)
  assert.equal(sample.hex, '#E3AB89')
  assert.equal(sample.contrast, 0)
  assert.equal(sample.warm, false)
})

test('each draw clears its destination and transparency in either window blocks a height', () => {
  for (const transparent of [15,9,null]) {
    const ctx=camera()
    const image=ctx.getImageData
    let cleared
    ctx.clearRect=(...args)=>{ cleared=args }
    ctx.getImageData=(x,y,w,h)=>{
      assert.deepEqual(cleared,[x,y,w,h])
      cleared=null
      const {data}=image(x,y,w,h)
      if (w===transparent) data[3]=128
      return {data}
    }
    const patch=readPatch(ctx,'image',{x:320,y:240},640,480)
    assert.equal(patch.warm,transparent===null)
  }
})

test('a transparent image cannot inherit a warm reading from the previous draw', () => {
  const pixels=new Uint8ClampedArray(15*15*4)
  const ctx={
    clearRect(){ pixels.fill(0) },
    drawImage(source){
      if (source==='opaque') for (let i=0;i<pixels.length;i+=4) pixels.set([...orange,255],i)
    },
    getImageData(x,y,w,h){ return {data:pixels.slice(0,w*h*4)} }
  }
  const sample=src=>readPatch(ctx,src,{x:320,y:240},640,480)
  assert.equal(sample('opaque').hex,'#E3AB89')
  const transparent=sample('transparent')
  assert.equal(transparent.hex,'#000000')
  assert.equal(transparent.warm,false)
})

test('both sample windows stay inside the sensor even at a corner', () => {
  const ctx = camera()
  readPatch(ctx, 'camera', { x:0, y:479 }, 640, 480)
  assert.deepEqual(ctx.draws[0], ['camera',0,465,15,15,0,0,15,15])
  const [, x, y, w, h] = ctx.draws[1]
  assert.equal(x, 0)
  near(w, 480*.28)
  near(h, w)
  near(y+h, 480)
})

test('a warm cluster of sharp lights retains its hex but cannot support a height', () => {
  const ctx=camera()
  const original=ctx.getImageData
  ctx.getImageData=(x,y,w,h)=>{
    const result=original(x,y,w,h)
    if (w===15) {
      for (let j=2;j<13;j++) for(const i of [4,10]) result.data.set([127,78,59,255],4*(w*j+i))
    }
    return result
  }
  const sample=readPatch(ctx,'street',{x:320,y:160},640,480)
  assert.ok(sample.contrast>9 && sample.rgb[0]>sample.rgb[1]+9)
  assert.equal(sample.sharp,true)
  assert.equal(sample.warm,false)
  assert.equal(readPatch(camera(),'sky',{x:320,y:160},640,480).sharp,false)
})

test('dark hills around a patch do not make open sky look sunlit',()=>{
  const sky=[221,194,151]
  const scene=land=>({
    drawImage() {},
    getImageData(x,y,w,h) {
      const data=new Uint8ClampedArray(w*h*4)
      for (let i=0;i<w*h;i++) data.set([...(w===9 && Math.floor(i/9)>=land ? [22,26,24] : sky),255],i*4)
      return {data}
    }
  })
  const {surround,linear}=readPatch(scene(6),'camera',{x:300,y:200},1000,500)
  for (const [i,x] of linear.entries()) near(surround[i],x)
})
