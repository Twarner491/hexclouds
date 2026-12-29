import { segment, strongest } from './clouds.js'
import { coverage, inside, highlight } from './mask.js'
import { photoView } from './view.js'

// Keep the mask, auto selection and measurements in image coordinates for
// stills. A different viewport then changes only how the result is drawn.
export function skyMask(pixels,w,h,info) {
  const map=segment(pixels,w,h)
  if (info?.horizon || info?.manualPitch) {
    for (let i=0;i<map.mask.length;i++) {
      if (!map.mask[i]) continue
      const u=(i%w+.5)/w, v=(Math.floor(i/w)+.5)/h
      const ray=photoView(info,u*info.width,v*info.height)
      if (!ray) continue
      if (ray.elevation<5) map.mask[i]=0
      // Prefer a shorter viewing path. Grazing rays can travel more
      // than four times the cloud height through intervening haze.
      else map.scores[i]*=Math.min(1,4*Math.sin(ray.elevation*Math.PI/180))
    }
  }
  fillCracks(map)
  map.field=coverage(map)
  for(let i=0;i<map.mask.length;i++) {
    if(map.mask[i] && !inside(map,(i%w+.5)/w,(Math.floor(i/w)+.5)/h)) map.mask[i]=0
  }
  return map
}

// A very small closing fills single thumbnail-sized cracks inside a cloud.
// Never enlarge an outer boundary or create a new isolated region.
export function fillCracks({mask,w,h}) {
  const source=mask.slice()
  for (let i=w+1;i<mask.length-w-1;i++) {
    if (source[i] || i%w===0 || i%w===w-1) continue
    let count=0
    for(let y=-w;y<=w;y+=w) for(let x=-1;x<=1;x++) if(source[i+y+x]) count++
    if(count>=6) mask[i]=2
  }
}

// The thumbnail and full resolution patch can disagree at a bright edge.
// Try a few distinct cloud interiors, first for a color that needs direct
// sunlight, then for any warm light, then for any patch that can be read.
// Never use a forecast or a desired altitude to choose the sample. Skip
// sharp foreground candidates.
export function selectStill(map,check) {
  const {w,h}=map
  const first=strongest(map)
  if(!first) return null
  let fallback=null, warm=null, readable=null
  function usable(point) {
    const patch=check(point)
    if (!patch.sharp && !fallback) fallback=point
    if (patch.usable && !readable) readable=point
    if (patch.warm && !warm) warm=point
    return patch.warm && patch.sunlit!==false
  }
  if(usable(first)) return first
  const copy={...map,mask:map.mask.slice()}
  let spot=first
  const r=Math.ceil(.055*Math.min(w,h))
  for(let i=0;i<5;i++) {
    const x=Math.floor(spot.u*w), y=Math.floor(spot.v*h)
    for(let row=Math.max(0,y-r);row<=Math.min(h-1,y+r);row++) {
      copy.mask.fill(0,row*w+Math.max(0,x-r),row*w+Math.min(w,x+r+1))
    }
    spot=strongest(copy)
    if (!spot) break
    if (usable(spot)) return spot
  }
  return warm ?? readable ?? fallback
}

export class CloudFinder {
  constructor(hint) {
    this.hint=hint
    this.canvas=document.createElement('canvas')
    this.ctx=this.canvas.getContext('2d',{willReadFrequently:true})
    this.reset()
  }

  reset() {
    clearTimeout(this.hide)
    this.hint.classList.remove('visible')
    this.hint.width=this.canvas.width=1
    this.map=this.rendered=null
    this.holding=false
    this.last=-Infinity
  }

  update({source,crop,box,w:width,h:height},refresh,info) {
    const now=performance.now()
    if(this.map && (!refresh || now-this.last<400)) return
    const a=info ? {x:0,y:0} : crop.point(0,0)
    const b=info ? {x:width,y:height} : crop.point(1,1)
    const size=info ? {width,height} : box
    const scale=192/Math.max(size.width,size.height)
    const w=Math.max(16,Math.round(size.width*scale)),h=Math.max(16,Math.round(size.height*scale))
    const {canvas,ctx}=this
    if(canvas.width!==w || canvas.height!==h) {
      canvas.width=w
      canvas.height=h
      ctx.imageSmoothingQuality='high'
    }
    ctx.clearRect(0,0,w,h)
    ctx.drawImage(source,a.x,a.y,b.x-a.x,b.y-a.y,0,0,w,h)
    this.map=skyMask(ctx.getImageData(0,0,w,h).data,w,h,info)
    this.last=now
    this.info=info
    this.crop=crop
    if(this.holding) this.reveal(true)
  }

  has(point) {
    if(!point || !this.map || point.u<0 || point.u>=1 || point.v<0 || point.v>=1) return false
    let {u,v}=point
    if(this.info) {
      const {x,y}=this.crop.point(u,v)
      u=x/this.info.width
      v=y/this.info.height
    }
    return inside(this.map,u,v)
  }

  best(previous,preferAxis,check) {
    if(!this.map) return null
    if (!this.info) return strongest(this.map,previous,preferAxis)
    const {width,height}=this.info
    const best=check ? selectStill(this.map,({u,v})=>check({x:u*width,y:v*height})) : strongest(this.map)
    if(!best) return null
    const pos=this.crop.screen(best.u*width,best.v*height)
    return this.has(pos) ? pos : null
  }

  reveal(hold=false) {
    if(!this.map) return
    this.holding=hold
    if(this.rendered!==this.map) {
      const ctx=this.hint.getContext('2d')
      const image=highlight(this.map,ctx)
      this.hint.width=image.width
      this.hint.height=image.height
      // Map the rounded thumbnail dimensions back through the exact crop.
      const start=this.info ? this.crop.screen(0,0) : {u:0,v:0}
      const end=this.info ? this.crop.screen(this.info.width,this.info.height) : {u:1,v:1}
      Object.assign(this.hint.style,{
        left:start.u*100+'%',top:start.v*100+'%',
        width:(end.u-start.u)*100+'%',height:(end.v-start.v)*100+'%'
      })
      ctx.putImageData(image,0,0)
      this.rendered=this.map
    }
    this.hint.classList.add('visible')
    clearTimeout(this.hide)
    if(!hold) this.end(1100)
  }

  end(delay=140) {
    this.holding=false
    clearTimeout(this.hide)
    this.hide=setTimeout(()=>this.hint.classList.remove('visible'),delay)
  }
}
