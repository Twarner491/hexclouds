import { sun, sunset } from './sky.js'
import { Attitudes, cameraFix, frameTime } from './capture.js'
import { illumination, knownRay, readLayers, sunlit } from './optics.js'
import { frame, readPatch } from './sample.js'
import { Atmosphere } from './air.js'
import { CloudFinder } from './finder.js'
import { readMetadata } from './metadata.js'
import { node, resolvePhoto, service } from './photo.js'
import { declination } from './declination.js'
import { cloudPrint } from './print.js'
import { humid } from './underside.js'
import { floorText, heightText } from './height.js'
import { altitudeScale } from './scale.js'
import { icon } from './icons.js'
import { photoView } from './view.js'
import { picker } from './picker.js'
import { decodePhoto, measureView } from './decode.js'
import { sunsetDiagram } from './sunset.js'
import { PhotoArchive } from './archive.js'
import { photoSettings } from './settings.js'
import { paletteControl } from './palette.js'

const $ = id => document.getElementById(id)
for (const control of document.querySelectorAll('[data-icon]')) {
  control.insertAdjacentHTML('afterbegin',icon(control.dataset.icon))
}
sunsetDiagram($('sunset'))
const sky = $('sky')
const exampleURL=$('save').href
const markHeight = altitudeScale($('scale'),$('limits'))
markHeight()
cloudPrint($('cloud'))
let camera = $('camera')
const viewer = $('viewer')
const home = $('start')
let returnFocus, gpsMessage = ''
let photo = $('photo')
const finder = new CloudFinder($('hint'))
let upload, originalTags, archive, auto=true
const preview = () => Boolean(upload?.example)
const located = m => Number.isFinite(m.lat) && Number.isFinite(m.lon)
const target = $('target')
const peek = $('peek')
const atmosphere = new Atmosphere()
const canvas = document.createElement('canvas')
canvas.width = canvas.height = 15
const ctx = canvas.getContext('2d', {willReadFrequently:true})
ctx.imageSmoothingQuality = 'high'
const unknown = {elevation:null,bearing:null}
const localTime = time => new Date(time).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const degree = a => a.toFixed(1).replace('-','−') + '°'
const attitudes = new Attitudes()
let aim, manualPoint, exposure, site, stream, watch, front, pending, session = 0
let lastFrame = 0, lastVideoTime = -1, callback, timer, locationError = false

function write(id, text) {
  if ($(id).textContent !== text) $(id).textContent = text
}

function status(text='') {
  const message=$('message')
  if (text) {
    if (viewer.hidden) home.append(message)
    else viewer.querySelector('.guidance').before(message)
  }
  write('status',text)
  $('cancel').hidden=!pending
  message.hidden=!text
  write('feedback',text)
}

const choices=()=>Array.from($('options').querySelectorAll('[role=menuitem]:not([hidden])'))
function options(open,focus=false,last=false) {
  if (open) notes(false)
  $('change').setAttribute('aria-expanded',String(open))
  $('options').hidden=!open
  if (focus) (open ? choices().at(last?-1:0) : $('change')).focus({preventScroll:true})
}
$('change').onclick=()=>options($('options').hidden,true)
$('change').onkeydown=e=>{
  if (!['ArrowUp','ArrowDown'].includes(e.key)) return
  e.preventDefault()
  options(true,true,e.key==='ArrowUp')
}
$('options').onkeydown=e=>{
  const items=choices()
  const i=items.indexOf(document.activeElement)
  const destination={
    ArrowUp:(i+items.length-1)%items.length, ArrowDown:(i+1)%items.length,
    ArrowLeft:(i+items.length-1)%items.length, ArrowRight:(i+1)%items.length,
    Home:0, End:items.length-1
  }[e.key]
  if (!Number.isInteger(destination)) return
  e.preventDefault()
  items[destination].focus({preventScroll:true})
}
document.addEventListener('pointerdown',e=>{
  if (!$('options').hidden && !e.target.closest('.source-picker')) options(false)
})
document.addEventListener('focusin',e=>{
  if (!$('options').hidden && !e.target.closest('.source-picker')) options(false)
})

function viewing(active) {
  options(false)
  home.hidden=$('try').hidden=active
  viewer.hidden=$('plate').hidden=$('sources').hidden=!active
  markHeight()
}

function media() {
  const source = stream ? camera : photo
  const w = stream ? camera.videoWidth : source.naturalWidth
  const h = stream ? camera.videoHeight : source.naturalHeight
  const box = handle.box || sky.getBoundingClientRect()
  if (w<15 || h<15 || !box.width || !box.height) return
  return {source,w,h,box,crop:frame(box.width,box.height,w,h,preview() ? .36 : .5)}
}

