import { width, frames } from './vapor.js'

// Each character comes from the hex code of its own ink. The illustrated
// cloud and its motion never enter the camera or photo model.
const volume=frames.map(rows=>rows.map(str=>atob(str)))
const inks=['181D3A','303461','5D497B','A94F70','D8464F','EC6134','F3822E','F8B052']
const palette=Array.from({length:32},(_,i)=>{
  const t=i*(inks.length-1)/31
  const lo=inks[Math.floor(t)],hi=inks[Math.ceil(t)]
  const component=j=>parseInt(lo.slice(j,j+2),16)*(1-t%1)+parseInt(hi.slice(j,j+2),16)*(t%1)
  return '#'+[0,2,4].map(j=>Math.round(component(j)).toString(16).padStart(2,'0')).join('').toUpperCase()
})

function inkAt(rows,u,v) {
  const row=rows[Math.floor(v*rows.length)]
  if (!row) return 0
  const j=Math.floor(u*width)-row.charCodeAt(0)+1
  return j>0 ? row.charCodeAt(j) || 0 : 0
}

// A shared print grid keeps the static link artwork and moving cloud in sync.
export function cloudLetters(index,w,h,cols) {
  const dx=w/cols, dy=dx*1.36
  const letters=[]
  for(let y=dy/2,line=0;y<h;y+=dy,line++) {
    for(let k=0;k<cols;k++) {
      const x=(k+.5)*dx
      const voxel=inkAt(volume[index],x/w,y/h)
      if (!voxel) continue
      const ink=palette[voxel&31],alpha=(voxel>>5)/7
      const glyph=ink[(k+line*3)%7]
      letters.push({x,y,ink,alpha,glyph})
    }
  }
  return letters
}

const stepMs=5200
const holdMs=260
const dragPx=7
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v))

