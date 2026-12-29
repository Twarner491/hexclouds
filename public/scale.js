import { scaleTop } from './height.js'

// The ruler represents kilometres above sea level, independently of the
// image crop. A point with an open top is a floor. A closed bar is a range.
export function altitudeScale(scale,limits) {
  const ticks=scale.querySelector('.ticks')
  const interval=scale.querySelector('.interval')
  const center=scale.querySelector('.center')
  const high=interval.querySelector('.high')
  const low=interval.querySelector('.low')
  const metres=new Intl.NumberFormat('en-US')
  limits.onclick=()=>{
    limits.setAttribute('aria-pressed',String(limits.getAttribute('aria-pressed')!=='true'))
  }
  let maximum
  return function mark({lo,hi,estimate,range}={}) {
    // Leave room for a fade above a lower limit on an exact scale break.
    const top=scaleTop(hi ?? (lo == null ? null : lo+.1))
    if (maximum!==top) {
      maximum=top
      ticks.replaceChildren()
      for(let i=0;i<=60;i++) {
        const tick=document.createElement('span')
        if(i%10===0) tick.textContent=String(i*top/60)
        tick.style.bottom=i/60*100+'%'
        ticks.append(tick)
      }
    }
    center.hidden=estimate==null
    limits.hidden=center.hidden
    if (center.hidden) limits.setAttribute('aria-pressed','false')
    else if (limits.getAttribute('aria-label')!=='Show range on scale, '+range) {
      limits.setAttribute('aria-label','Show range on scale, '+range)
      low.textContent=metres.format(lo*1000)+'m'
      high.textContent=metres.format(hi*1000)+'m'
    }
    if (estimate!=null) center.style.bottom=estimate/top*100+'%'
    interval.hidden=lo==null
    if (lo==null) return
    interval.classList.toggle('floor',hi==null)
    interval.style.bottom=lo/top*100+'%'
    interval.style.height=((hi ?? top)-lo)/top*100+'%'
  }
}
