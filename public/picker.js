// Track the pointer independently from the most recent valid sample. The
// handle stays under the pointer across gaps without reading the foreground.
export function picker(sky,target,finder,{aim,select,paint,feedback,refresh}) {
  const peek=sky.querySelector('#peek')
  let drag,frame,settled
  const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x))

  function move() {
    frame=null
    if(!drag) return
    const {box,x,y}=drag
    const pos={u:x/box.width,v:y/box.height}
    drag.valid=select(pos.u,pos.v)
    sky.classList.toggle('outside',!drag.valid)
    if(!drag.valid && drag.moved && !target.hidden) {
      paint({u:clamp(pos.u,0,1),v:clamp(pos.v,0,1)},box)
    }
    peek.hidden=!drag.touch || !drag.valid
    if (!peek.hidden) {
      // Hysteresis keeps the label from flipping sides near the top edge.
      if (y<61) drag.below=true
      if (y>95) drag.below=false
      const dx=clamp(x,42,box.width-42)
      const dy=clamp(y+(drag.below ? 58 : -58),16,box.height-16)
      peek.style.transform='translate('+dx+'px,'+dy+'px) translate(-50%,-50%)'
      peek.textContent=document.getElementById('color').textContent
    }
  }
  function read(e) {
    drag.x=e.clientX-drag.box.left+drag.offsetX
    drag.y=e.clientY-drag.box.top+drag.offsetY
  }
  function finish(e,cancel=false) {
    if (!drag || e && e.pointerId!==drag.id) return
    if(frame!=null) cancelAnimationFrame(frame)
    frame=null
    if (!cancel) { read(e); move() }
    const {moved,id}=drag
    const missed=!drag.valid
    drag=null
    peek.hidden=true
    sky.classList.remove('outside','dragging')
    if(sky.hasPointerCapture(id)) sky.releasePointerCapture(id)
    finder.end(missed && !moved ? 900 : 120)
    if(!cancel) {
      if (missed && moved) {
        target.classList.add('settling')
        settled=setTimeout(()=>target.classList.remove('settling'),180)
      }
      refresh()
      if (missed) feedback('Outside a detected cloud. Kept the last cloud sample.')
    }
  }
  sky.onpointerdown=e=>{
    if(e.button!==0 || !e.isPrimary || drag || !finder.map) return
    clearTimeout(settled)
    target.classList.remove('settling')
    const box=sky.getBoundingClientRect()
    const current=target.hidden ? null : aim()
    const dx=current ? current.u*box.width-(e.clientX-box.left) : 0
    const dy=current ? current.v*box.height-(e.clientY-box.top) : 0
    const grab=e.target===target && Math.hypot(dx,dy)<(e.pointerType==='mouse' ? 14 : 22)
    drag={box,id:e.pointerId,startX:e.clientX,startY:e.clientY,
      offsetX:grab ? dx : 0, offsetY:grab ? dy : 0,touch:e.pointerType!=='mouse'}
    sky.setPointerCapture(e.pointerId)
    sky.classList.add('dragging')
    finder.reveal(true)
    read(e)
    move()
  }
  sky.onpointermove=e=>{
    if(!e.isPrimary) return
    if(!drag) {
      const b=sky.getBoundingClientRect()
      const valid=finder.has({u:(e.clientX-b.left)/b.width,v:(e.clientY-b.top)/b.height})
      sky.style.cursor=valid?'crosshair':'default'
      return
    }
    if(e.pointerId!==drag.id) return
    read(e)
    if(Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)>3) drag.moved=true
    if(frame==null) frame=requestAnimationFrame(move)
  }
  sky.onpointerup=e=>finish(e)
  sky.onpointercancel=sky.onlostpointercapture=e=>{ if(drag?.id===e.pointerId) { finish(e,true); refresh() } }
  return {get box(){return drag?.box},cancel:()=>finish(null,true)}
}
