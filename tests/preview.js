// Loopback-only browser fixture. These mocks are never served by server.js.
// Visit http://127.0.0.1:4179/ or use ?day, ?night, ?no-gps, ?no-camera,
// ?slow-camera (cancel within 2 s), ?blank-camera (featureless daylight),
// ?touch (map a mouse press to the touch gesture), ?print or ?drop-photo.
// The accessibility tree exposes current device use via #fixture-resources.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'

const publicRoot = new URL('../public/', import.meta.url)
const types = { svg:'image/svg+xml', png:'image/png', html: 'text/html', js: 'text/javascript', css: 'text/css', jpg: 'image/jpeg', woff2:'font/woff2' }
function mockDevices() {
  const scenario = location.search.slice(1)
  if (scenario==='print') document.addEventListener('DOMContentLoaded',()=>{
    // Compare actual browser pixels at a frozen instant in the crossfade.
    // The corners of the former 208 by 80 cutout lie outside this ellipse.
    const button=document.createElement('button')
    button.textContent='Check hover'
    button.style.cssText='position:fixed;left:0;bottom:0'
    document.body.append(button)
    button.onclick=async()=>{
      button.disabled=true
      await document.fonts.ready
      const canvas=document.querySelector('#cloud')
      const {left,top,width,height}=canvas.getBoundingClientRect()
      const ctx=canvas.getContext('2d')
      // Browsers can round unpremultiplied RGB differently when reading
      // translucent ink back. Compare the visible color over the actual field.
      const paper=document.createElement('canvas')
      paper.width=canvas.width
      paper.height=canvas.height
      const view=paper.getContext('2d',{willReadFrequently:true})
      const pixels=()=>{
        view.fillStyle=getComputedStyle(canvas.closest('.field')).backgroundColor
        view.fillRect(0,0,paper.width,paper.height)
        view.drawImage(canvas,0,0)
        return new Uint32Array(view.getImageData(0,0,paper.width,paper.height).data.buffer)
      }
      const corner=ctx.getImageData(0,0,1,1).data[3]
      const before=pixels()
      const scale=canvas.width/width
      let changed=0,stray=0
      for (const [u,v] of [[.6,.58],[.3,.71],[.8,.66],[.5,.67]]) {
        const x=u*width,y=v*height-18
        canvas.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,isPrimary:true,
          pointerType:'mouse',clientX:left+x,clientY:top+y+18}))
        for (let i=0;i<18;i++) await new Promise(requestAnimationFrame)
        const after=pixels()
        let moved=0
        for (let i=0;i<before.length;i++) {
          if (before[i]===after[i]) continue
          const dx=(i%canvas.width)/scale-x
          const dy=Math.floor(i/canvas.width)/scale-y
          if ((dx/132)**2+(dy/52)**2>1) stray++
          else moved++
        }
        if (moved>100) changed++
      }
      button.textContent=changed+' of 4 changed, '+stray+' stray pixels, corner alpha '+corner
      canvas.parentElement.dispatchEvent(new PointerEvent('pointerleave',{pointerType:'mouse'}))
      button.disabled=false
    }
  })
  if (scenario === 'drag') {
    // Synthetic touch across valid clouds and a gap. No OS pointer exists
    // to capture when dispatching PointerEvents in the browser fixture.
    document.addEventListener('DOMContentLoaded',()=>{
      const sky=document.querySelector('#sky')
      const target=document.querySelector('#target')
      const report=document.createElement('button')
      report.style.cssText='position:fixed;bottom:0;left:0;background:white;color:black;z-index:10'
      report.textContent='Exercise drag'
      document.body.append(report)
      sky.setPointerCapture=()=>{}
      let finish
      report.onclick=async()=>{
        if(finish) { finish(); return }
        if(target.hidden || !sky.clientWidth) return
        report.disabled=true
        const box=sky.getBoundingClientRect()
        const location=()=>{
          const rect=target.getBoundingClientRect()
          return [rect.x+rect.width/2-box.x,rect.y+rect.height/2-box.y]
        }
        const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve))
        const [sx,sy]=location()
        let x=sx,y=sy,misses=0,error=0,missing=0
        function send(name) {
          target.dispatchEvent(new PointerEvent('pointer'+name,{bubbles:true,pointerId:9,pointerType:'touch',
            isPrimary:true,button:0,clientX:box.x+x+6,clientY:box.y+y-5}))
        }
        send('down')
        for(let i=0;i<60;i++) {
          const t=i/59
          x=sx+t*(.37*box.width-sx)
          y=sy+t*(.43*box.height-sy)+Math.sin(t*Math.PI)*.46*box.height
          send('move')
          await frame()
          const [px,py]=location()
          error=Math.max(error,Math.hypot(px-x,py-y))
          if(sky.classList.contains('outside')) misses++
          if(!sky.querySelector('#hint').classList.contains('visible')) missing++
        }
        report.disabled=false
        report.textContent='End drag · '+error.toFixed(2)+'px error · '+misses+' excluded · '+missing+' hidden'
        finish=()=>{send('up');finish=null;report.textContent='Exercise drag'}
      }
    })
  }
  const tracks = new Set()
  const watches = new Set()
  function report() {
    document.getElementById('fixture-resources').textContent =
      'Active tracks ' + tracks.size + ' · GPS watchers ' + watches.size
  }
  document.addEventListener('DOMContentLoaded', report)
  if (scenario === 'touch') {
    // Keep browser pointer capture and synthesized click behavior, but
    // exercise the touch branch on a development machine with a mouse.
    for (const type of ['pointerdown','pointermove','pointerleave','pointerup']) {
      document.addEventListener(type, event => {
        if (event.pointerType === 'mouse') Object.defineProperty(event,'pointerType',{value:'touch'})
      },true)
    }
  }
  const realFetch = window.fetch
  window.fetch = (path,options) => {
    if (String(path).includes('/api/weather') && scenario === 'offline') return Promise.reject(new Error('Offline'))
    if (String(path).includes('/api/weather') && (scenario === 'no-gps' || /\.(?!25\b|75\b)\d{2}/.test(path))) throw Error('Unexpected location')
    return realFetch(path,options)
  }
  const time = ['day', 'blank-camera'].includes(scenario) ? '03:00' : scenario === 'night' ? '11:00' : '08:17'
  const start = performance.now()
  const now = Date.parse('2025-10-28T' + time + ':00Z')
  Date.now = () => now + Math.floor(performance.now() - start)
  Object.defineProperty(navigator, 'mediaDevices', { value: {
    async getUserMedia() {
      if (scenario === 'no-camera') throw new DOMException('Test', 'NotAllowedError')
      const picture = new Image()
      picture.src = 'japan.jpg'
      await picture.decode()
      if (scenario === 'slow-camera') await new Promise(resolve => setTimeout(resolve, 2000))
      const canvas = document.createElement('canvas')
      canvas.width = picture.naturalWidth
      canvas.height = 1060
      const context = canvas.getContext('2d')
      const media = canvas.captureStream(8)
      for (const track of media.getTracks()) {
        tracks.add(track)
        const release = () => {
          tracks.delete(track)
          report()
        }
        // Explicit stop() does not dispatch the native ended event.
        const stop = track.stop.bind(track)
        track.stop = () => { stop(); release() }
        track.addEventListener('ended', release, { once:true })
      }
      report()
      const timer = setInterval(() => {
        if (!media.active) return clearInterval(timer)
        if (scenario === 'blank-camera') {
          context.fillStyle = '#222'
          context.fillRect(0, 0, canvas.width, canvas.height)
          return
        }
        context.drawImage(picture, 0, 0)
      }, 125)
      return media
    },
    enumerateDevices: async () => [{ kind: 'videoinput' }, { kind: 'videoinput' }]
  } })
  Object.defineProperty(navigator, 'geolocation', { value: {
    watchPosition(cb, failed) {
      const id = setTimeout(() => scenario === 'no-gps' ? failed({code: 1}) :
        cb({coords: { latitude: 34.99481, longitude: 135.711693, altitude: 26.6, accuracy: 8 }}), 150)
      watches.add(id)
      report()
      return id
    },
    clearWatch(id) {
      clearTimeout(id)
      watches.delete(id)
      report()
    }
  } })
  if (window.DeviceOrientationEvent?.requestPermission) DeviceOrientationEvent.requestPermission = async () => 'granted'
  if (['tilt', 'layers'].includes(scenario)) setInterval(() => {
    const e = new Event('deviceorientationabsolute')
    window.dispatchEvent(Object.assign(e, { beta: 120, gamma: 0, absolute: true, alpha: 90 }))
  }, 180)
  if (scenario === 'drop-photo') document.addEventListener('DOMContentLoaded', async () => {
    const response = await fetch('/japan.jpg')
    if (!response.ok) throw Error('Kyoto fixture unavailable')
    const file = new File([await response.blob()], 'japan.jpg', { type: 'image/jpeg' })
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = 'Drop test photo'
    button.style.cssText = 'position:fixed;top:0;left:0;z-index:9999;padding:6px;background:#222;color:#fff;font:12px system-ui'
    // Browsers can strip file payloads from drags started within a webpage.
    // Supply the same objects as a file-system drag to the real handlers.
    button.onclick = () => {
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(file)
      const target = document.querySelector('.field')
      const send = type => target.dispatchEvent(new DragEvent(type, {
        dataTransfer, bubbles:true, cancelable:true
      }))
      send('dragenter')
      if (send('dragover')) throw Error('File hover not accepted')
      if (send('drop')) throw Error('File drop not accepted')
    }
    document.body.append(button)
  })
}
createServer((req, res) => {
  const path = req.url.split('?')[0].slice(1) || 'index.html'
  if (path.startsWith('api/weather')) {
    const levels = [3000,3500,4000,4500,5000,5500,6000,6500,7000,7500,8000,8500].map((z,i) =>
      ({z,p:700-i*25,cover: z >= 6000 && z <= 7000 ? 75 : 0})).map(l => (l.p % 100 ? l : {...l,rh:l.cover ? 95 : 30}))
    const params = new URL(req.url,'http://localhost').searchParams
    const data = {lat:+params.get('lat'),lon:+params.get('lon'),at:Date.parse('2025-10-28T08:17Z'),stations:[],ground:31,levels}
    const hour = +params.get('hour')
    const response = params.has('hour') ? {
      lat:data.lat, lon:data.lon, hour,
      profiles:[0,3600].map(offset => ({...data, at:(hour + offset) * 1000}))
    } : data
    return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(response))
  }
  const type = types[path.split('.').pop()]
  if (type && /^[a-z0-9-]+\.[a-z0-9]+$/.test(path)) {
    let data = readFileSync(new URL(path, publicRoot))
    if (path === 'index.html') {
      data = data.toString().replace('<head>', '<head><script>(' + mockDevices.toString() + ')()</script>')
        .replace('</body>', '<output id="fixture-resources" class="sr" aria-live="off"></output></body>')
    }
    return res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(data)
  }
  res.writeHead(404).end()
}).listen(4179, '127.0.0.1', () => console.log('Test camera ready on 127.0.0.1:4179'))
