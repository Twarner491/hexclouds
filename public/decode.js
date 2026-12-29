import { detectHorizon, usableLens } from './view.js'

// Use the native decoder first. A browser with no HEIC support loads the
// local decoder only on demand, in a disposable worker with no network I/O.
const workerURL = () => './heic.js'

export function decodePhoto(file,task) {
  const img=new Image()
  let url,worker,workerSrc,timeout,cancel
  const stop=()=>{
    clearTimeout(timeout)
    worker?.terminate()
    if(workerSrc?.startsWith('blob:')) URL.revokeObjectURL(workerSrc)
    worker=null
  }
  task.dispose=()=>{
    cancel?.()
    stop()
    img.removeAttribute('src')
    if(url) URL.revokeObjectURL(url)
  }
  async function load(blob) {
    if(url) URL.revokeObjectURL(url)
    url=URL.createObjectURL(blob)
    img.src=url
    await img.decode()
    if(Math.min(img.naturalWidth,img.naturalHeight)<15) throw Error()
    return img
  }
  return load(file).catch(async error=>{
    if (!img.hasAttribute('src') || !(/image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name))) throw error
    const decoded=await new Promise((resolve,reject)=>{
      cancel=()=>reject(error)
      workerSrc=workerURL()
      worker=new Worker(workerSrc,{type:'module'})
      worker.onmessage=e=>e.data instanceof Blob && e.data.size ? resolve(e.data) : reject(error)
      worker.onerror=cancel
      timeout=setTimeout(cancel,30000)
      worker.postMessage(file)
    }).finally(stop)
    if (!img.hasAttribute('src')) throw error
    return load(decoded)
  })
}

export function measureView(image,info) {
  const width=image.naturalWidth, height=image.naturalHeight
  const scale=Math.min(1,640/Math.max(width,height))
  let horizon=null
  if(usableLens(info,width,height)) {
    const preview=document.createElement('canvas')
    preview.width=Math.round(width*scale)
    preview.height=Math.round(height*scale)
    const ctx=preview.getContext('2d',{willReadFrequently:true})
    ctx.imageSmoothingQuality='high'
    ctx.drawImage(image,0,0,preview.width,preview.height)
    horizon=detectHorizon(ctx.getImageData(0,0,preview.width,preview.height))
  }
  return {width,height,horizon}
}
