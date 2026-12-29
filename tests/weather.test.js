import assert from 'node:assert/strict'
import test from 'node:test'
import { busy, getWeather, profile } from '../weather.js'

const minute = 60_000
const start = Date.parse('2026-12-27T23:00Z')
const empty = { at: null, ground: null, levels: [], stations: [] }

function model() {
  return {
    elevation: 210,
    hourly: {
      time: [start / 1000, start / 1000 + 3600, start / 1000 + 7200],
      surface_pressure: [995, 998, 994],
      cloud_cover_850hPa: [0, 80, 40],
      geopotential_height_850hPa: [1500, 1540, 1580]
    }
  }
}

function site(overrides = {}) {
  return { icaoId: 'TEST', lat: 35, lon: 135.7, elev: 10, obsTime: start / 1000,
    clouds: [{ cover: 'SCT', base: 1000 }], ...overrides }
}

function mock(t, forecast, reports) {
  const state = { time: start + 15 * minute, calls: [], checks: [] }
  t.mock.method(Date, 'now', () => state.time)
  t.mock.method(globalThis, 'fetch', async (href, options) => {
    const url = new URL(href)
    // The second forecast is optional. Tests that need it set state.check.
    if (url.searchParams.get('models') === 'ecmwf_ifs025') {
      state.checks.push(url)
      return state.check ? Response.json(state.check) : new Response(null, { status: 503 })
    }
    state.calls.push({ url, options })
    const result = url.hostname === 'api.open-meteo.com' ? forecast : reports
    if (result instanceof Error) throw result
    if (result === null) return new Response(null, { status: 204 })
    if (result instanceof Response) return result
    return Response.json(result)
  })
  return state
}

test('uses a coarse point and interpolates paired GFS height and cover above ground', async t => {
  const data = model()
  Object.assign(data.hourly, {
    cloud_cover_1000hPa: [90, 90], geopotential_height_1000hPa: [300, 300], // above surface pressure
    cloud_cover_975hPa: [90, 90], geopotential_height_975hPa: [100, 110], // below terrain
    cloud_cover_950hPa: [0, null], geopotential_height_950hPa: [500, 510],
    cloud_cover_925hPa: [101, 50], geopotential_height_925hPa: [820, 830],
    cloud_cover_900hPa: [10, 50], geopotential_height_900hPa: [1000, '1010'],
    cloud_cover_825hPa: [0, 0], geopotential_height_825hPa: [1750, 1800]
  })
  const state = mock(t, data, null)
  const { pair, ...weather } = await getWeather(37.7749, -122.4194)
  assert.deepEqual(pair.map(p => p.at), [start, start + 60 * minute])
  assert.ok(pair.every(p => !p.stations.length && p.ground === weather.ground))
  assert.deepEqual(pair.map(p => p.levels.find(l => l.p === 850).cover), [0, 80])
  assert.deepEqual(weather, { at: state.time, ground: 210, stations: [],
    levels: [{ p: 925, z: 822.5, cover: 87.5 }, { p: 850, z: 1510, cover: 20 },
      { p: 825, z: 1762.5, cover: 0 }] })
  const params = state.calls[0].url.searchParams
  assert.equal(params.get('latitude'), '37.75')
  assert.equal(params.get('longitude'), '-122.5')
  assert.equal(params.get('models'), 'gfs_global')
  assert.equal(params.get('hourly').split(',').filter(f => f.startsWith('cloud_cover_')).length, 37)
  assert.equal(params.get('start_hour'), '2026-12-27T23:00')
  assert.equal(params.get('end_hour'), '2026-12-28T01:00')
  assert.ok(state.calls.every(call => call.options.signal instanceof AbortSignal))
})

test('both source hours must clear terrain and surface pressure before live interpolation', () => {
  for (const reverse of [false, true]) {
    const data = model()
    const endpoints = (a,b) => reverse ? [b,a] : [a,b]
    Object.assign(data.hourly, {
      surface_pressure: endpoints(974,976),
      cloud_cover_975hPa: endpoints(100,0), geopotential_height_975hPa: endpoints(242,258),
      cloud_cover_950hPa: endpoints(100,0), geopotential_height_950hPa: endpoints(200,300)
    })
    const at = start + (reverse ? 15 : 45) * minute
    assert.deepEqual(profile(data,at).levels.map(l => l.p), [850])
    assert.deepEqual(profile(data,start + (reverse ? 0 : 60)*minute,true).levels.map(l => l.p),
      [975,950,850])
  }
})

