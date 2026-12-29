// Vertical section through the observer and the Sun. Heights and angles
// are exaggerated. The angle is local to the drawing, never a measurement.
const cx=326, cy=345, radius=240, height=35, reach=297
const low=12, high=34
const rad=Math.PI/180
const point=p=>p.x+' '+p.y
const move=(start,v,d)=>({x:start.x+d*v.x,y:start.y+d*v.y})
const cloud={x:cx,y:cy-radius-height}

export function section(angle) {
  const along={x:Math.cos(angle*rad),y:-Math.sin(angle*rad)}
  const normal={x:along.y,y:-along.x}
  const sun=move(cloud,along,-reach)
  const tangent=move({x:cx,y:cy},normal,radius)
  // The line through the cloud meets the ground when its perpendicular
  // distance from Earth's center falls below the radius.
  const distance=(radius+height)*along.x
  const lit=distance>=radius
  const near=(radius+height)*normal.x-Math.sqrt(Math.max(0,radius*radius-distance*distance))
  const end=lit ? cloud : move(cloud,along,near)
  return {sun,tangent,along,normal,lit,end,limit:{x:cx,y:cy-radius/along.x}}
}

export function sunsetDiagram(svg) {
  const node=id=>svg.querySelector('#'+id)
  const path=(id,d)=>node(id).setAttribute('d',d)
  const arc=(r,sweep)=>'A'+r+' '+r+' 0 0 '+sweep+' '
  const ground=(r,t)=>({x:cx+r*Math.sin(t*rad),y:cy-r*Math.cos(t*rad)})
  const edge='M'+point(ground(radius,-60))+arc(radius,1)+point(ground(radius,32))
  path('surface',edge)
  path('ground',edge+'L'+point(ground(radius-14,32))+arc(radius-14,0)+point(ground(radius-14,-60))+'Z')
  path('orbit','M'+point(section(low).sun)+arc(reach,0)+point(section(high).sun))

  let value,drag
  function draw(fraction) {
    value=Math.min(1,Math.max(0,fraction))
    const angle=low+(high-low)*(1-value)
    const {sun,tangent,along,normal,lit,end,limit}=section(angle)
    const loc='translate('+point(sun)+')'
    node('solarDisc').setAttribute('transform',loc)
    path('ray','M'+point(sun)+'L'+point(end))
    const arrow=move(sun,along,Math.min(89,.6*Math.hypot(sun.x-end.x,sun.y-end.y)))
    const base=move(arrow,along,-8)
    path('direction','M'+point(arrow)+'L'+point(move(base,normal,2.6))+'L'+point(move(base,normal,-2.6))+'Z')
    path('shadowEdge','M'+point(tangent)+'L'+point(limit))
    path('normal','M'+point(tangent)+'L'+point(move(tangent,normal,-15)))
    const corner=move(tangent,along,9)
    path('perpendicular','M'+point(corner)+'L'+point(move(corner,normal,-9))+'L'+point(move(tangent,normal,-9)))
    node('litLabel').textContent=lit ? 'sunlit cloud' : 'cloud in shadow'
    node('cloudPoint').setAttribute('fill',lit?'currentColor':'white')
    svg.setAttribute('aria-valuenow',Math.round(100*value))
    svg.setAttribute('aria-valuetext','Sun at '+Math.round(100*value)+'% of its track, '+node('litLabel').textContent)
  }
  // Use the actual SVG transform, including any nested dialog scaling.
  const localY=e=>new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse()).y
  function moveSun(e) {
    if(e.pointerId!==drag?.id) return
    const y=Math.min(1,Math.max(0,(localY(e)+drag.offset-cloud.y)/reach))
    draw((high-Math.asin(y)/rad)/(high-low))
  }
  svg.onpointerdown=e=>{
    if(!e.isPrimary || e.button!==0) return
    const y=localY(e)
    const offset=section(low+(high-low)*(1-value)).sun.y-y
    drag={id:e.pointerId,offset:e.target.closest('#solarDisc') ? offset : 0}
    svg.setPointerCapture(e.pointerId)
    moveSun(e)
  }
  svg.onpointermove=moveSun
  svg.onlostpointercapture=svg.onpointercancel=svg.onpointerup=()=>{drag=null}
  svg.onkeydown=e=>{
    const step=e.shiftKey ? .01 : .05
    const next={ArrowUp:value+step,ArrowRight:value+step,ArrowDown:value-step,ArrowLeft:value-step,
      PageUp:value+.25,PageDown:value-.25,Home:0,End:1}[e.key]
    if (!Number.isFinite(next)) return
    e.preventDefault()
    draw(next)
  }
  draw(.5)
}
