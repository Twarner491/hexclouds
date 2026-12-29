// Earth-relative heights are metres above sea level. Times leaving this module
// are Unix milliseconds, including METARs (which arrive in seconds).
const minute = 60_000
const hour = 60 * minute
// Earliest GFS pressure levels listed by the Open-Meteo Historical Forecast API.
const archiveStart = Date.UTC(2021, 2, 23)
const rad = Math.PI / 180
const pressures = Array.from({ length: 37 }, (_, i) => 1000 - 25 * i)
// Open-Meteo charges by variable. Heights are smooth in log pressure, so ask
// for every other one and rebuild the rest. See hourlyProfile().
const fields = ['surface_pressure', ...pressures.map(p => `cloud_cover_${p}hPa`),
  ...pressures.filter(p => p % 50 === 0).map(p => `geopotential_height_${p}hPa`)]
// ECMWF adds the humidity, which also shows air that is almost cloudy. Its
// archive has fewer levels and starts in early 2024.
const checked = [1000, 925, 850, 700, 600, 500, 400, 300, 250, 200, 150]
const cache = new Map()
const traffic = new Map()
// A quota refusal names the time to wait. Don't ask that host again before it.
const paused = new Map()
// Process-local rolling cap on outbound requests. Cache hits are free.
// Distributed hosts also need an account-wide limit at the edge.
function allowed(url, now) {
  // The forecast and historical forecast hosts share a provider budget.
  const host = new URL(url).hostname.replace(/^historical-forecast-api\./, 'api.')
  const recent = (traffic.get(host) ?? []).filter(t=>t>now-minute && t<=now)
  // A reading asks Open-Meteo for two models, and METARs once.
  if (recent.length >= (host === 'api.open-meteo.com' ? 120 : 60)) return false
  traffic.set(host,[...recent,now])
  return true
}
// Open-Meteo refuses more than a few requests at once. Send four at a time
// and let the rest wait their turn.
let sending = 0
const line = []
async function turn(send) {
  if (sending >= 4) await new Promise(next => line.push(next))
  else sending++
  try {
    return await send()
  } finally {
    if (line.length) line.shift()()
    else sending--
  }
}
// The provider names which limit was reached, but not when it ends.
const refill = reason => /daily/i.test(reason) ? 24 * hour : /hourly/i.test(reason) ? hour :
  /minutely/i.test(reason) ? minute : 0
export const busy = () => [...paused.values()].some(until => until > Date.now())

const valid = (v, min, max) => Number.isFinite(v) && v >= min && v <= max
// GFS via Open-Meteo occasionally reports 101% at a pressure level. Treat
// only that value as full cover at the source hour, before interpolation.
const pressureCover = value => value === 101 ? 100 : value

// Cache upstream responses, not the interpolated reading. Concurrent callers
// share a request. A failure at one provider leaves the other usable. The
// edge copy is shared by every Worker in a Cloudflare location, and only
// replies that pass the check are stored there.
function request(url, ttl, usable = () => true, patience = 6500) {
  const now = Date.now()
  const cached = cache.get(url)
  if (cached && now < cached.until) return cached.pending
  for (const [key,item] of cache) {
    if (now >= item.until) cache.delete(key)
  }
  const { hostname } = new URL(url)
  const archive = hostname.startsWith('historical-forecast-api.')
  if (cache.size >= 96) cache.delete(cache.keys().next().value)
  const entry = { until: Math.min(now + 15 * minute, (Math.floor(now / hour) + 1) * hour) }
  async function ask(signal, tries = 0) {
    if (Date.now() < (paused.get(hostname) ?? 0) || !allowed(url, Date.now())) throw new Error('Quota')
    const response = await fetch(url, {
      headers: { 'User-Agent': 'hexclouds.com/3.0 (weather profile)', Accept: 'application/json' },
      signal,
      // Older Workers runtimes reject "error" before making any request.
      // Never follow a redirect. Reject its non-2xx result below.
      redirect: 'manual'
    })
    if (response.status === 429) {
      const period = refill(await response.text().catch(() => ''))
      const wait = Number(response.headers.get('Retry-After')) ||
        (period && Math.ceil((period - Date.now() % period) / 1000))
      if (wait > 0) {
        paused.set(hostname, Date.now() + Math.min(wait, 3600) * 1000)
        console.warn('Weather quota reached', hostname, wait)
      } else if (tries < (archive ? 5 : 3)) {
        // Without Retry-After the provider's short queue is full. It drains
        // within seconds and doesn't charge for the refusal.
        await new Promise(done => setTimeout(done, 500 * 2 ** tries * (1 + Math.random())))
        signal.throwIfAborted()
        return ask(signal, tries + 1)
      }
    }
    if (!response.ok) throw new Error('Weather unavailable')
    return response.status === 204 ? [] : response.json()
  }
  async function load() {
    const edge = globalThis.caches?.default
    const stored = await edge?.match(url).catch(() => null)
    if (stored) return stored.json()
    // The clock starts when the request leaves, not while it waits in line.
    const send = () => ask(AbortSignal.timeout(patience))
    const data = await (hostname.endsWith('open-meteo.com') ? turn(send) : send())
    if (edge && usable(data)) await edge.put(url, Response.json(data, {
      headers: { 'Cache-Control': 'max-age=' + ttl }
    })).catch(() => {})
    return data
  }
  entry.pending = load().then(data => {
    // A 200 with missing hours or no usable pressure levels is also a
    // failed request. Don't keep it for the full forecast cache lifetime.
    if (!usable(data)) throw new Error('Incomplete weather')
    return data
  }).catch(() => {
    entry.until = Math.min(entry.until, now + minute)
    return null
  })
  cache.set(url, entry)
  return entry.pending
}

