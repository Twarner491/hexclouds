import zoneAt from './zones.js'
import {resolvePhoto} from './photo.js'

const there = m=>Number.isFinite(m?.lat) && Number.isFinite(m?.lon) && Math.abs(m.lat)<=90 && Math.abs(m.lon)<=180
const decimal=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/
export function coordinates(value) {
  const parts=value.trim().replaceAll('°','').replaceAll('−','-').split(/\s*[,;]\s*|\s+/)
  if(parts.length!==2 || !parts.every(v=>decimal.test(v))) return null
  const [lat,lon]=parts.map(Number)
  return Math.abs(lat)<=90 && Math.abs(lon)<=180 ? {lat,lon} : null
}

function zone(point) {
  if(there(point)) try {return zoneAt(point.lat,point.lon)} catch {}
}
function wallClock(info) {
  if(!Number.isFinite(info.time) || (!info.zone && info.localTime)) return info.localTime || ''
  const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:info.zone || 'UTC',year:'numeric',
    month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
  const d=Object.fromEntries(formatter.formatToParts(info.time).map(p=>[p.type,p.value]))
  return d.year+'-'+d.month+'-'+d.day+'T'+d.hour+':'+d.minute+':'+d.second
}
const numberText=n=>Number.isFinite(n)?String(+n.toFixed(6)):''
export function fields(info,point=null) {
  // A timestamp with no wall clock or location starts in UTC. Show the
  // corresponding local day and time as soon as we know the location.
  const clock=wallClock(!there(info) && !info.localTime && there(point)
    ? {...info,zone:zone(point)} : info)
  return {
    place: info.city || (there(info) ? numberText(info.lat)+', '+numberText(info.lon) : ''),
    day:clock.slice(0,10),clock:clock.slice(11,19),
    bearing:numberText(info.bearing),pitch:numberText(info.pitch),
    elevation:numberText(info.elevation),lens:numberText(info.focal35)
  }
}

function invalid(field,message) {
  throw Object.assign(new Error(message),{field})
}

// Keep the original EXIF clock, subsecond precision and magnetic heading
// unless the user actually changed that field. Never write to the file.
export function editPhoto(raw,current,draft,location) {
  const was=fields(current,location)
  const tags={...raw}
  if(!there(location)) invalid('place','Select a city or enter latitude, longitude.')
  const moved=location.lat!==raw.lat || location.lon!==raw.lon
  if(moved) {
    delete tags.accuracy
    delete tags.city
    Object.assign(tags,location)
    if(draft.elevation===was.elevation && !draft.elevationEdited) tags.elevation=null
  }
  if(!draft.day) invalid('day','Enter the date the photo was taken.')
  if(!draft.clock) invalid('clock','Enter the local time of the photo.')
  const value=draft.clock.length===5 ? draft.clock+':00' : draft.clock
  const localTime=draft.day+'T'+value
  if(draft.day!==was.day || value!==was.clock || (raw.time==null && (moved || !current.time)) ||
    (moved && there(raw) && zone(raw)!==zone(location))) {
    tags.localTime=localTime
    tags.time=null
    delete tags.clock
  }
  const limits={
    bearing:[0,360,'Enter a heading from 0° to 360°.'],
    pitch:[-90,90,'Enter a tilt from −90° to 90°.'],
    lens:[12,2000,'Enter a 35mm equivalent from 12 to 2000mm.'],
    elevation:[-500,9000,'Enter the camera elevation in meters above sea level.']
  }
  for(const [key,[min,max,error]] of Object.entries(limits)) {
    if(draft[key]===was[key]) continue
    const str=draft[key].trim().replace('−','-')
    if(str && (!decimal.test(str) || Number(str)<min || Number(str)>max)) invalid(key,error)
    const n=str ? Number(str) : null
    if(key==='bearing') {
      tags.bearing=n===360?0:n
      delete tags.magnetic
    } else if(key==='lens') {
      tags.focal35=n
      tags.focalAspect=Math.max(current.width,current.height)/Math.min(current.width,current.height)
      delete tags.focalDerived
    } else {
      tags[key]=n
      if(key==='pitch') tags.manualPitch=n!=null
    }
  }
  const info=resolvePhoto(tags)
  if(!Number.isFinite(info.time)) invalid('clock','This local time is missing or repeated. Check the clock change.')
  if(info.time>Date.now()+60000) invalid('day','Choose a date and time in the past.')
  return tags
}