function setAuto(on) {
  auto=on
  if (on) manualPoint=null
  $('auto').setAttribute('aria-checked',String(on))
}

function refocus() {
  if (!pending) status()
  aim=null
  setAuto(true)
  sample()
}

function showViewer(origin,moveFocus=true) {
  const entering=viewer.hidden
  if (entering) returnFocus=origin
  // Only store the source type. Back stops the camera, Forward can't start it.
  const cloudView=stream ? 'camera' : preview() ? 'example' : 'photo'
  try {
    if (history.state?.cloudView) history.replaceState({cloudView},'')
    else history.pushState({cloudView},'')
  } catch {}
  notes(false)
  viewing(true)
  document.body.classList.toggle('live',Boolean(stream))
  document.body.classList.toggle('photo',Boolean(upload) && !preview())
  document.body.classList.toggle('example',preview())
  camera.hidden=!stream
  photo.hidden=!upload
  $('activate').hidden=Boolean(stream)
  $('flip').hidden=$('retry').hidden=true
  $('save').hidden=!preview()
  $('settings').hidden=!upload
  $('settings').classList.remove('edited')
  const source=stream ? 'Camera' : preview() ? 'Example' : 'Photo'
  const symbol=$('sourceIcon')
  if(upload) {
    const thumb=document.createElement('img')
    thumb.alt=''
    thumb.src=photo.src
    symbol.replaceChildren(thumb)
  } else symbol.innerHTML=icon('camera')
  write('sourceName',source)
  $('change').setAttribute('aria-label',source+'. Change source')
  const close=stream ? 'Stop camera' : 'Close'
  $('back').setAttribute('aria-label',close)
  $('back').title=close
  $('plate').setAttribute('aria-label',stream ? 'Live camera' : preview() ? 'Example photo' : 'Your photo')
  if (upload) $('plate').style.setProperty('--aspect',photo.naturalWidth/photo.naturalHeight)
  else $('plate').style.removeProperty('--aspect')
  finder.reset()
  refocus()
  if (moveFocus) $('change').focus({preventScroll:true})
  window.scrollTo(0,0)
}

function photoScene(m) {
  const info=[]
  if (m.time!=null) info.push(new Date(m.time).toLocaleString('en-US',{
    timeZone:m.zone || 'UTC',month:'long',day:'numeric',year:'numeric',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZoneName:'short'
  }))
  else if(m.localTime) info.push(m.localTime.slice(0,16).replace('T',' '))
  if((!m.example || m.edited) && located(m)) {
    const accuracy=m.accuracy>0 ? ' ±'+Math.ceil(m.accuracy)+'m' : ''
    if(m.city)info.push(m.city+' (city center)')
    info.push(m.lat.toFixed(3)+'°, '+m.lon.toFixed(3)+'°'+accuracy)
  }
  return info.length ? info.join('\n')+(m.inferred?'\nTime zone inferred from location.':'') : ''
}

function display(result, basis, conditions='', hint='') {
  const text=typeof result==='string' ? result : result.text
  markHeight(result)
  write('guide',hint)
  write('value',text)
  write('range',result.estimate!=null ? result.range+' above sea level' : '')
  write('basis',basis)
  write('conditions',conditions)
  $('reading').classList.toggle('measured',result.lo!=null)
  $('reading').classList.toggle('long-value',text.length>12)
  $('reading').setAttribute('aria-busy',String(Boolean(upload && archive?.loading)))
  const label = text + (result.estimate!=null ? ', '+result.range : '') + '. About this reading'
  if ($('reading').getAttribute('aria-label') !== label) $('reading').setAttribute('aria-label',label)
}

function explainWeather(profiles,now,complete,view) {
  const weather = profiles.some(p=>p.levels.length)
  const nearest = profiles[0]?.stations.find(s=>s.at <= now && now-s.at < 90*60_000)
  const notes = []
  if (!complete && service.busy) notes.push('The weather service is busy. Try again later.')
  else if (!weather) notes.push('No current forecast. Only the sunlight limit is available.')
  else if (!complete) notes.push('Part of the sightline is missing weather data.')
  if (weather && view.bearing == null) notes.push('Without a heading, only local weather is available.')
  if (nearest) notes.push(nearest.id + ' reported a cloud base at ' + (nearest.layers[0].z/1000).toFixed(1) +
    ' km. The reading doesn’t use it.')
  return notes.join(' ')
}

