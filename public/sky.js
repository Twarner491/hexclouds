// Angles are in degrees. Azimuths run clockwise from true north.
// Locations use east-positive longitude and elevation in metres.
import { epoch, table } from './almanac.js'

const rad = Math.PI / 180
const R = 6371
const horizon = 50 / 60
const minute = 60_000
export const wrap = degrees => (degrees % 360 + 360) % 360
export const clamp = (v, min, max) => Math.max(min, Math.min(max, v))

// US Naval Observatory, Computing Approximate Solar Coordinates.
// Use the equation of time to obtain local hour angle directly from UTC.
export function approxSun(time, { lat, lon }) {
  const days = time / 86_400_000 - 10957.5
  const g = rad * wrap(357.529 + 0.98560028 * days)
  const q = wrap(280.459 + 0.98564736 * days)
  const L = rad * (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g))
  const tilt = rad * (23.439 - 0.00000036 * days)
  const ra = Math.atan2(Math.cos(tilt) * Math.sin(L), Math.cos(L)) / rad
  const decl = Math.asin(Math.sin(tilt) * Math.sin(L))
  const hour = rad * (wrap(time / 240_000) - 180 + lon + q - ra)
  const phi = rad * lat
  const east = -Math.cos(decl) * Math.sin(hour)
  const north = Math.sin(decl) * Math.cos(phi) - Math.cos(decl) * Math.cos(hour) * Math.sin(phi)
  const up = Math.sin(decl) * Math.sin(phi) + Math.cos(decl) * Math.cos(hour) * Math.cos(phi)
  return { altitude: Math.atan2(up, Math.hypot(east, north)) / rad, azimuth: wrap(Math.atan2(east, north) / rad) }
}

// Interpolate the slow apparent solar motion separately from Earth's
// rotation. Input rows describe the direction and range at 00:00 UTC.
// No lookup depends on image contents, camera position or network access.
export function sun(time, site) {
  const day=(time-epoch)/86400000
  const i=Math.floor(day)
  if (i<2 || i+2>=table.length/5) return approxSun(time,site)
  const f=day-i
  const interpolate=k=>{
    const j=i*5+k
    const a=table[j-5], b=table[j], c=table[j+5], d=table[j+10]
    return b+f*((c-a)/2+f*(a-2.5*b+2*c-.5*d+f*(1.5*(b-c)+.5*(d-a))))
  }
  const phi=site.lat*rad
  // First-order polar motion correction to apparent sidereal longitude
  // (USNO Circular 179). The small-angle approximation fails near a pole.
  const lon=site.lon*rad
  const motion=Math.abs(site.lat)<88
    ? (interpolate(3)*Math.sin(lon)+interpolate(4)*Math.cos(lon))*Math.tan(phi)/3600000
    : 0
  const hour=(site.lon+motion-180+360*f-interpolate(0)/1e6)*rad
  const dec=interpolate(1)*rad/1e6
  const range=interpolate(2)*149597870.7/1e5
  const s=Math.sin(phi), c=Math.cos(phi)
  // Subtract the WGS84 observer. Without diurnal parallax the Sun
  // appears about 8.8 arcseconds too high at the horizon.
  const e2=.0066943799901413165
  const n=6378.137/Math.sqrt(1-e2*s*s)
  const height=(site.elevation??0)/1000
  const rho=n*(1-e2*s*s)+height
  const equator=Math.cos(dec)*Math.cos(hour)
  // First order in v/c. The generator removed the reference site's
  // contribution. Add the observer's rotational velocity in local east.
  const east=-Math.cos(dec)*Math.sin(hour)+(n+height)*c*7.292115e-5/299792.458
  const north=c*Math.sin(dec)-s*equator+n*e2*s*c/range
  const up=s*Math.sin(dec)+c*equator-rho/range
  return {altitude:Math.atan2(up,Math.hypot(east,north))/rad,azimuth:wrap(Math.atan2(east,north)/rad)}
}

function radius({ elevation = 0 }) {
  return R + Math.max(0, elevation) / 1000
}

export function sunsetAngle(location) {
  return -horizon - Math.acos(R / radius(location)) / rad
}

// Find a *descending* crossing, including across UTC date boundaries.
// Search forward for the next sunset, or backward for the prior one.
export function sunset(time, location, direction = 1, solar = sun) {
  const angle = sunsetAngle(location)
  let start = time
  let atStart = solar(start, location).altitude - angle
  while (Math.abs(time - start) < 30 * 3600_000) {
    // Polar sunsets may only just dip below the horizon between samples.
    const step = Math.abs(atStart) < 0.03 ? 15_000 : 5 * minute
    const end = start + direction * step
    const atEnd = solar(end, location).altitude - angle
    if (direction > 0 ? atStart > 0 && atEnd <= 0 : atStart <= 0 && atEnd > 0) {
      let lo = Math.min(start, end)
      let hi = Math.max(start, end)
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2)
        if (solar(mid, location).altitude > angle) lo = mid
        else hi = mid
      }
      return hi
    }
    start = end
    atStart = atEnd
  }
  return null
}

// Intersect the camera ray with the cylinder of Earth's shadow. The axis is
// parallel to the incident ray. d is the chosen ray depression, not an RGB fit.
export function shadowHeight(depression, elevation, relativeAzimuth, observer = 0) {
  const d = depression * rad
  const e = elevation * rad
  const r = radius({ elevation: observer })
  const up = Math.sin(e)
  const dot = Math.cos(e) * Math.cos(d) * Math.cos(relativeAzimuth * rad) - up * Math.sin(d)
  const a = 1 - dot ** 2
  const b = r * (up + Math.sin(d) * dot)
  const c = (r * Math.cos(d)) ** 2 - R ** 2
  if (depression <= 0 || c >= 0) return r - R
  const divisor = b + Math.sqrt(Math.max(0, b * b - a * c))
  if (divisor <= 0) return Infinity
  const t = -c / divisor
  return Math.sqrt(r * r + 2 * r * t * up + t * t) - R
}

// Camera axis is the negative screen normal for a rear camera. Relative
// deviceorientation events provide tilt, but cannot establish north.
export function orientation(event, front = false) {
  if (![event.beta, event.gamma].every(Number.isFinite)) return null
  const beta = event.beta * rad
  const gamma = event.gamma * rad
  const sign = front ? -1 : 1
  const up = -Math.cos(beta) * Math.cos(gamma) * sign
  const angle = Math.atan2(-Math.sin(gamma) * sign, Math.sin(beta) * Math.cos(gamma) * sign) / rad
  const bearing = event.absolute && Number.isFinite(event.alpha) ? wrap(angle - event.alpha) : null
  return { elevation: Math.asin(clamp(up, -1, 1)) / rad, bearing }
}