test('a 101% GFS cover sample stays in the layer and saturates before interpolation', () => {
  const at = Date.parse('2026-11-15T01:00Z')
  const data = { elevation: 0, hourly: {
    time: [at / 1000, at / 1000 + 3600],
    surface_pressure: [1010, 1010],
    cloud_cover_300hPa: [90, 90], geopotential_height_300hPa: [9450, 9450],
    cloud_cover_275hPa: [99, 101], geopotential_height_275hPa: [10026.2, 10029.69],
    cloud_cover_250hPa: [80, 80], geopotential_height_250hPa: [10670, 10670]
  } }
  const result = profile(data, at + 30 * minute)
  assert.deepEqual(result.levels.map(l => l.p), [300, 275, 250])
  assert.equal(result.levels[1].cover, 99.5)
  assert.ok(Math.abs(result.levels[1].z - 10027.945) < 1e-9)
  assert.deepEqual(profile(data, at + 60 * minute, true).levels[1],
    { p: 275, z: 10029.69, cover: 100 })
  assert.equal(data.hourly.cloud_cover_275hPa[1], 101)
})

test('only numeric 101 is exempt from pressure cover range checks', () => {
  const data = model()
  for (const value of [-1, 100.5, 101.1, 102, '101', null, undefined]) {
    data.hourly.cloud_cover_850hPa = [101, value]
    assert.deepEqual(profile(data, start + 30 * minute).levels, [])
    assert.deepEqual(profile(data, start + 60 * minute, true).levels, [])
  }
})

test('METARs survive a failed forecast, retain the latest nearby report and convert AGL feet to MSL metres', async t => {
  const state = mock(t, new Response('Busy', { status: 503 }), [
    site({ icaoId: 'FAR', lat: 35.39 }),
    site({ icaoId: 'OLD', obsTime: start / 1000 - 76 * 60 }),
    site({ icaoId: 'NEW', obsTime: start / 1000 + 25 * 60 }),
    site({ icaoId: 'BAD', elev: null }),
    site({ icaoId: 'CLR' }), site({ icaoId: 'CLR', obsTime: start / 1000 + 1, clouds: [] }),
    site({ icaoId: 'NEXT', lat: 35.1 }),
    site({ obsTime: start / 1000 + 60, clouds: [
      { cover: 'BKN', base: 2000 }, { cover: 'OVX', base: 200 },
      { cover: 'SCT', base: null }, { cover: 'FEW', base: -1 }
    ] }),
    site()
  ])
  const weather = await getWeather(35, 135.7)
  assert.equal(weather.at, null)
  assert.equal(weather.ground, null)
  assert.deepEqual(weather.levels, [])
  assert.deepEqual(weather.stations.map(s => s.id), ['TEST', 'NEXT'])
  assert.deepEqual(weather.stations[0], {
    id: 'TEST', lat: 35, lon: 135.7, elevation: 10, at: start + minute,
    layers: [{ cover: 'BKN', z: 619.6 }]
  })
  assert.match(state.calls[1].options.headers['User-Agent'], /hexclouds[.]com/)
})

test('stale, non-adjacent or incomplete forecasts cannot produce a reading', async t => {
  const data = model()
  mock(t, data, new Error('offline'))
  data.hourly.time = [start / 1000 - 7200, start / 1000 - 3600]
  assert.deepEqual(await getWeather(40, 10), empty)
  data.hourly.time = [start / 1000, start / 1000 + 7200]
  assert.deepEqual(await getWeather(40, 11), empty)
  data.hourly.time = model().hourly.time
  data.hourly.surface_pressure[1] = null
  assert.deepEqual(await getWeather(40, 12), empty)
})

test('shared upstream requests reinterpolate locally, retry failures, and expire on UTC hour boundaries', async t => {
  const state = mock(t, model(), new Error('timeout'))
  const read = () => getWeather(10, 12)
  state.time = start + 55 * minute
  await Promise.all([read(), read(), read()])
  assert.equal(state.calls.length, 2)
  state.time += 2 * minute
  const result = await read()
  assert.equal(result.levels[0].cover, 76)
  assert.equal(state.calls.length, 3)
  state.time += 3 * minute
  assert.equal((await read()).levels[0].cover, 80)
  assert.equal(state.calls.length, 5)
  state.time += 15 * minute
  await read()
  assert.equal(state.calls.length, 7)
})