// A compass indoors or near a car is easily this far off.
const compassError = 15
function cameraView(point) {
  if (upload) return photoView(upload,point.x,point.y) || unknown
  // Without a calibrated lens, direction sensors only describe the axis.
  const onAxis = aim && Math.hypot(aim.u-.5, aim.v-.5) < .025
  const view = onAxis && attitudes.at(exposure.clock)
  if (!view) return unknown
  // Phones report magnetic north, and the Sun's position is from true north.
  const bearing = view.bearing==null ? null : (view.bearing+declination(exposure.time,site)+360)%360
  return {...view,bearing,tiltError:1.5}
}

// Say what the evidence supports, and why it stops there.
const lowest = 'This is the underside of the lowest cloud layer in the forecast along this view. '
const higher = ' A cloud above that layer would be higher.'
const explain = {
  range: lowest + 'The real one is in this range about 3 times in 4.' + higher,
  likely: 'The forecast favors this range for the base of the lowest cloud layer. The estimate is the median within that range. Other layers may be visible.',
  clear: 'The forecast has little or no cloud along this view, so there is nothing to match this one to.',
  several: 'The forecast doesn’t favor one cloud height along this view.',
  high: 'The likely cloud in the forecast is above 14 km, higher than this method has been tested.',
  shaded: 'This patch looks like it is still in direct sunlight, but the likely cloud in the forecast is in Earth’s shadow. This is probably another cloud, higher up.',
  missing: 'There is too little weather data along this view.',
  limit: 'This is the edge of Earth’s shadow. A cloud lit by the Sun would have to be higher.'
}

