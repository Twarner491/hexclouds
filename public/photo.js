import zoneAt from './zones.js'
import { declination } from './declination.js'

const hourMs = 3_600_000
const valid = (value, min, max) => Number.isFinite(value) && value >= min && value <= max
const located = photo => valid(photo?.lat, -90, 90) && valid(photo?.lon, -180, 180)

// Interpret the camera's wall clock using only the photo's location. Look
// for the offsets on either side of a clock change, then round-trip each
// candidate. A skipped hour matches none and a repeated hour matches twice.
function utcFromLocal(local, formatter) {
  if (typeof local !== 'string' || !/^[1-9]\d{3}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?$/.test(local)) return null
  // Intl formats this clock to seconds. Resolve that whole second first
  // so the subsecond part cannot be mistaken for a time-zone offset.
  const whole = local.slice(0, 19)
  const wall = Date.parse(whole + 'Z')
  if (!Number.isFinite(wall) || new Date(wall).toISOString().slice(0, 19) !== whole) return null
  function localClock(at) {
    const parts = {}
    for (const {type, value} of formatter.formatToParts(at)) parts[type] = Number(value)
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
  }
  const candidates = new Set()
  for (const probe of [wall - 36 * hourMs, wall, wall + 36 * hourMs]) {
    const offset = localClock(probe) - probe
    const at = wall - offset
    if (localClock(at) === wall) candidates.add(at)
  }
  return candidates.size === 1 ? [...candidates][0] + Number(local.slice(20)) : null
}

// The site and date turn a magnetic heading into a true one. Without them
// it could be 25 degrees off, so leave it out.
export function resolvePhoto(metadata) {
  const {magnetic, ...photo} = resolveTime(metadata)
  if (!magnetic) return photo
  const bearing = located(photo) && photo.time != null
    ? (photo.bearing + declination(photo.time,photo) + 360) % 360 : null
  return {...photo,bearing}
}

function resolveTime(metadata) {
  const time = metadata?.time
  const {clock, ...tags} = metadata ?? {}
  const result = { ...tags, time: Number.isSafeInteger(time) && Math.abs(time) <= 8.64e15 ? time : null,
    zone: null, inferred: false }
  if (!located(metadata)) return result
  try {
    const zone = zoneAt(metadata.lat, metadata.lon)
    if (!zone) return result
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    })
    result.zone = zone
    // An explicit EXIF offset or GPS timestamp takes precedence.
    if (time == null) {
      result.time = utcFromLocal(metadata.localTime, formatter)
      result.inferred = result.time != null
    } else if (clock === 'gps') {
      // An older fix would put the Sun too high. Within the hour, trust the
      // camera's own clock and the local time zone instead.
      const local = utcFromLocal(metadata.localTime, formatter)
      if (local - time > 0 && local - time < 55 * 60_000) {
        result.time = local
        result.inferred = true
      }
    }
  } catch {
    // An older browser may not recognize a zone in the bundled map.
  }
  return result
}

export function interpolate(profiles, point, at) {
  if (!Array.isArray(profiles) || profiles.length !== 2) return null
  const [a, b] = profiles
  if (a?.at !== point.hour * 1000 || b?.at !== a.at + hourMs ||
      !Number.isFinite(at) || at < a.at || at >= b.at ||
      !valid(a.ground, -500, 9000) || a.ground !== b.ground) return null
  if (!profiles.every(p => Array.isArray(p.levels) && Array.isArray(p.stations) && !p.stations.length)) return null
  const fraction = (at - a.at) / hourMs
  const mix = (x, y) => x + (y - x) * fraction
  // The terrain and missing observations can remove different levels at
  // the two hours. Pair by pressure, never by index in the returned list.
  const next = new Map(b.levels.map(level => [level?.p, level]))
  const levels = []
  for (const first of a.levels) {
    const p = first?.p
    const second = next.get(p)
    if (!second || !valid(p, 100, 1000) || p % 25) continue
    if (![first, second].every(l => valid(l.cover, 0, 100) && valid(l.z, a.ground, 20_000) && l.z > a.ground)) continue
    const z = mix(first.z, second.z)
    if (z <= (levels.at(-1)?.z ?? a.ground)) continue
    const level = {p, z, cover: mix(first.cover, second.cover)}
    // ECMWF only has humidity at some levels, and none before 2024.
    if ([first, second].every(l => valid(l.rh, 0, 100))) level.rh = mix(first.rh, second.rh)
    levels.push(level)
  }
  if (!levels.length) return null
  return {lat: point.lat, lon: point.lon, at, ground: a.ground, levels, datum:'geopotential', stations: []}
}

// The forecast grid is a quarter of a degree. Ask for its nodes, so nearby
// visitors share a lookup and the request says less about where they are.
export const node = ({lat,lon}) => ({lat:Math.round(lat*4)/4 || 0, lon:Math.round(lon*4)/4 || 0})

// Bound both the connection and the body read. Timing out one cell must
// leave the other cells and the image/session cancellation signal intact.
// Set when the forecast provider is out of requests, which is not the same as
// a place without data.
export const service = {busy:false}

export async function weatherJSON(query, signal, timeout) {
  if (signal?.aborted) return null
  const controller = new AbortController()
  let cancel
  const stopped = new Promise(resolve => {
    cancel = () => { controller.abort(); resolve(null) }
  })
  const timer = setTimeout(cancel, timeout)
  signal?.addEventListener('abort', cancel, {once:true})
  try {
    const request = fetch('/api/weather?' + query, {
      signal:controller.signal, referrerPolicy:'no-referrer', mode:'same-origin',
      redirect:'error', cache:'no-store'
    }).then(response => {
      service.busy = !response.ok && response.headers.has('Retry-After')
      return response.ok ? response.json() : null
    })
    return await Promise.race([request, stopped])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
}

export async function photoWeather(metadata, signal) {
  const unavailable = { profiles: [], complete: false }
  if (signal?.aborted || !located(metadata) || !Number.isSafeInteger(metadata.time) ||
      !valid(metadata.time, Date.UTC(2021, 2, 23), Date.now()) ||
      location.protocol === 'file:' || document.documentElement.hasAttribute('data-offline')) return unavailable
  const point = {
    ...node(metadata),
    hour: Math.floor(metadata.time / hourMs) * 3600
  }
  const data = await weatherJSON(new URLSearchParams(point), signal, 30_000)
  if (signal?.aborted || data?.lat !== point.lat || data.lon !== point.lon || data.hour !== point.hour) return unavailable
  const profile = interpolate(data.profiles, point, metadata.time)
  return profile ? { profiles:[profile], complete:true } : unavailable
}
