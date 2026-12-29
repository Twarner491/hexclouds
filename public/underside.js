// The likely height of the underside of the lowest forecast cloud layer,
// the part a person sees from below. Every height is km above sea level.
// It is one probability over height. The forecast sets it, and the patch's
// contrast with the sky then shifts it. See docs/accuracy.md.
import { layers, colors } from './weights.js'

// ECMWF's own pressure levels. Its humidity counts only when a column has all
// of them, so a gap never gets filled in.
export const native = new Set([1000,925,850,700,600,500,400,300,250,200,150])
export const humid = levels => levels.every(l => !native.has(l.p) || Number.isFinite(l.rh))

const step = .25, fine = .125, top = 16
const logistic = x => 1 / (1 + Math.exp(-x))
const dot = (w, x) => x.reduce((sum, v, i) => sum + w[i] * v, 0)
const over = (x, start) => Math.max(0, x - start)
const mix = (a, b, f) => a + (b - a) * f

// One forecast field every 250 m. The ends hold their last value.
function curve(levels, key) {
  const known = levels.filter(l => Number.isFinite(l[key]))
  if (known.length < 4) return null
  let i = 1
  return Array.from({length: top / step + 1}, (_, k) => {
    const z = k * step
    if (z <= known[0].z) return known[0][key]
    if (z >= known.at(-1).z) return known.at(-1)[key]
    while (known[i].z < z) i++
    const a = known[i-1], b = known[i]
    return mix(a[key], b[key], (z - a.z) / (b.z - a.z))
  })
}

function at(field, z) {
  const x = Math.max(0, Math.min(top, z)) / step
  const i = Math.min(field.length - 2, Math.floor(x))
  return mix(field[i], field[i+1], x - i)
}
const mean = (field, a, b) =>
  [.125,.375,.625,.875].reduce((sum, f) => sum + at(field, mix(a, b, f)), 0) / 4

function features(cover, rh, z) {
  const c = at(cover, z)
  const x = [1, z/5, over(z,2.5)/3, over(z,8)/3, over(z,12)/3, c/50,
    mean(cover, z-1.5, z)/50, mean(cover, z, z+1.5)/50, Math.min(1, c/15), over(c,50)/50]
  if (!rh) return x
  const h = at(rh, z)
  return [...x, h/50, at(rh, z-.6)/50, at(rh, z+.6)/50, mean(rh, z-2.5, z-.6)/50,
    mean(rh, z+.6, z+2.5)/50, over(h,60)/20, over(h,80)/10, over(h,60)*z/200]
}

// Climb from the ground. Each step has one chance that the first layer
// begins there and another that it ends. `clear` is what's left for no cloud.
// Light from an underside comes from its lowest few hundred metres.
export function forecast(levels, ground) {
  const cover = curve(levels, 'cover'), rh = curve(levels, 'rh')
  if (!cover) return null
  const w = rh ? layers.both : layers.gfs
  const steps = Math.round((top - ground) / step)
  const p = new Float64Array(Math.ceil((top - ground) / fine) + 1)
  const rows = Array.from({length: steps}, (_, i) => features(cover, rh, ground + (i+.5)*step))
  const ends = rows.map(x => dot(w.ends, x)), n = rows[0].length
  let clear = 1
  for (let i = 0; i < steps; i++) {
    let inside = clear * logistic(i ? dot(w.begins, rows[i]) : dot(w.ground, features(cover, rh, ground)))
    const base = i ? ground + (i+.5)*step : ground
    clear -= inside
    for (let j = i; j < steps && inside > 1e-6; j++) {
      const z = ground + (j+.5)*step
      const ended = inside * (j === steps-1 ? 1 :
        logistic(ends[j] + w.ends[n]*Math.exp(-(z-base)/.4) + w.ends[n+1]*(z-base)/4))
      inside -= ended
      const middle = (z + (i === j ? step/4 : 0) - base) / 2
      for (const depth of [.05,.15,.3,.6]) {
        const k = Math.min(p.length-2, Math.floor((base + Math.min(middle, depth) - ground) / fine))
        p[k] += ended/8
        p[k+1] += ended/16
        p[Math.max(0, k-1)] += ended/16
      }
    }
  }
  return {...scaled({p, ground}), clear}
}