test('an incomplete HTTP 200 forecast gets the short failure cache, independently of stations', async t => {
  const data = model()
  data.hourly.surface_pressure[0] = null
  const state = mock(t, data, null)
  const read = () => getWeather(41, 11)
  assert.deepEqual(await read(), empty)
  data.hourly.surface_pressure[0] = 995
  state.time += minute - 1
  assert.deepEqual(await read(), empty)
  assert.equal(state.calls.length, 2)
  state.time++
  assert.equal((await read()).levels.length, 1)
  assert.equal(state.calls.length, 3)
})

test('a date-line box queries both sides and deduplicates cloud reports', async t => {
  const state = mock(t, model(), [site({ lat: 0, lon: -179.95 }), site({ lat: 0, lon: -179.95 })])
  const result = await getWeather(0, 179.8)
  assert.equal(result.stations.length, 1)
  const boxes = state.calls.slice(1).map(({ url }) => url.searchParams.get('bbox').split(',').map(Number))
  assert.deepEqual(boxes, [[-0.4, 179.35, 0.4, 180], [-0.4, -180, 0.4, -179.85]])
})

test('invalid coordinates never reach the network and cache size stays bounded', async t => {
  const state = mock(t, model(), null)
  for (const pair of [[91, 10], [20, null], [NaN, 12], [20, -181]]) {
    await assert.rejects(getWeather(...pair), RangeError)
  }
  assert.equal(state.calls.length, 0)
  for (let i = 0; i <= 32; i++) await getWeather(-30, i)
  await getWeather(-30, 0)
  assert.equal(state.calls.length, 68)
})

test('misses for many different positions are throttled by provider and recover after one minute', async t => {
  const state = mock(t, model(), null)
  state.time = start + 3 * minute
  for (let i = 0; i < 70; i++) await getWeather(-12,i)
  assert.equal(state.calls.length,120)
  assert.equal(state.checks.length,60)
  state.time += minute
  assert.equal((await getWeather(-12,69)).levels.length,1)
  assert.equal(state.calls.length,122)
})

test('every point nearest one GFS node shares a request, including across the date line', async t => {
  const state = mock(t, model(), null)
  for (const [lat, lon] of [[-20.1, 30.1], [-20, 30], [-19.9, 29.9]]) await getWeather(lat, lon)
  assert.equal(state.calls.length, 2)
  await getWeather(-40, 179.9)
  await getWeather(-40, -180)
  assert.equal(state.calls.filter(c => c.url.searchParams.get('longitude') === '-180').length, 1)
})

test('heights left out of the request are rebuilt within metres and never extrapolated', () => {
  // Real heights from the Lands End column, 0 to 14 km.
  const real = {1000:123,975:337,950:555,900:1005,850:1474,800:1967,750:2491,700:3051,675:3344,650:3648,
    600:4287,575:4624,550:4972,500:5710}
  const hourly = { time: [start / 1000], surface_pressure: [1015] }
  for (const p of Object.keys(real)) {
    hourly[`cloud_cover_${p}hPa`] = [5]
    if (p % 50 === 0) hourly[`geopotential_height_${p}hPa`] = [real[p]]
  }
  hourly.cloud_cover_475hPa = [5]
  const levels = profile({ elevation: 0, hourly }, start, true).levels
  for (const p of [975, 675, 575]) {
    assert.ok(Math.abs(levels.find(l => l.p === p).z - real[p]) < 3, String(p))
  }
  assert.equal(levels.some(l => l.p === 475), false)
})

test('a full provider queue is retried, while a spent quota pauses that provider alone', async t => {
  const state = mock(t, model(), null)
  let replies = [429, 429, 200]
  t.mock.method(globalThis, 'setTimeout', done => { queueMicrotask(done); return 0 })
  t.mock.method(console, 'warn', () => {})
  const fetch = globalThis.fetch
  const forecasts = () => state.calls.filter(c => c.url.hostname === 'api.open-meteo.com').length
  let headers = {}
  t.mock.method(globalThis, 'fetch', async (...args) => {
    const reply = await fetch(...args)
    if (!args[0].includes('gfs_global')) return reply
    const status = replies.shift()
    return status === 200 ? reply : new Response(null, { status, headers })
  })
  assert.equal((await getWeather(-51, 5)).levels.length, 1)
  assert.equal(forecasts(), 3)
  headers = { 'Retry-After': '600' }
  replies = [429, 200, 200]
  assert.deepEqual((await getWeather(-52, 5)).levels, [])
  assert.deepEqual((await getWeather(-53, 5)).levels, [])
  assert.equal(forecasts(), 4)
  state.time += 10 * minute
  assert.equal((await getWeather(-53, 5)).levels.length, 1)
  assert.equal(forecasts(), 5)
})

