import {inside} from './mask.js'
import {readPatch} from './sample.js'
import {photoView} from './view.js'
import {illumination,knownRay,readLayers,sunlit} from './optics.js'
import {heightText,floorText} from './height.js'
import {node} from './photo.js'
import {icon} from './icons.js'

// Scan the whole detector mask, including parts outside the example crop.
// Keep the strongest cloud in each tile, then sample the actual 15px patch.
export function candidates(map) {
  const {w,h,scores}=map
  const best=new Map()
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x
    if(!map.mask[i])continue
    const u=(x+.5)/w,v=(y+.5)/h
    if(!inside(map,u,v))continue
    const key=Math.floor(u*16)+16*Math.floor(v*15)
    const score=scores[i]*map.field[i]
    if(!best.has(key)||score>best.get(key).score)best.set(key,{u,v,score})
  }
  return [...best.values()]
}

function readHeight(info,archive,point,patch) {
  if(!info.dusk || !patch.usable)return null
  const view={...photoView(info,point.x,point.y),headingError:15}
  const ground=info.elevation??archive.find(node(info)).data?.ground
  const observer={...info,elevation:ground??0}
  const light=illumination(info.time,observer,view)
  if(light.state!=='dusk')return null
  const profiles=knownRay(view) && archive.cached(view)
  if(!profiles){
    if(!sunlit(patch))return null
    const limit=floorText(light.floor,observer.elevation/1000)
    return limit.lo==null?null:{...limit,text:limit.text+' if sunlit'}
  }
  const result=readLayers(info.time,observer,view,patch,profiles)
  return result.kind==='open'?null:heightText(result)
}

// Prefer separated height intervals and distinctive colors. Two colors
// from one forecast layer can legitimately have the same range.
const altitude=item=>item.height?.estimate??(item.height?.hi!=null?
  (item.height.lo+item.height.hi)/2:null)
function separation(a,b){
  const [r,g,blue]=a.rgb.map((n,i)=>n-b.rgb[i])
  const color=Math.sqrt(.3*r*r+.55*g*g+.15*blue*blue)
  const apart=a.height?.hi!=null && b.height?.hi!=null?
    Math.max(0,a.height.lo-b.height.hi,b.height.lo-a.height.hi):0
  return color+Math.min(42,apart*22)
}
export function chooseColors(samples) {
  const picked=[]
  for(let i=0;i<5;i++) {
    let best,score=-1
    for(const item of samples){
      if(picked.some(p=>p.hex===item.hex))continue
      const grade=altitude(item)!=null ? 1 : item.height?.lo!=null ? .32 : 0
      const distance=picked.length?Math.min(...picked.map(p=>separation(item,p))):
        Math.max(...item.rgb)-Math.min(...item.rgb)
      const next=distance+grade*12+2*item.score
      if(next>score){score=next;best=item}
    }
    if(!best)break
    picked.push(best)
  }
  return picked.sort((a,b)=>(altitude(b)??-1)-(altitude(a)??-1)||a.v-b.v)
}

