import test from 'node:test'
import assert from 'node:assert/strict'
import { declination } from '../public/declination.js'
import { resolvePhoto, photoWeather } from '../public/photo.js'

const japan = { lat: 34.99481, lon: 135.711693, elevation: 26.6, bearing: 270,
  localTime: '2025-10-28T17:17:00', time: null }
const time = Date.parse('2025-10-28T08:17:00Z')
const hour = Math.floor(time / 3_600_000) * 3600
const missing = { profiles: [], complete: false }

test('resolves local EXIF clocks using photo coordinates including quarter-hour offsets and midnight', () => {
  assert.deepEqual(resolvePhoto(japan), {...japan, time, zone: 'Asia/Tokyo', inferred: true})
  const nepal = resolvePhoto({lat: 27.7, lon: 85.32, localTime: '2024-03-01T00:01:12'})
  assert.equal(nepal.time, Date.parse('2024-02-29T18:16:12Z'))
  assert.equal(nepal.inferred, true)
})

test('fractional exposure seconds survive time zone resolution without disambiguating a DST repeat', () => {
  const localTime = japan.localTime + '.087'
  assert.equal(resolvePhoto({...japan,localTime}).time,time+87)
  assert.equal(resolvePhoto({lat:40.71,lon:-74,localTime:'2025-11-02T01:15:00.003'}).time,null)
})

test('DST, fractional transitions and a skipped calendar day must resolve to exactly one instant', () => {
  const ny = localTime => resolvePhoto({lat: 40.71, lon: -74, localTime})
  assert.equal(ny('2025-03-09T02:30:00').time, null)
  assert.equal(ny('2025-11-02T01:15:00').time, null)
  assert.equal(ny('2025-03-09T01:59:59').time, Date.parse('2025-03-09T06:59:59Z'))
  assert.equal(ny('2025-03-09T03:00:00').time, Date.parse('2025-03-09T07:00:00Z'))
  assert.equal(resolvePhoto({lat: -31.55, lon: 159.08, localTime: '2025-04-06T01:45:00'}).time, null)
  assert.equal(resolvePhoto({lat: -13.83, lon: -171.75, localTime: '2011-12-30T08:15:00'}).time, null)
})

test('explicit UTC wins, and missing or malformed tags cannot silently borrow the device time zone', () => {
  const actual = time + 3_600_321
  assert.deepEqual(resolvePhoto({...japan, time: actual}), {...japan, time: actual, zone: 'Asia/Tokyo', inferred: false})
  assert.equal(resolvePhoto({time: actual}).time, actual)
  for (const bad of [{lat: null}, {lon: 181}, {time: NaN}, {time: '123'}, {localTime: null},
    {localTime: '2025-02-29T01:00:00'}, {localTime: '2025-01-01T24:00:00'}, {localTime: '2025-10-28T17:17:00Z'}]) {
    const photo = resolvePhoto({...japan, ...bad})
    assert.equal(photo.time, null)
    assert.equal(photo.inferred, false)
  }
})

function setup(t, respond) {
  globalThis.location = {protocol: 'https:'}
  globalThis.document = {documentElement: {hasAttribute: () => false}}
  t.after(() => { delete globalThis.location; delete globalThis.document })
  t.mock.method(Date, 'now', () => time + 3_600_000)
  return t.mock.method(globalThis, 'fetch', respond)
}

function payload() {
  return {lat: 35, lon: 135.75, hour, profiles: [
    {at: hour*1000, ground: 31, stations: [], levels: [
      {p: 975, z: 410, cover: 80}, {p: 850, z: 1533, cover: 4}, {p: 350, z: 8280, cover: 0}
    ]},
    {at: (hour+3600)*1000, ground: 31, stations: [], levels: [
      {p: 850, z: 1540, cover: 4}, {p: 350, z: 8340, cover: 60}
    ]}
  ]}
}