function calculate(patch, point, previewing=false) {
  if (stream && (!exposure || performance.now()-exposure.clock>1000)) {
    $('credit').hidden=true
    write('scene','')
    return display('Waiting for camera…','The last frame is too old for a live reading.')
  }
  const now = stream ? exposure.time : upload.time
  if (stream && site && (now-site.at>60000 || now-site.at < -2000)) {
    site=null
    locate()
  }
  const position = stream ? site : upload
  if (upload && (!located(upload) || now==null)) {
    const missing = !located(upload) && !upload.localTime && now==null ? 'No time or GPS'
      : !located(upload) ? 'No location' : 'Time unknown'
    write('scene',upload.scene)
    $('credit').hidden=true
    return display(missing,'Enter where and when the photo was taken to find the Sun’s position.', '', '')
  }
  if (position?.accuracy>35_000) {
    $('credit').hidden=true
    write('scene',upload?.scene || '')
    return display('Location too broad','The location uncertainty is wider than the weather search radius.')
  }
  if (!position) {
    $('credit').hidden = true
    write('scene','')
    return display(locationError ? 'No location' : 'Locating…', 'The Sun’s position depends on your location and the time.', '', gpsMessage || 'Allow location to check the light here.')
  }

  const view = {...cameraView(point),headingError:compassError}
  // Only request distant columns in twilight. The local column supplies
  // the ground elevation when the device has no altitude.
  const {state} = illumination(now,position,view)
  const twilight = state==='dusk' || state==='late'
  const emptyWeather={profiles:[],complete:false}
  // Scrubbing across swatches is read-only. Only a committed selection can
  // change the active sightline or request additional weather columns.
  const cached = previewing && knownRay(view) && archive.cached(view)
  const {profiles,complete} = previewing
    ? {profiles:cached || [],complete:Boolean(cached)}
    : upload ? archive.lookup(upload.dusk && patch?.usable && (knownRay(view) || position.elevation==null) ? view : null,Boolean(handle.box))
    : (twilight && knownRay(view)) || position.elevation == null ? atmosphere.lookup(position,twilight ? view : unknown,now)
    : emptyWeather
  $('credit').hidden = !profiles.some(p=>p.levels.length)
  const here = node(position)
  const forecast = profiles.find(p=>p.lat===here.lat && p.lon===here.lon)
  const elevation = position.elevation ?? forecast?.ground
  const observer = {...position,elevation:elevation ?? 0}
  const light = illumination(now,observer,view)
  const assumed = elevation==null ? '\nCamera assumed at sea level' : ''
  if (upload) {
    const angle=view.elevation==null ? 'Tilt unknown, 5° to overhead'
      : view.pitchOnly ? 'Camera tilt '+degree(view.elevation)+' from EXIF'
      : view.level ? 'View '+degree(view.elevation)+' from the phone’s tilt sensor'
      : 'View '+degree(view.elevation)+' from sea horizon'
    write('scene',upload.scene+'\nSun '+degree(light.solar.altitude)+'\n'+angle+assumed)
  } else {
    write('scene','Sun ' + degree(light.solar.altitude) + '. ' +
      (view.elevation == null ? 'Without an angle, the calculation spans 5° above the horizon to overhead.' :
      'Camera ' + degree(view.elevation) + ' up' + (view.bearing == null ? ', any bearing.' : ', bearing ' + degree(view.bearing) + '.')) +
      (site.accuracy ? ' GPS ±' + Math.ceil(site.accuracy) + 'm.' : '') +
      (site.vertical ? ' Elevation ±'+Math.ceil(site.vertical)+'m.' : '') + assumed)
  }

  if (light.state === 'low') return display(stream ? 'Aim higher' : 'Near horizon', 'The view needs to clear the horizon by at least 5°.', '', 'Select a cloud higher in the sky.')
  if (light.state === 'day' || light.state === 'night') {
    if (upload) return display(light.state==='day' ? 'Sun still up' : 'Outside twilight',
      'A height needs a photo taken while the Sun is below the horizon and the clouds are still lit.', '', 'Choose a photo from just after sunset or just before sunrise.')
    const next = sunset(now,{...observer,elevation:0})
    const title = next ? 'Sunset ' + localTime(next) : 'No sunset nearby'
    return display(title, 'Sunset is calculated from your location and shown in your device’s time zone.', '',
      next ? 'Aim at a cloud still lit just after sunset.' : 'Try a photo from another evening.')
  }
  if (!patch) {
    return display(stream ? 'Aim at a cloud' : 'No clouds found',
      'Faint clouds and flat light can be hard to distinguish from open sky.', '',
      stream ? (auto ? 'Keep more of the sky in view.' : 'Move the ring over a cloud or turn on Auto.') : 'Try a photo with a distinct cloud edge.')
  }
  if (patch.sharp) {
    return display('Sharp edges', 'Small lights and hard edges can look like clouds at a distance.', '', 'Choose a softer patch of cloud.')
  }
  if (!patch.usable) {
    return display('Hard to read', 'This patch is too flat, too bright or too dark to compare with the sky around it.', '',
      'Select a part of the cloud with some texture.')
  }
  const limit = floorText(light.floor,observer.elevation/1000)
  if (light.state === 'late') {
    return display('Probably afterglow', (Number.isFinite(light.floor) ? 'Direct sunlight now only reaches clouds '+limit.text.toLowerCase()+'. Few clouds are that high' : 'Direct sunlight no longer reaches the clouds in this direction')+', so any color left is probably light from the glowing sky.', '',
      'Try a photo from closer to '+(light.rising ? 'sunrise' : 'sunset')+'.')
  }
  // A shadow boundary alone says nothing about a patch lit by the sky.
  const lit = sunlit(patch)
  const boundary = lit ? limit : 'Height unclear'
  const why = lit ? explain.limit : 'The color here could come from the glow of the sky, even below Earth’s shadow.'
  if (!knownRay(view)) {
    const missing = view.elevation==null ? 'viewing angle' : 'compass heading'
    return display(boundary,why,'Without a '+missing+' the cloud could be far from the local forecast.')
  }
  const gfsOnly = complete && !archive?.loading && !profiles.every(p=>humid(p.levels))
    ? 'ECMWF’s humidity is missing here, so this uses GFS alone. ' : ''
  const evidence = stream ? gfsOnly + explainWeather(profiles,now,complete,view)
    : archive.loading ? 'Checking the weather archive…'
    : complete ? gfsOnly.trim() : now<Date.UTC(2021,2,23)?'The weather archive starts on March 23, 2021.'
    : service.busy ? 'The weather service is busy. Try again later.'
    : 'Weather data is missing for part of this view.'
  if (!complete) return display(boundary,why,evidence)
  const result = readLayers(now,observer,view,patch,profiles)
  if (result.kind === 'open') {
    return display('Height unclear',explain[result.reason],evidence)
  }
  display(heightText(result),explain[result.kind],evidence)
}

