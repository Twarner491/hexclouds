// Heights are km above sea level. Subtracting Earth's radius can leave
// floating-point noise even at an exact metre. Snap only that tiny residue.
function metres(km) {
  const value = km * 1000
  const nearest = Math.round(value)
  return Math.abs(value - nearest) < 1e-8 ? nearest : value
}

const grouped = new Intl.NumberFormat('en-US').format
const step = 100
const down = km => Math.floor(metres(km) / step) * step
const up = km => Math.ceil(metres(km) / step) * step

export function floorText(z, ground = 0) {
  const lo = down(z)
  // Right at sunset the shadow is still at the camera.
  if (z - ground < .1 || lo < 100) return { text: 'Near sunset', lo: null, hi: null }
  return { text: 'Above ' + grouped(lo) + 'm', lo:lo/1000, hi: null }
}

export function bandText(lower, upper) {
  const lo = down(lower), hi = up(upper)
  return { text: grouped(lo) + ' - ' + grouped(hi) + 'm', lo:lo/1000, hi:hi/1000 }
}

// Finer steps than 100 m would only suggest precision that isn't there. Keep
// the unrounded estimate for the ruler, and never round out of the range.
export function heightText({lo, hi, estimate, bandMedian}) {
  const band = bandText(lo, hi)
  estimate ??= bandMedian
  if (estimate == null) return { ...band, range: band.text, estimate: null }
  const label = Math.max(band.lo * 1000, Math.min(band.hi * 1000, Math.round(metres(estimate) / step) * step))
  return { ...band, text: '≈ ' + grouped(label) + 'm', range: band.text, estimate }
}

export function scaleTop(highest) {
  return Number.isFinite(highest) ? Math.max(12, Math.ceil(highest / 6) * 6) : 12
}