// Pressure levels come on a 0.25 degree grid. Every point nearest the same
// node gets the same column, so ask for the node and share its reply.
const node = x => Math.round(x * 4) / 4
const east = lon => node(lon) === 180 ? -180 : node(lon)

function forecast(lat, lon, start, hours, check, patience) {
  // GFS supplies cloud fraction directly at each pressure level.
  // Naming the inclusive UTC hours ties the URL, and so the shared cache
  // entry, to the hour instead of the moment of the request.
  const stamp = at => new Date(at).toISOString().slice(0, 16)
  const params = new URLSearchParams({
    latitude: lat, longitude: lon, models: check ? 'ecmwf_ifs025' : 'gfs_global', cell_selection: 'nearest',
    timezone: 'GMT', timeformat: 'unixtime', 
    hourly: (check ? checked.map(p => `relative_humidity_${p}hPa`) : fields).join(','),
    start_hour: stamp(start), end_hour: stamp(start + hours * hour)
  })
  // Use the operational model for recent photos, before the archive has
  // caught up.
  const old = Date.now() - start > 48 * hour
  const host = (old ? 'historical-forecast-api' : 'api') + '.open-meteo.com'
  return request('https://' + host + '/v1/forecast?' + params, old ? 86_400 : 900,
    data => check ? checked.every(p => data?.hourly?.[`relative_humidity_${p}hPa`]?.every(Number.isFinite)) : hourlyPair(data, start) !== null,
    patience)
}

function emptyProfile() {
  return { at: null, ground: null, levels: [] }
}

// Four-point Lagrange interpolation of height in log pressure. Against the
// full profiles it is off by 0.4 m at the median and 5 m at the 95th percentile.
function between(p, height) {
  const near = [...pressures.filter(q => q % 50 === 0 && height(q) != null)]
    .sort((a, b) => Math.abs(Math.log(a / p)) - Math.abs(Math.log(b / p))).slice(0, 4)
  if (near.length < 4 || !near.some(q => q > p) || !near.some(q => q < p)) return null
  return near.reduce((sum, q) => sum + height(q) * near.reduce((w, o) =>
    o === q ? w : w * Math.log(p / o) / Math.log(q / o), 1), 0)
}

// ECMWF humidity at its own levels only, never interpolated. Ice clouds can
// go a little past 100%.
function humidity(data, at) {
  const i = data?.hourly?.time?.indexOf(at / 1000) ?? -1
  return p => {
    const value = checked.includes(p) ? data?.hourly?.[`relative_humidity_${p}hPa`]?.[i] : null
    return valid(value, 0, 200) ? Math.min(100, value) : null
  }
}

// Validate pressure and terrain at each endpoint before interpolating.
// A level can be underground at one hour and above ground at the next.
function hourlyProfile(data, at, check) {
  const ground = data?.elevation
  const hourly = data?.hourly
  if (!valid(ground, -500, 9000) || !Array.isArray(hourly?.time)) return emptyProfile()
  const i = hourly.time.indexOf(at / 1000)
  if (i < 0) return emptyProfile()
  function read(name, min, max, normalize = value => value) {
    const values = hourly[name]
    if (!Array.isArray(values)) return null
    const value = normalize(values[i])
    return valid(value, min, max) ? value : null
  }

  const surface = read('surface_pressure', 250, 1100)
  if (surface == null) return emptyProfile()
  const height = p => read(`geopotential_height_${p}hPa`, -500, 20_000)
  const moisture = humidity(check, at)
  const levels = []
  for (const p of pressures) {
    if (p >= surface) continue
    const z = height(p) ?? (p % 50 ? between(p, height) : null)
    const cover = read(`cloud_cover_${p}hPa`, 0, 100, pressureCover)
    if (z == null || z <= (levels.at(-1)?.z ?? ground) || cover == null) continue
    const rh = moisture(p)
    levels.push(rh == null ? { p, z, cover } : { p, z, cover, rh })
  }
  if (!levels.length) return emptyProfile()
  return { at, ground, levels }
}

function hourlyPair(data, now, check) {
  const start = Math.floor(now / hour) * hour
  const times = data?.hourly?.time
  const i = Array.isArray(times) ? times.indexOf(start / 1000) : -1
  if (i < 0 || times[i + 1] !== (start + hour) / 1000) return null
  const pair = [start, start + hour].map(at => ({ ...hourlyProfile(data, at, check), stations: [] }))
  if (!pair[0].levels.some(a => pair[1].levels.some(b => b.p === a.p))) return null
  return pair
}

