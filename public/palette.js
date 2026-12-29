import {inside} from './mask.js'
import {readPatch} from './sample.js'
import {photoView} from './view.js'
import {illumination,knownRay,readLayers,sunlit} from './optics.js'
import {heightText,floorText} from './height.js'
import {node} from './photo.js'

// Scan the whole detector mask. The viewer filters out offscreen points.
// Keep the strongest cloud in each tile, then sample the actual 15px patch.
export function candidates(map,detail=1) {
  const {w,h,scores}=map
  const best=new Map()
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x
    if(!map.mask[i])continue
    const u=(x+.5)/w,v=(y+.5)/h
    if(!inside(map,u,v))continue
    const key=Math.floor(u*16*detail)+16*detail*Math.floor(v*15*detail)
    const score=scores[i]*map.field[i]
    if(!best.has(key)||score>best.get(key).score)best.set(key,{u,v,score})
  }
  return [...best.values()]
}

function readHeight(info,archive,point,patch) {
  if(!info.dusk || !patch.usable || info.accuracy>35_000)return null
  const view={...photoView(info,point.x,point.y),headingError:15}
  const ground=info.elevation??archive.find(node(info)).data?.ground
  const observer={...info,elevation:ground??0}
  const light=illumination(info.time,observer,view)
  if(light.state!=='dusk')return null
  const profiles=knownRay(view) && archive.cached(view)
  if(!profiles){
    if(!sunlit(patch))return null
    const limit=floorText(light.floor,observer.elevation/1000)
    return limit.lo==null?null:limit
  }
  const result=readLayers(info.time,observer,view,patch,profiles)
  return result.kind==='open'?null:heightText(result)
}

// Prefer separated height intervals and distinctive colors. When bands
// overlap, favor a new reading without choosing nearly identical colors.
const altitude=item=>item.height?.estimate??(item.height?.hi!=null?
  (item.height.lo+item.height.hi)/2:null)
function separation(a,b){
  const [r,g,blue]=a.rgb.map((n,i)=>n-b.rgb[i])
  const color=Math.sqrt(.3*r*r+.55*g*g+.15*blue*blue)
  const apart=a.height?.hi!=null && b.height?.hi!=null?
    Math.max(0,a.height.lo-b.height.hi,b.height.lo-a.height.hi):0
  return color+Math.min(42,apart*22)
}
export function chooseColors(samples,selected) {
  const picked=selected?[selected]:[]
  while(picked.length<5) {
    let best,score=-1
    for(const item of samples){
      if(picked.some(p=>p.hex===item.hex))continue
      const grade=altitude(item)!=null ? 1 : item.height?.lo!=null ? .32 : 0
      const distance=picked.length?Math.min(...picked.map(p=>separation(item,p))):
        Math.max(...item.rgb)-Math.min(...item.rgb)
      const fresh=item.height?.estimate!=null && !picked.some(p=>p.height?.text===item.height.text)
      const next=distance+grade*12+2*item.score+(fresh?Math.min(32,distance*2):0)
      if(next>score){score=next;best=item}
    }
    if(!best)break
    picked.push(best)
  }
  // The color under the reticle always owns the first row.
  if(selected)picked.shift()
  picked.sort((a,b)=>(altitude(b)??-1)-(altitude(a)??-1)||a.v-b.v)
  return selected?[selected,...picked]:picked
}

// Most of the reveal is vertical. Only the last few pixels come from
// turning around the end of the hex. Keep hover zones fixed as tiles lift.
const turn=2.5,slide=.48
export function fanIndex(dx,down,radius,tile,count){
  if(!count || down<=tile/2 || Math.abs(dx)>tile*.85)return -1
  const center=i=>i*slide*tile+radius*Math.sin(i*turn*Math.PI/180)
  if(down>center(count)+tile*.8)return -1
  for(let i=1;i<count;i++){
    if(down<(center(i)+center(i+1))/2)return i-1
  }
  return count-1
}

