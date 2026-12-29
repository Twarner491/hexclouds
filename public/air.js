import { project } from './optics.js'
import { interpolate, node, weatherJSON } from './photo.js'
import { humid } from './underside.js'

// Sample up to six forecast columns along the ray. Columns reach 35 km, so
// a view near the horizon needs all of these heights to leave no gap.
export function cells(site, view) {
  const points = []
  for (const point of [site, ...[3,6,9,12,17].map(z=>project(site,view,z))]) {
    if (!point) continue
    const {lat,lon} = node(point)
    if (!points.some(p=>p.lat===lat && p.lon===lon)) points.push({lat,lon})
  }
  return points
}

const inRange = (x,min,max) => Number.isFinite(x) && x >= min && x <= max
const hour = 3_600_000
function atFrame(data,time) {
  // A response from an older server has just the original reading.
  if (data.pair === undefined) return data
  const point = {lat:data.lat, lon:data.lon, hour:Math.floor(time/hour)*3600}
  const frame = interpolate(data.pair,point,time)
  if (frame) frame.stations = data.stations
  return frame
}

function validColumn(data,point,time) {
  if (data?.lat !== point.lat || data.lon !== point.lon ||
      !Array.isArray(data.levels) || !Array.isArray(data.stations)) return false
  if (!data.levels.length) return data.stations.length > 0 && data.pair === undefined
  if (!Number.isFinite(data.at) || Math.abs(data.at-time) >= 20*60_000 ||
      !inRange(data.ground,-500,9000)) return false
  const ordered = column => column.levels.every((level,i,levels) =>
    inRange(level?.p,100,1000) && level.p % 25 === 0 && (!i || level.p < levels[i-1].p) &&
    inRange(level.cover,0,100) && inRange(level.z,data.ground,20_000) &&
    level.z > (i ? levels[i-1].z : data.ground))
  return ordered(data) && (data.pair === undefined || (atFrame(data,data.at) &&
    data.pair.every(column=>column.ground === data.ground && ordered(column))))
}

export class Atmosphere {
  constructor() { this.clear() }

  clear() {
    this.controller?.abort()
    this.controller = new AbortController()
    this.entries = new Map()
    this.next = 0
    this.pendingDirection = ''
    this.offline = location.protocol === 'file:' || document.documentElement.hasAttribute('data-offline')
  }

  lookup(site,view,time) {
    if (this.offline) return {profiles:[],complete:false}
    for (const [key,item] of this.entries) {
      if (item.expires <= time) this.entries.delete(key)
    }
    const points = cells(site,view)
    const keys = points.map(point=>new URLSearchParams(point).toString())
    const direction = keys.slice(1).join('|')
    if (direction !== this.pendingDirection) {
      this.pendingDirection = direction
      this.steady = time + 650
    }
    // Wait for a steady sightline, then fetch all its columns together.
    const ready = time >= this.steady && time >= this.next
    const profiles = []
    for (const [i,key] of keys.entries()) {
      const cached = this.entries.get(key)
      if (cached?.data) {
        const frame = atFrame(cached.data,time)
        if (frame) profiles.push(frame)
      }
      if (cached?.retry > time || (i !== 0 && !ready)) continue
      if (i !== 0) this.next = time + 15_000
      // Continue serving a recent profile through refresh or a short outage.
      const item = cached ?? {expires:time + 60_000}
      item.retry = time + 60_000
      this.entries.set(key,item)
      const signal = this.controller.signal
      weatherJSON(key,signal,10_000)
        .then(data => {
          if (signal.aborted || !validColumn(data,points[i],time)) return
          data.stations = data.stations.filter(s => typeof s?.id === 'string' &&
            Number.isFinite(s.at) && inRange(s.lat,-90,90) && inRange(s.lon,-180,180) &&
            Array.isArray(s.layers) && s.layers.length && s.layers.every(l=>Number.isFinite(l?.z)))
          if (data.levels.length) {
            data.datum = 'geopotential'
            item.data = data
            // Without ECMWF's humidity a reading is much vaguer. Ask again soon.
            item.retry = time + (data.pair?.every(p => humid(p.levels)) ? 10 : 1)*60_000
            item.expires = Math.min(data.at + 20*60_000, data.pair?.[1].at ?? Infinity)
          } else if (data.stations.length && !item.data?.levels.length) {
            item.data = data
            item.expires = item.retry
          }
        }).catch(()=>{})
    }
    const complete = profiles.length === keys.length && profiles.every(p=>p.levels.length)
    return {profiles,complete}
  }
}
