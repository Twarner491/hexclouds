import assert from 'node:assert/strict'
import test from 'node:test'
import { orientation, shadowHeight, sun, sunset, sunsetAngle } from '../public/sky.js'
import { illumination, limbOffset } from '../public/optics.js'

const minute = 60_000
const rad = Math.PI / 180
const sea = { lat: 0, lon: 0 }
const zenith = { elevation: 90, bearing: 0 }
const noon = Date.parse('2026-03-20T12:00:00Z')

function near(actual, expected, tolerance = 1e-8) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `Expected ${expected} ± ${tolerance}, got ${actual}`)
}

function noReading(time, location, state, view = zenith) {
  const reading = illumination(time, location, view)
  assert.equal(reading.state, state)
  assert.equal(reading.floor, undefined)
}

test('near the equinox the Sun rises east and sets west at the equator', () => {
  const morning = sun(noon - 360 * minute, sea)
  const evening = sun(noon + 360 * minute, sea)
  near(morning.azimuth, 90, 0.2)
  near(evening.azimuth, 270, 0.2)
  near(morning.altitude, 0, 2)
  near(evening.altitude, 0, 2)
  near(sun(noon, sea).altitude, 90, 2)
})

test('solstice noon heights reflect the changing declination in both hemispheres', () => {
  for (const lat of [40, -40]) {
    for (const [month, declination] of [[5, 23.44], [11, -23.44]]) {
      const position = sun(Date.UTC(2026, month, 21, 12), { lat, lon: 0 })
      near(position.altitude, 90 - Math.abs(lat - declination), 0.05)
    }
  }
})

test('the sunset gate opens at the descending horizon crossing', () => {
  const set = sunset(noon, sea)
  near(set, noon + 371 * minute, minute)
  near(sunsetAngle(sea), -50 / 60)
  assert.ok(sun(set - 1, sea).altitude > sunsetAngle(sea))
  assert.ok(sun(set, sea).altitude <= sunsetAngle(sea))
  noReading(set - 1, sea, 'day')
  const initial = illumination(set, sea, zenith)
  assert.equal(initial.state, 'dusk')
  near(initial.floor, 0)
  const later = illumination(set + 10 * minute, sea, zenith)
  near(later.floor, 6371 * (1 / Math.cos((-later.solar.altitude - limbOffset(later.floor)) * rad) - 1), .001)
  noReading(set + 10 * minute, sea, 'low', { ...zenith, elevation: 4.99 })
})

test('late twilight keeps its limit, and the cutoff is higher in the tropics', () => {
  const at = (minutes, location) => illumination(sunset(noon, location) + minutes * minute, location, zenith)
  assert.equal(at(15, sea).state, 'dusk')
  const late = at(20, sea)
  assert.equal(late.state, 'late')
  assert.ok(late.floor > 15 && late.solar.altitude > -6)
  noReading(sunset(noon, sea) + 21 * minute, sea, 'night')
  const north = {lat:40, lon:0}
  let minutes = 10
  while (at(minutes, north).state === 'dusk') minutes += .25
  near(at(minutes, north).floor, 12, .3)
})

test('morning twilight works like the evening', () => {
  const dawn = noon - 366 * minute
  const reading = illumination(dawn, sea, zenith)
  assert.equal(reading.state, 'dusk')
  assert.equal(reading.rising, true)
  assert.equal(illumination(sunset(noon, sea) + 5 * minute, sea, zenith).rising, false)
})

test('a mountain camera starts at its own height', () => {
  const mountain = { ...sea, elevation: 1000 }
  const set = sunset(noon, mountain)
  near(set - sunset(noon, sea), 4 * minute, 10_000)
  noReading(sunset(noon, sea) - minute, mountain, 'day')
  near(illumination(sunset(noon, sea) + 1000, mountain, zenith).floor, 1, 1e-5)
  near(sunsetAngle({ ...sea, elevation: -100 }), sunsetAngle(sea))
})