function sample(newFrame=false) {
  if (viewer.hidden) return
  const image = media()
  if (!image || (stream && camera.readyState < 2)) return
  const {source,w,h,crop} = image
  const before=finder.map
  finder.update(image,stream && newFrame,upload)
  // Rotation can change the crop. Keep the selected pixel in the still
  // image, or find a new visible cloud if that point has gone off screen.
  if (!before && manualPoint && !stream) {
    aim=crop.screen(manualPoint.x,manualPoint.y)
    if (!finder.has(aim)) {
      setAuto(true)
      aim=null
    }
  }
  if (auto && (!aim || before!==finder.map)) {
    const check=upload?.dusk ? p=>{
      const patch=readPatch(ctx,source,p,w,h)
      return {...patch,sunlit:sunlit(patch)}
    } : null
    aim=finder.best(aim,Boolean(stream),check)
  }
  const showPatch=finder.has(aim)
  const pin=$('pin')
  pin.hidden=true
  $('addDetails').hidden=!upload || (located(upload) && upload.time!=null)
  target.hidden=$('sample').hidden=!showPatch
  $('auto').hidden=!showPatch && auto
  if (!showPatch) {
    peek.hidden=true
    write('color','')
    calculate(null,crop.point(.5,.5))
    return
  }
  const point=crop.point(aim.u,aim.v)
  if (!auto && !stream) manualPoint=point
  const patch=readPatch(ctx,source,point,w,h)
  if(upload && finder.map)palette.scan(upload,finder.map,image,archive,{...patch,point})
  if(!sky.classList.contains('outside')) paint(aim,image.box)
  const first=palette.first || patch
  write('color',first.hex)
  $('sample').style.setProperty('--sample',first.hex)
  if(!palette.first)$('copyHex').setAttribute('aria-label','Copy '+first.hex)
  if (!peek.hidden) write('peek',patch.hex)
  const hovered=palette.preview
  if(hovered){
    const {u,v}=crop.screen(hovered.point.x,hovered.point.y)
    pin.style.left=u*100+'%'
    pin.style.top=v*100+'%'
    pin.hidden=false
  }
  sky.closest('figure').style.setProperty('--sample',hovered?.hex ?? patch.hex)
  if(hovered)calculate(hovered,hovered.point,true)
  else calculate(patch,point)
}

function select(u,v) {
  if(!finder.has({u,v})) return false
  if (!pending && !$('message').hidden) status()
  if (auto) setAuto(false)
  sky.classList.remove('outside')
  aim={u,v}
  sample()
  write('feedback','')
  return true
}

function paint({u,v},box) {
  target.style.transform='translate('+u*box.width+'px,'+v*box.height+'px) translate(-50%,-50%)'
}
const handle=picker(sky,target,finder,{
  aim:()=>aim,select,paint,refresh:()=>sample(),feedback:text=>write('feedback',text)
})
target.onclick = e => { if (e.detail===0) refocus() }
$('auto').onclick = event => {
  if (!auto) {
    refocus()
    write('feedback','Automatic selection on. '+$('value').textContent)
    return
  }
  if (!aim) return
  if (!pending) status()
  setAuto(false)
  sample()
  finder.reveal()
  if (event.detail===0) target.focus({preventScroll:true})
  write('feedback','Manual selection. Select a cloud or move the ring with the arrow keys.')
}
target.onkeydown = e => {
  const arrows = {ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}
  if (!arrows[e.key] || !aim) return
  e.preventDefault()
  const [dx,dy]=arrows[e.key]
  for(let step=e.shiftKey?1:10;step<=Math.max(sky.clientWidth,sky.clientHeight);step++) {
    if(select(aim.u+dx*step/sky.clientWidth,aim.v+dy*step/sky.clientHeight)) {
      finder.reveal()
      write('feedback',$('value').textContent+', '+$('color').textContent)
      break
    }
  }
}
function notes(open) {
  $('reading').setAttribute('aria-expanded',String(open))
  $('note').hidden = !open
  if (open) $('note').scrollTop=0
}
$('reading').onclick = () => notes($('note').hidden)
function dismissNote(e) {
  if (!$('note').hidden && !e.target.closest('#note,#reading')) notes(false)
}
document.addEventListener('pointerdown',dismissNote)
document.addEventListener('focusin',dismissNote)
const copied=new WeakMap()
async function copy(element,button){
  const hex=element.textContent
  if (!hex) return
  try {
    await navigator.clipboard.writeText(hex)
    write('feedback',hex+' copied. '+$('value').textContent)
    button.classList.add('copied')
    clearTimeout(copied.get(button))
    copied.set(button,setTimeout(()=>button.classList.remove('copied'),1050))
  } catch {
    const range=document.createRange()
    range.selectNodeContents(element)
    const selection=window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    write('feedback',hex+' selected. Copy the selected text.')
  }
}
const palette=paletteControl($,{copy,closeNotes:()=>notes(false),redraw:()=>sample(),
  select:point=>{
    const {u,v}=media().crop.screen(point.x,point.y)
    return select(u,v)
  }
})
const settings=photoSettings($,{
  original:()=>originalTags,active:()=>upload,
  beforeOpen:()=>{options(false);notes(false);palette.close(false)},
  apply:tags=>{
    const info=preparePhoto(tags,photo,preview(),tags!==originalTags)
    handle.cancel()
    archive.close()
    palette.reset()
    attachPhoto(info)
    $('settings').classList.toggle('edited',info.edited)
    finder.reset()
    aim=null
    sample()
  }
})
$('addDetails').onclick=settings.open
document.addEventListener('keydown', e=>{
  if (e.key!=='Escape' || $('about').open) return
  if(settings.access())settings.close(true)
  else if(palette.escape())return
  else if (!$('options').hidden) options(false,true)
  else if (pending) cancelPending()
  else if (!$('note').hidden) { notes(false); $('reading').focus({preventScroll:true}) }
  else if ($('limits').getAttribute('aria-pressed')==='true') $('limits').setAttribute('aria-pressed','false')
  else if (!$('message').hidden) status()
  else if (!viewer.hidden) leave()
})
new ResizeObserver(()=>{
  handle.cancel()
  finder.reset()
  if (auto) aim=null
  sample()
}).observe(sky)
camera.onresize = () => { finder.reset(); sample() }
sample()