function scaled(P, likelihood = () => 1) {
  const p = Array.from(P.p, (v, i) => v * likelihood(P.ground + (i+.5)*fine))
  const total = p.reduce((a, b) => a + b, 0)
  return total > 0 ? {...P, p:p.map(v => v / total)} : P
}

// How much redder and brighter a patch is than the sky around it. White
// balance and exposure cancel, because both went through the same camera.
export function contrast({linear, surround}) {
  const [r,g,b] = linear.map((x, i) => Math.log((x+.001) / (surround[i]+.001)))
  return r - b + 1.1*g
}
export const lit = .78

// The chance of seeing this contrast on a cloud `km` above the shadow edge.
function likeness(value, km) {
  const {contrasts, above, chance} = colors
  const place = (list, x) => {
    const v = Math.max(list[0], Math.min(list.at(-1), x))
    const i = Math.max(1, list.findIndex(y => y >= v))
    return [i, (v - list[i-1]) / (list[i] - list[i-1])]
  }
  const [k, f] = place(contrasts, value), [i, g] = place(above, km)
  const log = (row, column) => Math.log(chance[row][column])
  return Math.exp(mix(mix(log(i-1,k-1), log(i-1,k), f), mix(log(i,k-1), log(i,k), f), g))
}

// The color table comes from simulated clouds, so a dull patch counts for
// half. As a patch starts to look sunlit it counts in full, and heights
// inside Earth's shadow fade to a 20th.
export function shade(P, value, edge) {
  const sure = Math.max(0, Math.min(1, (value - .5) / .5))
  return scaled(P, z => likeness(value, z-edge) ** (.5 + sure/2) *
    (.05 + .95*logistic((z-edge)/.35)) ** sure)
}

function quantile({p, ground}, share) {
  let sum = 0, i = 0
  while (i < p.length-1 && sum + p[i] < share) sum += p[i++]
  return ground + fine*(i + (share-sum)/p[i])
}

// The shortest interval that holds this share of the probability.
export function shortest({p, ground}, share) {
  const sums = [0]
  for (const v of p) sums.push(sums.at(-1) + v)
  let best = [0, p.length]
  for (let a = 0, b = 0; a < p.length; a++) {
    while (b < p.length && sums[b] - sums[a] < share) b++
    const extra = sums[b] - sums[a] - share
    if (extra < -1e-9) break
    const end = b - Math.min(1, extra / (p[b-1] || 1))
    if (end - a < best[1] - best[0]) best = [a, end]
  }
  return {lo:ground + fine*best[0], hi:ground + fine*best[1]}
}

// `range` is up to 4 km wide and holds about 3 times in 4. `likely` is one
// band that holds about half the time. Anything vaguer is no answer.
export function answer(P, value, edge) {
  if (P.clear > .5) return {kind:'open', reason:'clear'}
  const wide = shortest(P, .8), band = shortest(P, .5)
  const kind = wide.hi - wide.lo <= 4 ? 'range' : band.hi - band.lo <= 2.5 ? 'likely' : null
  if (!kind) return {kind:'open', reason:'several'}
  const found = kind === 'range' ? {...wide, estimate:quantile(P,.5)} : {...band, estimate:null}
  // ECMWF's humidity stops near 14 km, and so did the balloons used here.
  if (found.hi > 14) return {kind:'open', reason:'high'}
  // A cloud in direct sunlight can't sit wholly in Earth's shadow.
  if (value >= lit && found.hi < edge) return {kind:'open', reason:'shaded'}
  if (kind === 'likely') {
    // shortest() starts on a bin boundary. Halfway through the probability
    // in its 50% band is 25% of the total mass past that boundary. Keep this
    // conditional estimate separate from the full distribution's median.
    const start = Math.round((band.lo - P.ground) / fine)
    const below = P.p.slice(0,start).reduce((a,b)=>a+b,0)
    found.bandMedian = quantile(P,below+.25)
  }
  return {kind, ...found}
}