test('the shared edge copy answers a new Worker and never holds an incomplete reply', async t => {
  const stored = new Map()
  globalThis.caches = { default: {
    match: async url => stored.get(url)?.clone(),
    put: async (url, response) => { stored.set(url, response) }
  } }
  t.after(() => { delete globalThis.caches })
  const data = model()
  data.hourly.surface_pressure[0] = null
  const state = mock(t, data, null)
  state.time += 20 * minute // The pause from the previous test is over.
  const saved = () => [...stored.keys()].filter(url => url.includes('open-meteo'))
  await getWeather(-61, 5)
  assert.equal(saved().length, 0)
  data.hourly.surface_pressure[0] = 995
  state.time += minute
  await getWeather(-61, 5)
  assert.equal(saved().length, 1)
  assert.equal(stored.get(saved()[0]).headers.get('Cache-Control'), 'max-age=900')
  const before = state.calls.length
  const fresh = await import('../weather.js?another-worker')
  assert.equal((await fresh.getWeather(-61, 5)).levels.length, 1)
  assert.equal(state.calls.length, before)
})

test('ECMWF humidity stays at its own levels and is never required', async t => {
  const data = model()
  Object.assign(data.hourly, { surface_pressure: [1015, 1015],
    cloud_cover_800hPa: [10, 10], geopotential_height_800hPa: [2000, 2000],
    cloud_cover_675hPa: [10, 10], geopotential_height_675hPa: [3300, 3300],
    cloud_cover_550hPa: [10, 10], geopotential_height_550hPa: [5000, 5000] })
  const state = mock(t, data, null)
  state.time = start + 50 * minute // After the quota pause above.
  const time = data.hourly.time
  const damp = { time }
  for (const p of [1000,925,850,700,600,500,400,300,250,200,150]) damp[`relative_humidity_${p}hPa`] = [0, 80, 80]
  damp.relative_humidity_850hPa = [0, 104, 104]
  state.check = { hourly: damp }
  const [, second] = (await getWeather(47, 5)).pair
  const at = Object.fromEntries(second.levels.map(l => [l.p, l.rh]))
  assert.equal(at[850], 100)
  assert.equal(at[800], undefined)
  assert.deepEqual([at[675], at[550]], [undefined, undefined])
  assert.equal(state.checks[0].searchParams.get('hourly').split(',').length, 11)
  assert.equal(state.checks[0].searchParams.get('start_hour'), state.calls[0].url.searchParams.get('start_hour'))
  // One missing hour rejects the reply, so it is never cached for a day.
  state.check = { hourly: {...damp, relative_humidity_300hPa: [0, 80, null]} }
  const alone = await getWeather(48, 5)
  assert.equal(alone.levels.length, 4)
  assert.ok(alone.levels.every(l => !('rh' in l)))
})

test('no more than four forecast requests leave at once, and a daily limit pauses the host',async t=>{
  const state=mock(t,model(),null)
  state.time+=2*60*minute
  const inner=globalThis.fetch
  let active=0,most=0
  t.mock.method(globalThis,'fetch',async(...args)=>{
    if (!args[0].includes('open-meteo')) return inner(...args)
    most=Math.max(most,++active)
    await new Promise(done=>setTimeout(done,2))
    active--
    return inner(...args)
  })
  await Promise.all([10,11,12,13,14,15].map(lat=>getWeather(lat,60)))
  assert.equal(most,4)
  assert.equal(state.calls.filter(c=>c.url.hostname==='api.open-meteo.com').length,6)
  assert.equal(busy(),false)
  t.mock.method(console,'warn',()=>{})
  t.mock.method(globalThis,'fetch',async()=>Response.json(
    {error:true,reason:'Daily API request limit exceeded. Please try again tomorrow.'},{status:429}))
  await getWeather(16,60)
  assert.equal(busy(),true)
  state.time+=61*minute
  assert.equal(busy(),false)
})