const searchKey=value=>value.normalize('NFD').replace(/\p{M}/gu,'').replace(/[,\s]+/g,' ').trim().toLowerCase()
let places
function loadPlaces(){
  if(!places) places=fetch('./places.txt').then(async r=>{
    if(!r.ok) throw Error()
    return (await r.text()).trim().split('\n').slice(1).map(row=>{
      const [city,lat,lon]=row.split('\t')
      return {key:searchKey(city),city,lat:Number(lat),lon:Number(lon)}
    })
  }).catch(()=>{places=null;return []})
  return places
}

export function photoSettings($,{apply,original,active,beforeOpen}) {
  const form=$('details'),button=$('settings'),input=$('place'),list=$('cities')
  const access=()=>!form.hidden
  let point,matches=[],index=-1,revision=0,timeEdited=false,elevationEdited=false
  function setPoint(p) {
    input.value=p?.city || (there(p)?numberText(p.lat)+', '+numberText(p.lon):'')
    updatePoint(p)
  }
  function updatePoint(p) {
    point=p
    const info=active(),values=fields(info,p)
    if(!timeEdited && !there(info) && !info.localTime && info.time!=null){
      $('day').value=values.day
      $('clock').value=values.clock
    }
    if(!elevationEdited){
      const moved=there(p) && (p.lat!==info.lat || p.lon!==info.lon)
      $('elevation').value=moved?'':values.elevation
    }
    showZone()
  }
  function showZone() {
    const day=$('day').value
    let clock='Local time'
    if(!point && !timeEdited && !there(active()) && active()?.time!=null && !active().localTime)clock='Time (UTC)'
    if(point && day){
      try{
        const tz=zone(point)
        if(tz) {
          const value=$('clock').value || '12:00'
          const localTime=day+'T'+(value.length===5?value+':00':value)
          const when=resolvePhoto({...point,localTime}).time ?? Date.parse(day+'T12:00Z')
          const parts=new Intl.DateTimeFormat('en-US',{timeZone:tz,timeZoneName:'short'}).formatToParts(when)
          clock='Time ('+parts.find(p=>p.type==='timeZoneName').value+')'
        }
      }catch{}
    }
    $('timeLabel').textContent=clock
  }
  function clearError() {
    $('detailError').textContent=''
    const previous=form.querySelector('[aria-invalid]')
    previous?.removeAttribute('aria-invalid')
    previous?.removeAttribute('aria-describedby')
  }
  function error(field,msg) {
    clearError()
    const el=$(field)
    if(el.closest('details')) $('optics').open=true
    el.setAttribute('aria-invalid','true')
    el.setAttribute('aria-describedby','detailError')
    $('detailError').textContent=msg
    el.focus()
  }
  function dismissList(){
    revision++
    index=-1
    list.hidden=true
    list.replaceChildren()
    input.setAttribute('aria-expanded','false')
    input.removeAttribute('aria-activedescendant')
    matches=[]
  }
  function choose(i) {
    const {city,lat,lon}=matches[i]
    setPoint({city,lat,lon})
    dismissList()
    input.focus()
    input.setSelectionRange(0,0)
  }
  function close(focus=false){
    if(!access()) return
    dismissList()
    button.setAttribute('aria-expanded','false')
    form.hidden=true
    form.reset()
    point=null
    if(focus)button.focus({preventScroll:true})
  }
  function open(){
    if(!active()) return
    beforeOpen()
    const info=active()
    timeEdited=elevationEdited=false
    $('optics').open=false
    clearError()
    for(const [id,value] of Object.entries(fields(info))) $(id).value=value
    setPoint(there(info)?{lat:info.lat,lon:info.lon,city:info.city}:null)
    form.hidden=false
    button.setAttribute('aria-expanded','true')
    form.scrollTop=0
    if(!point && matchMedia('(pointer:fine)').matches)input.focus({preventScroll:true})
    else form.focus({preventScroll:true})
  }
  button.onclick=()=>access()?close(true):open()
  $('cancelDetails').onclick=()=>close(true)
  $('resetDetails').onclick=()=>{close(true);apply(original())}
  form.oninput=clearError
  $('day').oninput=$('clock').oninput=()=>{timeEdited=true;showZone()}
  $('elevation').oninput=()=>{elevationEdited=true}
  input.onfocus=()=>input.select()
  input.oninput=async()=>{
    dismissList()
    const value=input.value.trim()
    updatePoint(coordinates(value))
    if(point || value.length<2 || !/\p{L}/u.test(value))return
    const token=revision
    const all=await loadPlaces()
    if(revision!==token || !access())return
    const key=searchKey(value)
    matches=all.filter(p=>p.key.startsWith(key)).slice(0,5)
    if(!matches.length){
      error('place',all.length?'No matching city. Try latitude, longitude.':'Enter latitude, longitude.')
      return
    }
    for(const [i,place] of matches.entries()) {
      const row=document.createElement('div')
      row.id='city-'+i
      row.setAttribute('role','option')
      row.textContent=place.city
      row.onmousedown=e=>e.preventDefault()
      row.onclick=()=>choose(i)
      list.append(row)
    }
    list.hidden=false
    input.setAttribute('aria-expanded','true')
  }
  input.onkeydown=e=>{
    if(list.hidden)return
    if(e.key==='Escape'){e.stopPropagation();e.preventDefault();dismissList();return}
    if(e.key==='Enter' && index!==-1){e.preventDefault();choose(index);return}
    if(e.key==='Tab'){dismissList();return}
    if(!['ArrowDown','ArrowUp'].includes(e.key))return
    e.preventDefault()
    index=(index+(e.key==='ArrowDown'?1:index<0?0:-1)+matches.length)%matches.length
    Array.from(list.children).forEach((el,i)=>el.setAttribute('aria-selected',String(i===index)))
    input.setAttribute('aria-activedescendant',list.children[index].id)
    list.children[index].scrollIntoView({block:'nearest'})
  }
  $('here').onclick=()=>{
    dismissList()
    clearError()
    const token=revision
    const fail=()=>{if(token===revision)error('place','Location unavailable. Enter a city or coordinates.')}
    if(!navigator.geolocation)return fail()
    navigator.geolocation.getCurrentPosition(({coords})=>{
      if(token!==revision)return
      setPoint({lat:coords.latitude,lon:coords.longitude,accuracy:coords.accuracy})
    },fail,{timeout:12000,enableHighAccuracy:true})
  }
  form.onsubmit=e=>{
    e.preventDefault()
    if(!point && matches.length){choose(index<0?0:index);return}
    try {
      const draft={...Object.fromEntries(new FormData(form)),elevationEdited}
      const tags=editPhoto(active().raw,active(),draft,point)
      close(true)
      apply(tags)
    }catch(err){
      if(!err.field)throw err
      error(err.field,err.message)
    }
  }
  function outside(e){
    if(!access())return
    if(!form.contains(e.target) && !button.contains(e.target))close()
    else if(!list.hidden && e.target!==input && !list.contains(e.target))dismissList()
  }
  document.addEventListener('pointerdown',outside)
  document.addEventListener('focusin',outside)
  return {close,open,access}
}
