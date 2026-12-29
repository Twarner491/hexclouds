import { clamp } from './sky.js'

const srgb = Array.from({length:256}, (_, i) => {
  const x = i/255
  return x <= .04045 ? x/12.92 : ((x+.055)/1.055)**2.4
})

// The displayed hex is the mean encoded color. The model averages in
// linear light, inverting the approximate sRGB transfer per pixel first.
export function colorOf(pixels) {
  const rgb = [0,0,0], linear = [0,0,0]
  const count = pixels.length/4
  let clipped = 0
  for (let i = 0; i < pixels.length; i += 4) {
    if (Math.max(pixels[i],pixels[i+1],pixels[i+2]) >= 252) clipped++
    for (let c = 0; c < 3; c++) {
      rgb[c] += pixels[i+c]
      linear[c] += srgb[pixels[i+c]]
    }
  }
  for (let c = 0; c < 3; c++) {
    rgb[c] = Math.round(rgb[c]/count)
    linear[c] /= count
  }
  const [r,g,b] = rgb
  const hex = '#' + rgb.map(n=>n.toString(16).padStart(2,'0')).join('').toUpperCase()
  const warm = r >= 85 && r-g >= 9 && r-b >= 14 && b <= g+42
  // A camera's white balance can move any fixed color cutoff, so a reading
  // only needs a patch that is neither clipped nor nearly black.
  const exposed = Math.max(r,g,b) >= 50 && clipped/count < .25
  return {rgb, linear, hex, warm, exposed}
}

// Mirror CSS object-fit:cover and vertical object-position exactly.
export function frame(w,h,iw,ih,anchor=.5) {
  const scale = Math.max(w/iw,h/ih)
  return {
    point(u,v) { return {x:iw/2+(u-.5)*w/scale, y:ih*anchor+(v-anchor)*h/scale} },
    screen(x,y) { return {u:.5+(x-iw/2)*scale/w, v:anchor+(y-ih*anchor)*scale/h} }
  }
}

export function readPatch(ctx, source, point, width, height) {
  const size = 15
  const x = clamp(Math.round(point.x)-7,0,width-size)
  const y = clamp(Math.round(point.y)-7,0,height-size)
  // A transparent pixel drawn source-over would retain the previous
  // sample. Some offline tests provide a fresh buffer for every draw.
  ctx.clearRect?.(0,0,size,size)
  ctx.drawImage(source,x,y,size,size,0,0,size,size)
  const pixels = ctx.getImageData(0,0,size,size).data
  const color = colorOf(pixels)
  // Headlights and illuminated buildings can merge into a soft orange
  // patch at detector resolution. Recheck abrupt edges on the source.
  // Count horizontal and vertical neighbours once, without wrapping rows.
  let edges=0, opaque=true
  const jump=(i,j)=>Math.abs(54*(pixels[i]-pixels[j])+183*(pixels[i+1]-pixels[j+1])+
    19*(pixels[i+2]-pixels[j+2]))>24*256
  for (let i=0; i<pixels.length; i+=4) {
    if (pixels[i+3]!==255) opaque=false
    if (i%(4*size) && jump(i,i-4)) edges++
    if (i>=4*size && jump(i,i-4*size)) edges++
  }
  const sharp=edges>=15
  // The sky around the patch, from the full image and not its CSS crop.
  const span = Math.min(width,height)*.28
  ctx.clearRect?.(0,0,9,9)
  ctx.drawImage(source,clamp(x+7-span/2,0,width-span),clamp(y+7-span/2,0,height-span),span,span,0,0,9,9)
  const scene = ctx.getImageData(0,0,9,9).data
  const texture = new Float32Array(81)
  const ring = []
  for (let i = 0; i < 81; i++) {
    if (scene[i*4+3]!==255) opaque=false
    const [r,g,b] = scene.subarray(i*4,i*4+3)
    texture[i] = .2126*r + .7152*g + .0722*b
    if (Math.abs(i%9-4) > 1 || Math.abs(Math.floor(i/9)-4) > 1) ring.push([r,g,b,255])
  }
  // Hills, trees and roofs are far darker than the sky. Leave them out, or
  // open sky beside them would look like a cloud in the Sun.
  const light = ([r,g,b]) => .2126*srgb[r] + .7152*srgb[g] + .0722*srgb[b]
  const bright = ring.map(light).sort((a,b) => b-a)[14]
  const avg = colorOf(ring.filter(p => light(p) >= .2*bright).flat())
  const contrast = Math.max(...texture) - Math.min(...texture)
  const usable = opaque && color.exposed && contrast >= 9 && !sharp
  return { ...color, opaque, usable, warm:usable && color.warm, sharp, surround:avg.linear, contrast }
}