export function paletteControl($,{copy,closeNotes,redraw,select}) {
  const toggle=$('paletteToggle'),panel=$('palette')
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=15
  const ctx=canvas.getContext('2d',{willReadFrequently:true})
  ctx.imageSmoothingQuality='high'
  let version=0,active,items=[],job,open=false,preview=null,first=null,chosen=-1
  const sample=$('sample')
  const hover=matchMedia('(hover:hover)')
  panel.style.setProperty('--turn',turn+'deg')
  panel.style.setProperty('--slide',slide)
  const button=i=>i===-1?$('copyHex'):panel.children[i]
  const itemAt=i=>i===-1?first:items[i]
  function previewColor(index=null){
    if(index===preview)return
    panel.children[preview]?.classList.remove('preview')
    preview=index
    panel.children[preview]?.classList.add('preview')
    redraw()
  }
  function choose(i) {
    const row=button(i)
    const hex=i===-1?$('color'):row.children[1]
    if(open){
      // Freeze the five rows while browsing. Choosing a sample moves the
      // real picker, so leaving the row or closing the list keeps the result.
      const item=itemAt(i)
      panel.children[preview]?.classList.remove('preview')
      preview=null
      if(!select(item.point)){redraw();return}
      button(chosen).removeAttribute('aria-current')
      chosen=i
      row.setAttribute('aria-current','true')
    }
    copy(hex,row)
  }
  const firstButton=$('copyHex')
  firstButton.onclick=()=>choose(-1)
  firstButton.onpointermove=firstButton.onfocus=()=>{if(open)previewColor(-1)}
  firstButton.onpointerleave=firstButton.onblur=()=>previewColor()
  sample.onpointermove=e=>{
    if(open || !items.length || !hover.matches || e.pointerType==='touch' || sample.classList.contains('quiet'))return
    const base=$('swatch').getBoundingClientRect()
    if(e.clientY<=base.bottom)return previewColor()
    const x=base.x+base.width/2
    const index=fanIndex(e.clientX-x,e.clientY-base.y-base.height/2,
      panel.getBoundingClientRect().right-x,base.width,items.length)
    previewColor(index<0?null:index)
  }
  function visible(on,focus=false){
    const restore=open || preview!==null
    panel.children[preview]?.classList.remove('preview')
    preview=null
    if(open)button(chosen)?.removeAttribute('aria-current')
    open=on
    chosen=-1
    first=on?active.selected:null
    toggle.setAttribute('aria-expanded',String(on))
    panel.inert=!on
    panel.setAttribute('aria-hidden',String(!on))
    if(!on){
      delete firstButton.dataset.height
      sample.classList.add('quiet')
      if(restore && active)redraw()
      if(focus)toggle.focus({preventScroll:true})
      return
    }
    firstButton.setAttribute('aria-current','true')
    label(firstButton,first)
    if(restore)redraw()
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
    $('pin').hidden=true
    sample.classList.remove('quiet')
    panel.replaceChildren()
    toggle.disabled=true
    ctx.clearRect(0,0,15,15)
  }
  function paint(){
    if(open)return
    const {selected,info,archive}=active
    selected.height=readHeight(info,archive,selected.point,selected)
    const colors=chooseColors(active.samples,active.selected)
    active.anchor=selected
    items=colors.slice(1)
    toggle.disabled=!items.length
    $('viewer').style.setProperty('--rows',items.length)
    panel.replaceChildren()
    for(const [i,item] of items.entries()){
      const row=document.createElement('button')
      row.className='paint'
      row.style.setProperty('--i',i+1)
      const chip=document.createElement('span')
      chip.className='tile'
      chip.style.backgroundColor=item.hex
      const hex=document.createElement('span')
      hex.textContent=item.hex
      row.append(chip,hex)
      label(row,item)
      row.onclick=()=>choose(i)
      row.onpointermove=row.onfocus=()=>previewColor(i)
      row.onpointerleave=row.onblur=()=>previewColor()
      panel.append(row)
    }
  }
  function label(row,item){
    const height=item.height?.text
    row.dataset.height=item.height?.estimate!=null?height:''
    row.setAttribute('aria-label','Select and copy '+item.hex+(height?', '+height:''))
  }
  function scan(info,map,image,archive,selected){
    if(active?.info===info && (!info.example || active.map===map)){
      const point=active.selected.point
      if(point.x!==selected.point.x || point.y!==selected.point.y)active.selected=selected
      return
    }
    reset()
    const ticket=version
    const samples=[]
    active={info,archive,samples,selected,map,scanning:true}
    const points=candidates(map)
    let refined=false
    const {source,w,h}=image
    function batch(){
      if(ticket!==version)return
      const start=performance.now()
      while(points.length) {
        const p=points.pop()
        const point={x:p.u*w,y:p.v*h}
        // The example can be cropped by the responsive frame. Don't offer
        // points the on-screen picker cannot reach. Uploads show the full frame.
        if(info.example){
          const {u,v}=image.crop.screen(point.x,point.y)
          if(u<0||v<0||u>=1||v>=1)continue
        }
        const patch=readPatch(ctx,source,point,w,h)
        if(!patch.sharp && patch.opaque) {
          samples.push({...p,...patch,point,height:readHeight(info,archive,point,patch)})
        }
        if(performance.now()-start>6)break
      }
      // A small cloud may fit in just one tile. Look for extra real
      // samples in its interior before settling for fewer than five.
      if(!points.length && !refined && new Set(samples.map(p=>p.hex)).size<5){
        refined=true
        const finer=candidates(map,4)
        const stride=Math.max(1,Math.ceil(finer.length/240))
        for(let i=0;i<finer.length;i+=stride)points.push(finer[i])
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
    if(open){
      first.height=readHeight(info,archive,first.point,first)
      label(firstButton,first)
    }
    for(const patch of open?items:samples)patch.height=readHeight(info,archive,patch.point,patch)
    if(!open && preview===null)paint()
    else for(const [i,item] of items.entries())label(panel.children[i],item)
    if(preview!==null)redraw()
  }
  // Don't rank the entire photo on every pixel of a drag.
  function prepare(){
    if(active && !open && !active.scanning && active.anchor!==active.selected)paint()
  }
  toggle.onclick=e=>{
    prepare()
    if(items.length)visible(!open,e.detail===0)
  }
  sample.addEventListener('focusin',prepare)
  sample.onpointerleave=()=>{
    sample.classList.remove('quiet')
    if(!open)previewColor()
  }
  sample.onpointerenter=()=>{sample.classList.remove('quiet');prepare()}
  sample.onkeydown=e=>{
    if(!open){
      if(e.key==='ArrowDown' && items.length){e.preventDefault();visible(true,true)}
      return
    }
    const buttons=[$('copyHex'),...panel.children]
    const i=buttons.indexOf(document.activeElement)
    const next={ArrowDown:i+1,ArrowUp:i-1,Home:0,End:buttons.length-1}[e.key]
    if(next==null)return
    e.preventDefault()
    buttons[(next+buttons.length)%buttons.length].focus()
  }
  const outside=e=>{
    if(open && !e.target.closest('#palette,#sample'))visible(false)
  }
  document.addEventListener('pointerdown',outside)
  document.addEventListener('focusin',outside)
  function escape(){
    if(open){visible(false,true);return true}
    if(!items.length || sample.classList.contains('quiet') || !sample.matches(':hover'))return false
    previewColor()
    sample.classList.add('quiet')
    return true
  }
  return {scan,refresh,reset,close:visible,escape,
    get first(){return first},
    get preview(){return preview===null || preview===chosen?null:itemAt(preview)}
  }
}