test('local evening can fall on the following UTC day', () => {
  const sf = { lat: 37.775, lon: -122.419 }
  const set = sunset(Date.parse('2026-06-21T19:00:00Z'), sf)
  near(set, Date.parse('2026-06-22T03:35:00Z'), 2 * minute)
  assert.equal(sunset(set + 15 * minute, sf, -1), set)
  assert.equal(illumination(set + 15 * minute, sf, zenith).state, 'dusk')
})

test('the two sides of the date line agree on the same sunset instant', () => {
  const start = Date.parse('2026-03-19T23:00:00Z')
  const east = { lat: 0, lon: 180 }
  const west = { lat: 0, lon: -180 }
  const set = sunset(start, east)
  near(set, Date.parse('2026-03-20T06:11:00Z'), minute)
  assert.equal(sunset(start, west), set)
  const time = set + 5 * minute
  const reading = illumination(time, east, zenith)
  assert.equal(reading.state, 'dusk')
  near(reading.floor, illumination(time, west, zenith).floor)
})

test('polar twilight without a sunset still counts, and there is no sunset to show', () => {
  const arctic = { lat: 68, lon: 0 }
  for (const [date, phase] of [['2026-06-21T00:00Z', 'day'], ['2026-12-21T13:00Z', 'dusk']]) {
    const time = Date.parse(date)
    near(sun(time, arctic).altitude, phase === 'day' ? 1.44 : -2.15, 0.1)
    assert.equal(sunset(time, arctic), null)
    assert.equal(sunset(time, arctic, -1), null)
    assert.equal(illumination(time, arctic, zenith).state, phase)
  }
})

test('vertical ray height follows the tangent triangle and is independent of heading', () => {
  for (const d of [0.01, 1, 2, 3, 4]) {
    const height = 6371 * (1 / Math.cos(d * rad) - 1)
    near(shadowHeight(d, 90, 0), height)
    near(shadowHeight(d, 90, 225), height)
  }
  near(shadowHeight(0, 45, 10), 0)
  near(shadowHeight(0.5, 45, 10, 1000), 1)
})

test('at low angles the boundary is lower looking toward the Sun and higher opposite', () => {
  // In the solar vertical plane the tangent line gives a direct 2D solution.
  const d = 2 * rad
  const e = 15 * rad
  for (const [heading, angle] of [[0, e + d], [180, e - d]]) {
    const distance = 6371 * (1 - Math.cos(d)) / Math.sin(angle)
    const radius = Math.hypot(6371 + distance * Math.sin(e), distance * Math.cos(e))
    near(shadowHeight(2, 15, heading), radius - 6371)
  }
  near(shadowHeight(2, 15, -55), shadowHeight(2, 15, 55))
  assert.ok(shadowHeight(5, 5, 180) > 20) // Parallel rays cannot give a cloud reading
})

test('camera axes reflect device tilt, north, roll and front/back reversal', () => {
  const event = { absolute: true, alpha: 45, beta: 120, gamma: 0 }
  const rear = orientation(event)
  const front = orientation(event, true)
  near(rear.elevation, 30)
  near(rear.bearing, 315)
  near(front.elevation, -30)
  near(front.bearing, 135)
  const rolled = orientation({ ...event, beta: 90, gamma: -60 })
  near(rolled.elevation, 0)
  near(rolled.bearing, 15)
})

test('relative orientation gives only tilt and missing tilt is not a zero reading', () => {
  const event = { alpha: 270, beta: 150, gamma: 0 }
  near(orientation(event).elevation, 60)
  assert.equal(orientation(event).bearing, null)
  assert.equal(orientation({ ...event, absolute: true, alpha: null }).bearing, null)
  assert.equal(orientation({ ...event, beta: null }), null)
  assert.equal(orientation({ ...event, gamma: NaN }), null)
})

test('a short midsummer dip below the polar horizon counts as sunset', () => {
  const start = Date.parse('2026-06-21T00:00Z')
  const coast = { lat: 65.731, lon: 0 }
  const set = sunset(start, coast)
  near(set, start + 5000, 1000)
  assert.equal(sunset(start + minute, coast, -1), set)
})