test('only rounded location and UTC hour are sent, and pressure pairs are interpolated locally', async t => {
  const call = setup(t, async () => Response.json(payload()))
  const { signal } = new AbortController()
  const weather = await photoWeather(resolvePhoto(japan), signal)
  assert.equal(call.mock.calls.length, 1)
  const [path, options] = call.mock.calls[0].arguments
  assert.equal(path, '/api/weather?lat=35&lon=135.75&hour=' + hour)
  assert.ok(options.signal instanceof AbortSignal)
  assert.equal(signal.aborted, false)
  assert.equal(options.mode, 'same-origin')
  assert.equal(options.referrerPolicy, 'no-referrer')
  assert.deepEqual(weather, { complete: true, profiles: [{
    lat: 35, lon: 135.75, at: time, ground: 31, datum: 'geopotential', stations: [],
    levels: [{p: 850, z: 1533 + 7*17/60, cover: 4}, {p: 350, z: 8297, cover: 17}]
  }] })
})

test('offline, cancelled, missing and unsupported observations never make a request', async t => {
  const call = setup(t, async () => Response.json(payload()))
  const photo = resolvePhoto(japan)
  for (const bad of [{time: null},{lat: null},{time: Date.UTC(2020, 0, 1)},{time: time+4_000_000}]) {
    assert.deepEqual(await photoWeather({...photo, ...bad}), missing)
  }
  assert.deepEqual(await photoWeather(photo, AbortSignal.abort()), missing)
  location.protocol = 'file:'
  assert.deepEqual(await photoWeather(photo), missing)
  location.protocol = 'https:'
  document.documentElement.hasAttribute = key => key === 'data-offline'
  assert.deepEqual(await photoWeather(photo), missing)
  assert.equal(call.mock.calls.length, 0)
})

test('a live, mismatched, stale, failed or malformed result cannot supply a photo profile', async t => {
  let response
  setup(t, async () => response())
  const photo = resolvePhoto(japan)
  for (const change of [
    data => data.lon = 130,
    data => data.hour += 3600,
    data => data.profiles[1].at += 1,
    data => data.profiles[0].stations.push({id:'LIVE'}),
    data => data.profiles[1].levels = [],
    data => data.profiles[0].levels = [null],
    data => data.profiles = undefined
  ]) {
    const data = payload()
    change(data)
    response = () => Response.json(data)
    assert.deepEqual(await photoWeather(photo), missing)
  }
  response = () => new Response(null, {status: 503})
  assert.deepEqual(await photoWeather(photo), missing)
  response = () => { throw new Error('Offline') }
  assert.deepEqual(await photoWeather(photo), missing)
})

test('a magnetic heading becomes true at its place and date, or is dropped', () => {
  const photo={lat:37.8,lon:-122.5,time:Date.UTC(2026,10,15),localTime:null,bearing:350,magnetic:true}
  const {bearing,magnetic}=resolvePhoto(photo)
  assert.equal(magnetic,undefined)
  assert.ok(Math.abs(bearing-2.84)<.05)
  assert.equal(resolvePhoto({...photo,time:null}).bearing,null)
  assert.equal(resolvePhoto({...photo,magnetic:undefined}).bearing,350)
})

test('magnetic declination matches published IGRF-14 values', () => {
  // British Geological Survey calculator, sea level.
  assert.ok(Math.abs(declination(Date.UTC(2026,10,24),{lat:37.8,lon:-122.5})-12.85)<.05)
  for (const site of [{lat:90,lon:0},{lat:-90,lon:180},{lat:0,lon:-180}]) {
    assert.ok(Number.isFinite(declination(Date.UTC(2022,0,1),site)))
  }
})

test('a GPS fix from earlier in the hour gives way to the camera clock', () => {
  const photo={lat:37.8,lon:-122.5,localTime:'2026-11-14T17:18:14',clock:'gps'}
  const taken=Date.parse('2026-11-14T17:18:14-08:00')
  for (const [age,used] of [[10,0],[40,0],[0,0],[-2,-2],[60,60]]) {
    const {time,clock}=resolvePhoto({...photo,time:taken-age*60_000})
    assert.equal(time,taken-used*60_000)
    assert.equal(clock,undefined)
  }
})
