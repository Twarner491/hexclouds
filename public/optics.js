// Every height is in km above sea level, unless named otherwise. The Sun and
// the sightline say how high Earth's shadow reaches. The forecast along the
// sightline says how high the cloud could be.
import { clamp, shadowHeight, sun, wrap } from './sky.js'
import { separation, spatialField } from './spatial.js'
import { answer, contrast, forecast, humid, lit, native, shade } from './underside.js'

export { separation }

const R = 6371
const rad = Math.PI / 180
const limb = 50 / 60
const az = x => wrap(x + 180) - 180
const height = site => Math.max(0, site.elevation || 0) / 1000
// Unknown bearing is a range, never an implicit west-facing camera.
// Include toward/away extremes even when sampling intermediate bearings.
function directions(view, solar) {
  const e = view.elevation
  const elevations = Number.isFinite(e) ? [e] : [5, 15, 30, 60, 90]
  const angles = Number.isFinite(view.bearing) ? [view.bearing - solar.azimuth] : [0, 45, 90, 135, 180]
  return elevations.flatMap(e => (e === 90 ? [0] : angles).map(delta => ({e, delta})))
}

// Air bends the last sunlight on its way down to the ground and again on
// its way back up to a cloud, so the shadow edge drops as the cloud gets
// higher. This fits a ray trace through the US Standard Atmosphere, where
// the direct red beam falls to 1/10,000 in very clean air. Real haze ends
// the light sooner. Air near freezing can carry it another 1 or 2 km lower.
export const limbOffset = z => {
  const km = clamp(z, 0, 20)
  return Math.max(50, 47.9 + 4.3 * Math.sqrt(km) - .22 * km) / 60
}

function lowest(depression, e, delta, elevation) {
  let z = shadowHeight(depression - limb, e, delta, elevation)
  for (let i = 0; i < 6 && Number.isFinite(z); i++) {
    z = shadowHeight(depression - limbOffset(z), e, delta, elevation)
  }
  return z
}

// Shadow height rises with the angle from the Sun, so its lowest value is
// at an edge of the pointing error. A location error tilts the horizon.
function shadowFloor(depression, site, view, solar) {
  const tilt = (site.accuracy || 0) / 111_195
  const known = Number.isFinite(view.elevation)
  const dE = known ? view.tiltError ?? 0 : 0
  const dB = view.headingError ?? 0
  return Math.min(...directions(view, solar).flatMap(({e, delta}) => {
    const angle = Math.max(0, Math.abs(az(delta)) - dB)
    return [e - dE, e + dE].map(e =>
      lowest(depression - tilt, clamp(e, 5, 90), angle, site.elevation))
  }))
}

export function illumination(time, site, view) {
  const solar = sun(time, site)
  const rising = solar.altitude >= sun(time - 10_000, site).altitude
  const result = { solar, rising }
  if (solar.altitude > -limb) return { ...result, state: 'day' }
  if (solar.altitude < -6) return { ...result, state: 'night' }
  if (Number.isFinite(view.elevation) && view.elevation < 5) return { ...result, state: 'low' }
  const floor = shadowFloor(-solar.altitude, site, view, solar)
  // Few clouds are higher than this, so a warm patch is almost never lit
  // directly by then. Storm tops and cirrus reach higher in the tropics.
  const ceiling = Math.abs(site.lat) < 30 ? 15 : 12
  return { ...result, rays: directions(view, solar), floor, state: floor > ceiling ? 'late' : 'dusk' }
}

function slant(z, observer, e) {
  const r = R + observer
  const up = r * Math.sin(e * rad)
  return Math.sqrt(up * up + (z - observer) * (2 * R + z + observer)) - up
}

// A local weather column cannot stand in for an unknown direction. At
// zenith every heading has the same footprint, so north is unnecessary.
export function knownRay(view) {
  const {bearing,elevation}=view
  return Number.isFinite(elevation) && elevation>=5 && elevation<=90 &&
    (elevation===90 || (Number.isFinite(bearing) && bearing>=0 && bearing<=360))
}

// Ground projection of the intersection between sightline and height shell.
export function project(site, view, z) {
  if (!Number.isFinite(view.bearing) || !Number.isFinite(view.elevation) || view.elevation < 5 || z <= height(site)) return null
  const t = slant(z, height(site), view.elevation)
  const d = Math.asin(t * Math.cos(view.elevation * rad) / (R + z))
  const b = view.bearing * rad, phi = site.lat * rad
  const lat = Math.asin(clamp(Math.sin(phi) * Math.cos(d) + Math.cos(phi) * Math.sin(d) * Math.cos(b), -1, 1))
  const lon = site.lon + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(phi), Math.cos(d) - Math.sin(phi) * Math.sin(lat)) / rad
  return {lat: lat / rad, lon: az(lon), distance: R * d}
}

// Skylight alone can turn a shaded cloud pale pink or cream. A cloud in
// direct sunlight is also redder and brighter than the sky around it, and
// that contrast survives the camera's white balance and exposure. The
// weights were fitted to simulated clouds. See docs/accuracy.md.
export const sunlit = patch => contrast(patch) >= lit

// GFS supplies geopotential metres H. On the same spherical Earth used
// for the light path, geometric altitude is R H / (R - H). Leave terrain,
// station observations and already geometric profiles alone.
export function geometricProfile(profile) {
  if (profile.datum !== 'geopotential') return profile
  const radius = R * 1000
  const levels = profile.levels.map(level=>({...level,z:radius*level.z/(radius-level.z)}))
  return {...profile,levels,datum:'geometric'}
}

const usable = (time, profiles) => spatialField([...new Set(profiles)].filter(p =>
  p.at != null && Math.abs(p.at - time) < 20 * 60_000 && p.levels.length).map(geometricProfile))

// The forecast where the sightline crosses each level, lowest first. One
// column without humidity leaves it out of all of them.
export function sightline(time, site, view, profiles) {
  if (!knownRay(view)) return []
  const at = z => project(site, view, z/1000) || site
  const read = columns => [...usable(time, columns).along(at)]
  const rh = new Map(profiles.every(p => humid(p.levels)) ? read(profiles.map(p => ({...p,
    levels:p.levels.filter(l => native.has(l.p)).map(l => ({...l, cover:l.rh}))}))).map(l => [l.p, l.cover]) : [])
  return read(profiles).map(({p,z,cover}) => ({p, z:z/1000, cover, ...(rh.has(p) && {rh:rh.get(p)})}))
    .sort((a,b) => a.z - b.z)
}

// Where the underside of the lowest forecast layer probably is.
export function readLayers(time, site, view, patch, profiles) {
  const levels = sightline(time, site, view, profiles)
  const chance = forecast(levels, height(site))
  if (!chance) return {kind:'open', reason:'missing'}
  // The best estimate of the shadow edge, without the margin for aim.
  const {floor} = illumination(time, site, {...view, tiltError:0, headingError:0})
  const value = contrast(patch)
  const result = answer(shade(chance, value, floor), value, floor)
  const dry = levels.every(l => l.cover < 5 && !(l.rh >= 60))
  return result.reason === 'several' && dry ? {...result, reason:'clear'} : result
}