function locate() {
  const id = session
  if (watch != null) navigator.geolocation.clearWatch(watch)
  locationError = false
  watch = null
  $('retry').hidden=true
  gpsMessage=''
  function failed(error) {
    if (id !== session) return
    if (watch != null) navigator.geolocation.clearWatch(watch)
    watch = null
    site = null
    locationError = true
    gpsMessage=error?.code===1 ? 'Allow location in site settings.' : 'Couldn’t get a location fix.'
    $('retry').hidden=false
    sample()
  }
  if (!navigator.geolocation) return failed()
  try {
    watch = navigator.geolocation.watchPosition(position=>{
      if (id !== session) return
      const fix=cameraFix(position,Date.now())
      if (!fix) return failed()
      if (site && (fix.at<site.at)) return
      site=fix
      locationError = false
      $('retry').hidden=true
      gpsMessage=''
      sample()
    }, failed, {enableHighAccuracy:true,timeout:15000,maximumAge:10000})
  } catch { failed() }
}
$('retry').onclick = locate

function readAngle(e) {
  attitudes.record(e,front,performance.now())
}

// Opening a replacement never tears down the current source until a
// decoded photo or a playing camera is ready. Canceled requests may
// resolve later, so each attempt owns its own temporary resources.
function cancelPending(restoreFocus=true) {
  if (!pending) return
  const attempt=pending
  pending=null
  attempt.dispose?.()
  status()
  if (restoreFocus) attempt.origin?.focus({preventScroll:true})
  // Some phones end the old lens as soon as the next request starts.
  // If the replacement is canceled there may be no stream to return to.
  if (stream && !stream.active) queueMicrotask(()=>{
    if (stream && !stream.active && !pending) {
      leave()
      status('Camera stopped. Select to restart.')
    }
  })
}

function begin(origin, label) {
  cancelPending(false)
  const task={origin}
  pending=task
  status(label)
  return task
}

function release() {
  session++
  settings.close()
  palette.reset()
  originalTags=null
  handle.cancel()
  manualPoint=null
  peek.hidden=true
  if (callback!=null) camera.cancelVideoFrameCallback?.(callback)
  callback=null
  clearInterval(timer)
  if (watch!=null) navigator.geolocation.clearWatch(watch)
  window.removeEventListener('deviceorientationabsolute',readAngle)
  window.removeEventListener('deviceorientation',readAngle)
  stream?.getTracks().forEach(t=>t.stop())
  camera.srcObject=null
  attitudes.clear()
  stream=exposure=site=watch=null
  front=locationError=false
  gpsMessage=''
  archive?.close()
  $('sourceIcon').replaceChildren()
  if (upload) {
    URL.revokeObjectURL(photo.src)
    photo.removeAttribute('src')
  }
  upload=archive=null
  finder.reset()
  atmosphere.clear()
  ctx.clearRect(0,0,canvas.width,canvas.height)
  write('scene','')
  write('conditions','')
  write('color','')
  status()
}

