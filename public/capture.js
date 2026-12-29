import { clamp, orientation, wrap } from './sky.js'

// Frame and sensor timestamps use the document's monotonic clock. Convert to
// UTC once, before segmentation. If the camera omits captureTime, presentation
// is an upper bound on exposure time, with an unknown pipeline delay.
export function frameTime(meta, clock, utc) {
  for (const name of ['captureTime','presentationTime']) {
    const t = meta?.[name]
    if (!(Number.isFinite(t) && t>0 && t<=clock+2)) continue
    if (clock-t>1000) return null
    return {time:utc-Math.max(0,clock-t), clock:Math.min(clock,t), captured:name==='captureTime'}
  }
  return {time:utc,clock,captured:false}
}

export function cameraFix(position, now) {
  const {latitude:lat,longitude:lon,altitude,accuracy,altitudeAccuracy} = position?.coords ?? {}
  if (![lat,lon,accuracy].every(Number.isFinite) || Math.abs(lat)>90 || Math.abs(lon)>180 || accuracy<0) return null
  const at = Number.isFinite(position.timestamp) ? position.timestamp : now
  if (now-at>15000 || at-now>1000) return null
  const elevation = Number.isFinite(altitude) && altitude>=-500 && altitude<=20000 ? altitude : null
  return {lat,lon,accuracy,elevation,at,
    vertical:elevation!=null && Number.isFinite(altitudeAccuracy) && altitudeAccuracy>0 ? altitudeAccuracy : null}
}

// Match the attitude to the frame instead of applying the latest reading to
// older pixels. Never combine north-referenced and relative compass angles.
export class Attitudes {
  constructor() { this.clear() }
  clear() { this.samples=[] }
  record(event,front,clock) {
    const view=orientation(event,front)
    if (!view || Math.abs(event.beta)>180 || Math.abs(event.gamma)>90) return
    // Older browsers sometimes report epoch milliseconds for Event.timeStamp.
    const at=event.timeStamp>0 && event.timeStamp<=clock+2 ? event.timeStamp : clock
    const last=this.samples.at(-1)
    if (last && (last.at>at || (last.bearing!=null && view.bearing==null && at-last.at<250))) return
    this.samples.push({...view,at})
    while(this.samples.length>160 || this.samples[0].at<clock-2000) this.samples.shift()
  }
  at(clock) {
    let a,b
    for (const sample of this.samples) {
      if (sample.at>clock) { b=sample; break }
      a=sample
    }
    if (a && b && b.at-a.at<=250 && (a.bearing==null)===(b.bearing==null)) {
      const f=clamp((clock-a.at)/(b.at-a.at),0,1)
      const arc=wrap(b.bearing-a.bearing+180)-180
      return {elevation:a.elevation+(b.elevation-a.elevation)*f,
        bearing:a.bearing==null ? null : wrap(a.bearing+arc*f)}
    }
    const closest=b && b.at-clock<=100 && (!a || b.at-clock<clock-a.at) ? b : a
    if (!closest || Math.abs(closest.at-clock)>500) return null
    return {elevation:closest.elevation,bearing:closest.bearing}
  }
}