export function paletteControl($,{copy,closeNotes,mark}) {
  const toggle=$('paletteToggle'),panel=$('palette'),chips=$('chips')
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=15
  const ctx=canvas.getContext('2d',{willReadFrequently:true})
  ctx.imageSmoothingQuality='high'
  let version=0,active,items=[],job,open=false
  const sample=$('sample')
  function visible(on,focus=false){
    open=on
    toggle.setAttribute('aria-expanded',String(on))
    panel.hidden=!on
    if(!on){
      mark(null)
      sample.classList.add('quiet')
      if(focus)toggle.focus({preventScroll:true})
      return
    }
    closeNotes()
    const {info,archive}=active
    if(info.dusk){
      const views=items.filter(p=>p.usable).map(p=>photoView(info,p.point.x,p.point.y))
        .filter(view=>view && knownRay(view))
      archive.fillPalette(views).then(changed=>{
        if(changed && active?.archive===archive)refresh()
      })
    }
    if(focus)panel.firstElementChild?.focus({preventScroll:true})
    panel.scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
  }
  function reset(){
    version++
    active=null
    clearTimeout(job)
    items=[]
    visible(false)
    sample.classList.remove('quiet')
    panel.replaceChildren()
    chips.replaceChildren()
    toggle.disabled=true
    ctx.clearRect(0,0,15,15)
  }
  function paint(){
    if(open)return
    items=chooseColors(active.samples)
    toggle.disabled=!items.length
    chips.replaceChildren()
    panel.replaceChildren()
    for(const [i,item] of items.entries()){
      const chip=document.createElement('span')
      chip.style.setProperty('--i',i+1)
      chip.style.backgroundColor=item.hex
      chip.dataset.hex=item.hex
      chips.append(chip)
      const row=document.createElement('button')
      row.className='paint'
      row.style.backgroundColor=item.hex
      const [red,green,blue]=item.rgb.map(n=>n/255<=.04045 ? n/3294.6 : ((n/255+.055)/1.055)**2.4)
      chip.style.color=row.style.color=.2126*red+.7152*green+.0722*blue>.179?'#000':'#fff'
      const hex=document.createElement('span')
      hex.textContent=item.hex
      const height=document.createElement('span')
      height.textContent=item.height?.text||''
      row.append(hex,height)
      row.insertAdjacentHTML('beforeend',icon('check'))
      row.title='Copy '+item.hex
      row.setAttribute('aria-label','Copy '+item.hex+(height.textContent?', '+height.textContent:''))
      row.onclick=()=>copy(hex,row)
      row.onmouseenter=row.onfocus=()=>mark(item)
      row.onmouseleave=row.onblur=()=>mark(null)
      panel.append(row)
    }
  }
  function scan(info,map,image,archive){
    if(active?.info===info)return
    reset()
    const ticket=version
    const samples=[]
    active={info,archive,samples,scanning:true}
    const points=candidates(map)
    const {source,w,h}=image
    function batch(){
      if(ticket!==version)return
      const start=performance.now()
      while(points.length) {
        const p=points.pop()
        const point={x:p.u*w,y:p.v*h}
        const patch=readPatch(ctx,source,point,w,h)
        if(!patch.sharp && patch.opaque) {
          samples.push({...p,...patch,point,height:readHeight(info,archive,point,patch)})
        }
        if(performance.now()-start>6)break
      }
      if(points.length)job=setTimeout(batch,0)
      else {
        active.scanning=false
        paint()
        if(active.dirty)refresh()
      }
    }
    job=setTimeout(batch,0)
  }
  function refresh(){
    if(!active)return
    if(active.scanning){active.dirty=true;return}
    if(!items.length)return
    const {info,archive,samples}=active
    for(const patch of open?items:samples)patch.height=readHeight(info,archive,patch.point,patch)
    if(!open)paint()
    else for(const [i,item] of items.entries()){
      const row=panel.children[i],text=item.height?.text||''
      row.children[1].textContent=text
      row.setAttribute('aria-label','Copy '+item.hex+(text?', '+text:''))
    }
  }
  toggle.onclick=e=>visible(!open,e.detail===0)
  sample.onpointerleave=()=>sample.classList.remove('quiet')
  sample.onpointerenter=()=>sample.classList.remove('quiet')
  panel.onkeydown=e=>{
    const i=Array.from(panel.children).indexOf(document.activeElement)
    const next={ArrowDown:i+1,ArrowUp:i-1,Home:0,End:items.length-1}[e.key]
    if(next==null)return
    e.preventDefault()
    panel.children[(next+items.length)%items.length].focus()
  }
  const outside=e=>{
    if(open && !e.target.closest('#palette,#sample'))visible(false)
  }
  document.addEventListener('pointerdown',outside)
  document.addEventListener('focusin',outside)
  function escape(){
    if(open){visible(false,true);return true}
    if(!items.length || sample.classList.contains('quiet') || !sample.matches(':hover'))return false
    sample.classList.add('quiet')
    return true
  }
  return {scan,refresh,reset,close:visible,escape}
}