function leave(back=true,focus=true) {
  cancelPending(false)
  release()
  notes(false)
  viewing(false)
  document.body.classList.remove('live','photo','example')
  if (focus) returnFocus?.focus()
  if (back && history.state?.cloudView) {
    // The button already closed the viewer. Its popstate should not erase
    // a disconnection notice or cancel a fresh request on the home screen.
    returningHome=true
    history.back()
  }
}

$('back').onclick=()=>leave()
$('cancel').onclick=()=>cancelPending()
let returningHome=false
function restoreView() {
  if (returningHome) { returningHome=false; return }
  if (!viewer.hidden || pending) leave(false)
  else status()
  const kind=history.state?.cloudView
  if (kind==='example') openExample($('try'),false)
  if (kind==='camera') status('Camera stopped. Open it again to restart.')
  if (kind==='photo') status('Choose your photo again to reopen it.')
}
window.addEventListener('popstate',restoreView)
window.addEventListener('pageshow',event=>{ if(event.persisted) restoreView() })
if (history.state?.cloudView) restoreView()
else if (new URLSearchParams(location.search).has('example')) {
  // Let Back and the close control return a direct visitor to the picker.
  const homeURL=new URL(location.href)
  homeURL.searchParams.delete('example')
  try { history.replaceState(null,'',homeURL) } catch {}
  openExample($('try'),false)
}
$('try').onclick=()=>openExample($('try'))
function openAbout() {
  options(false)
  notes(false)
  $('about').showModal()
  $('about').scrollTop=0
}
$('aboutLink').onclick=openAbout
if (new URLSearchParams(location.search).has('about')) {
  const page=new URL(location.href)
  page.searchParams.delete('about')
  try { history.replaceState(history.state,'',page) } catch {}
  openAbout()
}
$('closeAbout').onclick=()=>$('about').close()
$('about').onclick=e=>{ if(e.target===$('about')) $('about').close() }

async function openExample(origin,moveFocus=true) {
  options(false)
  const task=begin(origin,'Opening photo…')
  const controller=new AbortController()
  task.dispose=()=>controller.abort()
  try {
    const response=await fetch(exampleURL,{signal:controller.signal})
    if(!response.ok) throw Error()
    const file=await response.blob()
    if(pending===task) openPhoto(file,origin,true,moveFocus)
  } catch {
    if(pending!==task) return
    cancelPending()
    status('Example unavailable. Choose a photo or try again.')
  }
}

function run(id) {
  lastFrame = lastVideoTime = -1
  function next(_,meta) {
    if (id !== session) return
    if (camera.requestVideoFrameCallback) callback = camera.requestVideoFrameCallback(next)
    const time = performance.now()
    exposure=frameTime(meta,time,Date.now())
    if (document.hidden || time-lastFrame<220 || lastVideoTime === camera.currentTime) return
    lastFrame = time
    lastVideoTime = camera.currentTime
    sample(true)
  }
  if (!camera.requestVideoFrameCallback) timer = setInterval(next,1000/30)
  next()
}

async function startCamera(origin, facing='environment') {
  const task=begin(origin,stream ? 'Switching cameras…' : 'Waiting for camera access…')
  const api=window.DeviceOrientationEvent
  // iOS motion access has to be requested from the initiating gesture.
  let permission
  try { permission=api?.requestPermission?.(true).catch(()=>null) } catch {}
  let next
  try {
    const constraints={facingMode:{ideal:facing},width:{ideal:1920},height:{ideal:1080}}
    const incoming=await navigator.mediaDevices.getUserMedia({video:constraints,audio:false})
    const stopTracks=()=>incoming.getTracks().forEach(t=>t.stop())
    if (pending!==task) return stopTracks()
    next=document.createElement('video')
    next.muted=true
    next.playsInline=true
    next.className='sr'
    next.setAttribute('aria-label','Camera view')
    document.body.append(next)
    task.dispose=()=>{
      stopTracks()
      next.srcObject=null
      next.remove()
    }
    status('Opening camera…')
    next.srcObject=incoming
    await next.play()
    if (pending!==task) return
    const track=incoming.getVideoTracks()[0]
    if (!track || track.readyState==='ended') throw new Error('Disconnected')
    const actual=track.getSettings?.().facingMode
    if (stream && actual && actual!==facing) {
      cancelPending()
      status('The other camera is unavailable.')
      return
    }
    pending=null
    release()
    const id=session
    stream=incoming
    front=(actual ?? facing)==='user'
    track.onended=()=>{
      if (id!==session || pending) return
      leave()
      status('Camera disconnected. Reconnect it or choose a photo.')
    }
    camera.replaceWith(next)
    camera=next
    camera.id='camera'
    camera.className=''
    camera.onresize=()=>{ finder.reset(); sample() }
    showViewer(origin)
    Promise.resolve(permission).then(grant=>{
      if (id!==session || (grant!==undefined && grant!=='granted')) return
      window.addEventListener('deviceorientationabsolute',readAngle)
      window.addEventListener('deviceorientation',readAngle)
    })
    locate()
    run(id)
    navigator.mediaDevices.enumerateDevices?.().then(devices=>{
      if (id===session) $('flip').hidden=devices.filter(d=>d.kind==='videoinput').length<2
    }).catch(()=>{})
  } catch (error) {
    if (pending!==task) return
    cancelPending()
    status(!window.isSecureContext ? 'Open this page over HTTPS to use the camera.' :
      error.name==='NotAllowedError' ? 'Allow camera access in site settings.' :
      error.name==='NotFoundError' ? 'Connect a camera or choose a photo.' :
      'Couldn’t open the camera. Check permissions and try again.')
  }
}

