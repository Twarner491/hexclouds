import { dimensions, features } from './features.js'
import { forest } from './forest.js'

// The model runs only on a thumbnail. Full-resolution pixels are sampled
// separately for the actual color reading, never from these class votes.
export function predict(pixels,w,h) {
  const input=features(pixels,w,h)
  const votes=new Float32Array(w*h)
  const land=new Float32Array(w*h)
  for(const tree of forest) {
    for(let i=0,offset=0; i<w*h; i++,offset+=dimensions) {
      let j=0
      while (tree[j]!==255) {
        j=input[offset+tree[j]] <= tree[j+1] ? j+4 : 4*(tree[j+2]+tree[j+3]*256)
      }
      votes[i]+=tree[j+1]/(255*forest.length)
      land[i]+=tree[j+3]/(255*forest.length)
    }
  }
  return {votes,land}
}

// Reject nearly planar gradients (open sky) and high-frequency hard edges.
// The residual is local luminance variance after subtracting the best-fit
// plane. Removing tiny disconnected islands suppresses isolated highlights.
export function segment(pixels,w,h) {
  const {votes,land}=predict(pixels,w,h)
  const n=w*h, mask=new Uint8Array(n), scores=new Float32Array(n)
  const gray=new Float32Array(n)
  for(let i=0; i<n; i++) gray[i]=(54*pixels[4*i]+183*pixels[4*i+1]+19*pixels[4*i+2])/256
  // The top of a sky photo needs a broad area with plausible sky
  // texture. This rejects isolated lamp halos in otherwise dark rooms.
  let open=0
  for(let i=0;i<w*Math.ceil(h/4);i++) if(gray[i]>60 && land[i]<.45) open++
  if(open<n*.05) return {w,h,mask,scores}
  const soft=new Uint8Array(n)
  for(let y=2; y<h-2; y++) for(let x=2; x<w-2; x++) {
    const i=y*w+x
    const r=pixels[i*4],g=pixels[i*4+1],b=pixels[i*4+2]
    const warm=r>g+8 && r>b+14 && b<=g+42
    if(gray[i]<48 || gray[i]>251) continue
    const violet=gray[i]<157 && b>=g && b-g<38 && g-r<24
    const strong=land[i]<.69 && votes[i]>=(warm ? .26 : .43)
    if(!strong && !violet && votes[i]<.24) continue
    let s=0,ss=0,sx=0,sy=0,edge=0,peak=0
    for(let dy=-2;dy<=2;dy++) for(let dx=-2;dx<=2;dx++) {
      const j=i+dy*w+dx, v=gray[j]
      s+=v; ss+=v*v; sx+=dx*v; sy+=dy*v
      const jump=Math.max(dx<2 ? Math.abs(v-gray[j+1]) : 0,dy<2 ? Math.abs(v-gray[j+w]) : 0)
      peak=Math.max(peak,jump)
      if(jump>24) edge++
    }
    const residual=(ss-s*s/25-(sx*sx+sy*sy)/50)/25
    if(edge>5 || peak>49) continue
    const bend=x>=5 && x<w-5 && y>=5 && y<h-5 ?
      Math.abs(gray[i-5]+gray[i+5]-2*gray[i])+Math.abs(gray[i-5*w]+gray[i+5*w]-2*gray[i]) : 0
    if(residual<1.7 && !(residual>.14 && bend>13 && bend<85)) continue
    if(strong) mask[i]=1
    else if(violet || land[i]<.52) soft[i]=1
    scores[i]=votes[i]*.38 + (warm && r>85 && r<251 ? .5+Math.min(.32,(r-b)/230):0)
      + Math.min(.24,residual/250)
  }
  // A road below a treeline can look like a bright cloud. Mark a column
  // obstructed only after substantial evidence of dark foreground.
  // A cloud crossing an open gap in the skyline still has support.
  const blocked=new Uint16Array(w).fill(h)
  // Some soft surfaces (a reservoir reflecting the sky, for example)
  // are part of a larger connected foreground. Follow the broad band of
  // foreground votes up from the bottom. Do not bridge an open skyline.
  let ground=h
  for (let y=h-1;y>=0;y--) {
    let evidence=0
    for(let i=y*w;i<(y+1)*w;i++) evidence+=land[i]
    if(evidence<.6*w) break
    ground=y
  }
  if(h-ground>=.08*h) {
    mask.fill(0,ground*w)
    soft.fill(0,ground*w)
  }
  for(let x=0;x<w;x++) {
    let foreground=0
    for(let y=0;y<h;y++) {
      const i=y*w+x
      if(land[i]>.75 && gray[i]<100) foreground++
      if(foreground>.08*h) { blocked[x]=y; break }
    }
  }
  const queue=new Int32Array(n)
  for(let start=0;start<n;start++) {
    if(mask[start]!==1) continue
    let count=1,interior=0
    let warmth=0,green=0,dx=0,dy=0,ripples=0
    queue[0]=start
    mask[start]=2
    for(let k=0;k<count;k++) {
      const j=queue[k], x=j%w, y=Math.floor(j/w)
      const u=(x+.5)/w, v=(y+.5)/h
      // Corner-only islands are often lens flares, film edges or stamps.
      if(y<blocked[x] && v<.82 && (v>.15 || (u>.1 && u<.9))) interior++
      warmth+=pixels[4*j]-pixels[4*j+1]
      green+=2*pixels[4*j+1]-pixels[4*j]-pixels[4*j+2]
      const above=gray[j]-gray[j-w], below=gray[j]-gray[j+w]
      if((above>1 && below>1) || (above< -1 && below< -1)) ripples++
      dx+=Math.abs(gray[j]-gray[j-1])
      dy+=Math.abs(above)
      for(const next of [j-w,j+w,j-1,j+1]) {
        if(mask[next]!==1) continue
        mask[next]=2
        queue[count++]=next
      }
    }
    // Reject greenish water only if many narrow horizontal ripples
    // repeat across the region. A single sharp horizon is insufficient.
    const water=warmth<0 && green>8*count && dy>1.5*dx && ripples>.3*count
    if(water || count<Math.max(20,n*.0025) || interior<9) {
      for(let k=0;k<count;k++) mask[queue[k]]=0
    }
  }
  // Grow strong regions across low-contrast cloud interiors. Stop at
  // abrupt edges, clear-sky gradients, and unconnected foreground.
  let total=0
  for(let i=0;i<n;i++) if(mask[i]) queue[total++]=i
  for(let k=0;k<total;k++) {
    const j=queue[k]
    for(const next of [j-w,j+w,j-1,j+1]) {
      if(!soft[next] || Math.abs(gray[j]-gray[next])>18) continue
      soft[next]=0
      mask[next]=2
      queue[total++]=next
    }
  }
  return {w,h,mask,scores}
}