export function cloudPrint(canvas) {
  const button=canvas.parentElement
  const ctx=canvas.getContext('2d')
  const reduced=matchMedia('(prefers-reduced-motion:reduce)')
  let w,h,ratio,a,b,focus,touch,holding,linger,timer,frame
  let opening=0,elapsed=0,last=0,suppress=false,visible=false

  // Keep the two adjacent prints on transparent sheets. During inspection
  // the same type goes through the same blend, even at the edge of the gap.
  function typeset(index) {
    const paper=document.createElement('canvas')
    paper.width=canvas.width
    paper.height=canvas.height
    const p=paper.getContext('2d')
    p.scale(ratio,ratio)
    const cols=Math.round(w/(w>420 ? 4.65 : 3.5))
    p.textBaseline='middle'
    p.textAlign='center'
    p.font='600 '+w/cols/.6+'px Jet, monospace'
    const letters=cloudLetters(index,w,h,cols)
    return {index,paper,p,letters,ready:false}
  }

  function draw(layer,weight) {
    if (!weight) return
    const {paper,p,letters}=layer
    if (!layer.ready || opening) {
      p.clearRect(0,0,paper.width/ratio,paper.height/ratio)
      for (const {x,y,ink,alpha,glyph} of letters) {
        let u=x,v=y,density=alpha
        if (opening) {
          const dx=x-focus.x,dy=y-focus.y
          const r=Math.sqrt((dx/51)**2+(dy/18)**2)
          if (r<2.4) {
            // Displacement and its slope both vanish at the outer ellipse.
            // Ease the innermost letters away to avoid piling up on its rim.
            const move=opening*(1-r/2.4)**2/Math.max(.001,r)
            u+=dx*move
            v+=dy*move
            density*=1-opening*Math.max(0,1-r)**2
          }
        }
        p.globalAlpha=density
        p.fillStyle=ink
        p.fillText(glyph,u,v)
      }
      layer.ready=!opening
    }
    ctx.globalAlpha=weight
    ctx.drawImage(paper,0,0)
  }

  function render() {
    const t=elapsed/stepMs
    const index=Math.floor(t)%volume.length
    if (a?.index!==index) {
      a=b?.index===index ? b : typeset(index)
      b=reduced.matches ? a : typeset((index+1)%volume.length)
    }
    // Interpolate premultiplied colors and opacity together. The field
    // supplies the background at every pixel, including during a crossfade.
    const fraction=t%1
    ctx.clearRect(0,0,canvas.width,canvas.height)
    ctx.save()
    ctx.globalCompositeOperation='lighter'
    draw(a,1-fraction)
    draw(b,fraction)
    ctx.restore()
    if (!opening || !focus) return
    const {x,y,ink}=focus
    ctx.save()
    ctx.scale(ratio,ratio)
    ctx.textBaseline='middle'
    ctx.textAlign='center'
    ctx.globalAlpha=clamp((opening-.65)/.35,0,1)
    ctx.fillStyle=ink
    ctx.fillRect(x-33,y-5,10,10)
    ctx.fillStyle='#1c1b17'
    ctx.font='12px Jet, monospace'
    ctx.fillText(ink,x+9,y)
    ctx.restore()
  }

  function refresh() {
    clearTimeout(timer)
    cancelAnimationFrame(frame)
    frame=null
    if (!visible || document.hidden || !w || !h) return
    const now=performance.now()
    const dt=last ? Math.min(250,now-last) : 16
    if (!reduced.matches && !focus) elapsed+=dt
    last=now
    const goal=focus?.active ? 1 : 0
    // A resting pointer can leave seconds between paints. Don't spend
    // that idle time on the first frame of the return motion.
    opening=reduced.matches ? goal : goal+(opening-goal)*Math.exp(-Math.min(dt,32)/50)
    if (Math.abs(opening-goal)<.015) opening=goal
    if (!opening && !goal) focus=null
    render()
    if (goal!==opening) frame=requestAnimationFrame(refresh)
    else if (!focus && !reduced.matches) timer=setTimeout(refresh,100)
  }
  function schedule() {
    clearTimeout(timer)
    if (frame==null) frame=requestAnimationFrame(refresh)
  }

  function resize() {
    const box=canvas.getBoundingClientRect()
    w=box.width
    h=box.height
    ratio=clamp(devicePixelRatio,2,3)
    canvas.width=Math.round(w*ratio)
    canvas.height=Math.round(h*ratio)
    a=b=focus=null
    opening=last=0
    refresh()
  }

  function getInk(p) {
    if (!a || !w || !h) return
    const box=canvas.getBoundingClientRect()
    const x=p.clientX-box.left, y=p.clientY-box.top
    const first=inkAt(volume[a.index],x/w,y/h)
    const next=inkAt(volume[b.index],x/w,y/h)
    const f=elapsed/stepMs%1
    const voxel=(first>>5)*(1-f)>=(next>>5)*f ? first : next
    if (!voxel) return
    // Stay on one side of a finger throughout a stroke. Crossing a fixed
    // threshold in the middle of a swipe would jump the code by 108px.
    const labelY=y+(touch?.offset ?? -18)
    return {x:clamp(x,37,w-37),y:clamp(labelY,12,h-12),ink:palette[voxel&31],active:true}
  }
  function inspect(p) {
    clearTimeout(linger)
    const point=getInk(p)
    if (point) focus=point
    else if (focus) focus.active=false
    if (focus) schedule()
  }
  function finish(keepInk=false) {
    clearTimeout(holding)
    clearTimeout(linger)
    touch=null
    // Keep a short swipe legible after the finger lifts.
    if (keepInk && focus?.active) {
      linger=setTimeout(finish,550)
      return
    }
    if (focus) {
      focus.active=false
      schedule()
    }
  }
  function explore() {
    if (!touch) return
    clearTimeout(holding)
    touch.exploring=suppress=true
    inspect(touch.event)
  }
  button.addEventListener('pointerdown',e=>{
    if (!e.isPrimary) return
    suppress=false
    if (e.pointerType!=='mouse' && focus) finish()
    // Let a finger start in negative space and slide onto the type.
    if (e.pointerType==='mouse' || e.target!==canvas) return
    button.setPointerCapture(e.pointerId)
    const y=e.clientY-canvas.getBoundingClientRect().top
    touch={id:e.pointerId,x:e.clientX,y:e.clientY,event:e,offset:y<48 ? 54 : -54}
    holding=setTimeout(explore,holdMs)
  })
  button.addEventListener('pointermove',e=>{
    if (e.pointerType==='mouse' && !touch) inspect(e)
    else if (touch?.id===e.pointerId) {
      touch.event=e
      if (touch.exploring || Math.hypot(e.clientX-touch.x,e.clientY-touch.y)>dragPx) explore()
    }
  })
  button.addEventListener('pointerleave',e=>{ if(e.pointerType==='mouse') finish() })
  for(const kind of ['pointerup','pointercancel','lostpointercapture']) {
    button.addEventListener(kind,e=>{
      if(touch?.id===e.pointerId) finish(kind==='pointerup' && touch.exploring)
    })
  }
  button.addEventListener('contextmenu',e=>{ if(touch) e.preventDefault() })
  button.addEventListener('click',e=>{
    // A short tap or keyboard activation always retains the native picker.
    if (suppress && (e.detail || e.pointerType)) {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    suppress=false
  },true)

  reduced.addEventListener('change',()=>{ elapsed=0; resize() })
  document.addEventListener('visibilitychange',()=>{ last=0; finish(); refresh() })
  new ResizeObserver(resize).observe(canvas)
  new IntersectionObserver(([entry])=>{
    visible=entry.isIntersecting
    last=0
    finish()
    refresh()
  }).observe(canvas)
  document.fonts.load('10px Jet').then(resize,resize)
}