function currentProfile(pair, now) {
  if (!pair) return emptyProfile()
  const [a, b] = pair
  const fraction = (now - a.at) / hour
  const mix = (x, y) => x + (y - x) * fraction
  const next = new Map(b.levels.map(level => [level.p, level]))
  const levels = []
  for (const first of a.levels) {
    const second = next.get(first.p)
    if (second) levels.push({ p: first.p, z: mix(first.z, second.z), cover: mix(first.cover, second.cover) })
  }
  return { at: now, ground: a.ground, levels }
}

export function profile(data, now, exactHour = false) {
  return exactHour ? hourlyProfile(data, now) : currentProfile(hourlyPair(data, now), now)
}

function observations(lat, lon) {
  // A box slightly wider than 40 km, split when it crosses the date line.
  const south = Math.max(-90, lat - 0.4)
  const north = Math.min(90, lat + 0.4)
  const box = (west, east) => {
    const bbox = [south, west, north, east].map(x => x.toFixed(3)).join(',')
    return request(`https://aviationweather.gov/api/data/metar?bbox=${bbox}&format=json`, 300)
  }
  if (north === 90 || south === -90) return [box(-180, 180)]
  const delta = Math.asin(Math.sin(0.4 * rad) / Math.cos(lat * rad)) / rad
  const west = lon - delta, east = lon + delta
  if (east > 180) return [box(west, 180), box(-180, east - 360)]
  if (west < -180) return [box(west + 360, 180), box(-180, east)]
  return [box(west, east)]
}

function stations(reports, lat, lon, now) {
  const newest = new Map()
  for (const row of reports) {
    const id = row?.icaoId
    if (typeof id !== 'string' || !/^[A-Z0-9]{3,6}$/.test(id)) continue
    if (!valid(row.lat, -90, 90) || !valid(row.lon, -180, 180) || !valid(row.elev, -500, 9000)) continue
    if (!valid(row.obsTime, (now - 90 * minute) / 1000, now / 1000)) continue
    if (newest.get(id)?.at >= row.obsTime * 1000) continue
    const hav = Math.sin((row.lat - lat) * rad / 2) ** 2 +
      Math.cos(lat * rad) * Math.cos(row.lat * rad) * Math.sin((row.lon - lon) * rad / 2) ** 2
    if (hav > Math.sin(40 / (2 * 6371)) ** 2) continue

    // METAR bases are feet above the station. VV/OVX identify obscuration,
    // not a cloud layer. A later clear report supersedes earlier layers.
    const layers = []
    if (Array.isArray(row.clouds)) {
      for (const layer of row.clouds) {
        if (!['FEW', 'SCT', 'BKN', 'OVC'].includes(layer?.cover) || !valid(layer.base, 1, 65_000)) continue
        layers.push({ cover: layer.cover, z: row.elev + 0.3048 * layer.base })
      }
    }
    newest.set(id, {
      hav, id, lat: row.lat, lon: row.lon, at: row.obsTime * 1000, elevation: row.elev, layers
    })
  }
  return [...newest.values()].filter(site => site.layers.length)
    .sort((a, b) => a.hav - b.hav).slice(0, 8).map(({ hav, ...site }) => site)
}

export async function getWeather(lat, lon) {
  if (!valid(lat, -90, 90) || !valid(lon, -180, 180)) throw new RangeError('Invalid coordinates')
  lat = node(lat)
  lon = east(lon)
  // The extra hour keeps the reply useful if the hour turns while it loads.
  const start = Math.floor(Date.now() / hour) * hour
  const [model, check, ...boxes] = await Promise.all([forecast(lat, lon, start, 2),
    forecast(lat, lon, start, 2, true), ...observations(lat, lon)])
  const now = Date.now()
  // Keep the original reading for older clients. New clients synchronize
  // every cell to the frame's exact time using these same source hours.
  const pair = hourlyPair(model, now, check)
  const current = currentProfile(pair, now)
  if (pair) current.pair = pair
  return { ...current, stations: stations(boxes.filter(Array.isArray).flat(), lat, lon, now) }
}

// Photo requests carry a UTC hour only. The exact capture time and the
// interpolation stay in the browser. Current airport reports never apply.
export async function getPhotoProfiles(lat, lon, seconds) {
  if (!valid(lat, -90, 90) || !valid(lon, -180, 180)) throw new RangeError('Invalid coordinates')
  const start = seconds * 1000
  if (!Number.isSafeInteger(seconds) || start % hour !== 0 || !valid(start, archiveStart, Date.now())) {
    throw new RangeError('Invalid photo hour')
  }
  const [data, check] = await Promise.all([false, true].map(x => forecast(node(lat), east(lon), start, 1, x, 20_000)))
  return hourlyPair(data, start, check)
}