export function indexAt(map, u,v) {
  if (!map || u<0 || v<0 || u>=1 || v>=1) return -1
  return Math.floor(v*map.h)*map.w+Math.floor(u*map.w)
}

export function strongest(map,previous,preferAxis=false) {
  const {mask,w,h,scores}=map
  let best=null,max=-Infinity,onlyCorners=true
  const current=previous && indexAt(map,previous.u,previous.v)
  for(let y=2;y<h-2;y++) for(let x=2;x<w-2;x++) {
    const i=y*w+x
    if(!mask[i] || x<w*.065 || x>w*.935 || y<h*.07 || y>h*.93) continue
    if(y>h*.81 && (x<w*.2 || x>w*.8)) continue
    // If the only candidates are in the two upper corners, leave the
    // choice to the photographer. Bright scan edges often occur here.
    if(y>=h*.25 || (x>=w*.25 && x<w*.75)) onlyCorners=false
    let support=0
    for(let dy=-1;dy<=1;dy++) for(let dx=-1;dx<=1;dx++) {
      const j=i+dy*w+dx
      if(mask[j]) support+=scores[j]
    }
    const u=(x+.5)/w,v=(y+.5)/h
    const score=scores[i]*.5 + support/18 - .33*Math.hypot(u-.5,v-.5)
    if(score>max) { best={u,v}; max=score }
  }
  // Prefer the optical axis for orientation sensors. Keep an existing
  // selection through modest noise to avoid moving during the fade test.
  if(previous && mask[current] && scores[current]>.55 && scores[current]+.27>=max) return previous
  const center=indexAt(map,.5,.5)
  if(mask[center] && (scores[center]+.19>=max || (preferAxis && scores[center]>.68))) return {u:.5,v:.5}
  return onlyCorners ? null : best
}