function preparePhoto(raw,image,example,edited=false) {
  const info=resolvePhoto(raw)
  Object.assign(info,measureView(image,info),{raw,example,edited})
  info.dusk=located(info) && !(info.accuracy>35_000) && info.time!=null && illumination(info.time,info,unknown).state==='dusk'
  info.scene=photoScene(info)
  return info
}
function attachPhoto(info) {
  upload=info
  archive=new PhotoArchive(info,()=>{
    if(upload!==info)return
    sample()
    palette.refresh()
  })
}
async function openPhoto(file,origin,example=false,moveFocus=true) {
  if (!file) return
  const task=begin(origin,'Opening photo…')
  let info,decoded
  try {
    if (/^image\/(svg|gif)/.test(file.type)) throw Error()
    const [metadata,image]=await Promise.all([readMetadata(file),decodePhoto(file,task)])
    if (pending!==task) return
    decoded=image
    info=preparePhoto(metadata,decoded,example)
  } catch {
    if (pending!==task) return
    cancelPending()
    status(/\.hei[cf]$/i.test(file.name) ?
      'Couldn’t open this HEIC. Try a JPEG with its original location and time.' :
      'Unreadable photo. Try a JPEG or PNG.')
    return
  }
  pending=null
  release()
  originalTags=info.raw
  attachPhoto(info)
  decoded.id='photo'
  decoded.alt=example ? 'Evening clouds over the Pacific at Lands End' : 'Your photograph'
  decoded.draggable=false
  photo.replaceWith(decoded)
  photo=decoded
  showViewer(origin,moveFocus)
}

const photoButton=()=>viewer.hidden ? $('openPhoto') : $('change')
$('openPhoto').onclick=$('upload').onclick=()=>{
  cancelPending(false)
  status()
  options(false,!viewer.hidden)
  $('file').click()
}
$('file').onchange=()=>{
  const file=$('file').files[0]
  $('file').value=''
  openPhoto(file,photoButton())
}
$('openCamera').onclick=()=>startCamera($('openCamera'))
$('activate').onclick=()=>{
  options(false,true)
  startCamera($('change'))
}
$('flip').onclick=()=>{
  options(false,true)
  startCamera($('change'),front ? 'environment' : 'user')
}

// A desktop drop follows the same local-only path as the file picker.
const main=document.querySelector('main')
function dragOver(e) {
  const transfer=e.dataTransfer
  if (!transfer || !(Array.from(transfer.types).includes('Files') ||
      Array.from(transfer.items || []).some(item=>item.kind==='file'))) return
  e.preventDefault()
  transfer.dropEffect='copy'
  if (!main.classList.contains('drop')) {
    main.classList.add('drop')
    options(false)
  }
}
function endDrag() { main.classList.remove('drop') }
document.addEventListener('dragenter',dragOver)
document.addEventListener('dragover',dragOver)
document.addEventListener('dragend',endDrag)
document.addEventListener('dragleave',e=>{ if(!e.relatedTarget) endDrag() })
document.addEventListener('drop',e=>{
  endDrag()
  const file=e.dataTransfer?.files[0]
  if (!file) return
  e.preventDefault()
  openPhoto(file,photoButton())
})
window.addEventListener('pagehide',()=>leave(false,false))
document.addEventListener('visibilitychange',()=>{
  const id=session
  if (!document.hidden && stream) camera.play().catch(()=>{
    if (id===session && !pending) leave()
  })
})
