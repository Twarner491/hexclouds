import assert from 'node:assert/strict'
import test from 'node:test'
import { weatherResponse } from '../functions/api/weather.js'

const kyoto = Date.parse('2025-10-28T08:00Z') / 1000
const recent = Date.parse('2026-12-27T23:00Z') / 1000
const endpoint = 'https://example.org/api/weather?'
const get = (hour, lat = 35) => weatherResponse(endpoint + `lat=${lat}&lon=135.7&hour=${hour}`)

function model(hour) {
  return {
    elevation: 31,
    hourly: {
      time: [hour, hour + 3600],
      surface_pressure: [1020.1, 1021.1],
      cloud_cover_850hPa: [4, 4],
      geopotential_height_850hPa: [1533, 1540],
      cloud_cover_350hPa: [9, 11],
      geopotential_height_350hPa: [8280, 8300]
    }
  }
}

function mock(t, respond) {
  t.mock.method(Date, 'now', () => (recent + 900) * 1000)
  const calls = []
  t.mock.method(globalThis, 'fetch', async (href, options) => {
    const url = new URL(href)
    // The second forecast is optional, and has its own test.
    if (url.searchParams.get('models') === 'ecmwf_ifs025') return new Response(null, { status: 503 })
    calls.push({ url, options })
    return respond(url)
  })
  return calls
}

test('Kyoto photo gets two exact UTC GFS profiles in one shared request and no airport observations', async t => {
  const calls = mock(t, () => Response.json(model(kyoto)))
  const [first, second] = await Promise.all([get(kyoto), get(kyoto)])
  assert.equal(first.status, 200)
  assert.match(first.headers.get('Cache-Control'), /no-store/)
  const data = await first.json()
  assert.deepEqual(await second.json(), data)
  assert.deepEqual(data, {
    lat: 35, lon: 135.7, hour: kyoto,
    profiles: [
      { at: kyoto * 1000, ground: 31, stations: [],
        levels: [{ p: 850, z: 1533, cover: 4 }, { p: 350, z: 8280, cover: 9 }] },
      { at: (kyoto + 3600) * 1000, ground: 31, stations: [],
        levels: [{ p: 850, z: 1540, cover: 4 }, { p: 350, z: 8300, cover: 11 }] }
    ]
  })
  assert.equal(calls.length, 1)
  const [{url, options}] = calls
  assert.equal(url.origin + url.pathname, 'https://historical-forecast-api.open-meteo.com/v1/forecast')
  assert.equal(url.searchParams.get('start_hour'), '2025-10-28T08:00')
  assert.equal(url.searchParams.get('end_hour'), '2025-10-28T09:00')
  assert.equal(url.searchParams.get('models'), 'gfs_global')
  assert.equal(url.searchParams.get('timezone'), 'GMT')
  assert.equal(url.searchParams.get('timeformat'), 'unixtime')
  assert.equal(url.searchParams.has('past_hours'), false)
  assert.ok(options.signal instanceof AbortSignal)
  assert.equal(options.redirect, 'manual')
})

test('an upstream redirect cannot change the destination of a weather query', async t=>{
  const calls=mock(t,()=>Response.redirect('https://example.invalid/weather',307))
  const result=await get(kyoto,20)
  assert.equal(result.status,503)
  assert.equal(calls.length,1)
  assert.equal(calls[0].options.redirect,'manual')
})

test('photo hours cross UTC days and years, and recent photos use the operational GFS endpoint', async t => {
  const calls = mock(t, url => Response.json(model(Date.parse(url.searchParams.get('start_hour') + 'Z') / 1000)))
  for (const hour of [Date.parse('2024-12-31T23:00Z') / 1000, recent, recent - 86400]) {
    const response = await get(hour)
    assert.equal(response.status, 200)
    const {profiles} = await response.json()
    assert.equal(profiles[1].at, (hour + 3600) * 1000)
  }
  assert.equal(calls.length, 3)
  assert.equal(calls[0].url.searchParams.get('end_hour'), '2025-01-01T00:00')
  assert.equal(calls[1].url.searchParams.get('end_hour'), '2026-12-28T00:00')
  assert.equal(calls[1].url.hostname, 'api.open-meteo.com')
  assert.equal(calls[2].url.hostname, 'api.open-meteo.com')
})

test('rejects unsupported dates, precise timestamps, extra parameters and duplicates before any fetch', async t => {
  const earliest = Date.parse('2021-03-23T00:00Z') / 1000
  const calls = mock(t, () => Response.json(model(earliest)))
  for (const invalid of ['', '0', 'undefined', '2025-10-28', kyoto + 1, kyoto * 1000, kyoto + '.0',
    earliest - 3600, recent + 3600, kyoto + '&hour=' + kyoto, kyoto + '&time=1', kyoto + '&lat=2']) {
    assert.equal((await get(invalid)).status, 400)
  }
  assert.equal((await get(kyoto, 34.99)).status, 400)
  assert.equal((await weatherResponse(endpoint + 'lat=35&hour=' + kyoto)).status, 400)
  assert.equal(calls.length, 0)
  assert.equal((await get(earliest)).status, 200)
})

test('missing, unrelated or disjoint profiles fail closed without falling back to live weather', async t => {
  const calls = mock(t, url => {
    const data = model(kyoto)
    switch (url.searchParams.get('latitude')) {
      case '31': data.hourly.time[1] += 3600; break
      case '32': data.hourly.surface_pressure[0] = null; break
      case '33': data.hourly.cloud_cover_350hPa[0] = null; data.hourly.cloud_cover_850hPa[1] = null; break
      case '34': return new Response(null, { status: 503 })
    }
    return Response.json(data)
  })
  for (const lat of [31, 32, 33, 34]) assert.equal((await get(kyoto, lat)).status, 503)
  assert.equal(calls.length, 4)
  assert.ok(calls.every(call => call.url.hostname === 'historical-forecast-api.open-meteo.com'))
})

test('a missing second archive hour is retried after a minute', async t => {
  const data = model(kyoto)
  data.hourly.time.pop()
  const calls = mock(t, () => Response.json(data))
  assert.equal((await get(kyoto, 38)).status, 503)
  data.hourly.time.push(kyoto + 3600)
  assert.equal((await get(kyoto, 38)).status, 503)
  Date.now.mock.mockImplementation(() => (recent + 960) * 1000)
  assert.equal((await get(kyoto, 38)).status, 200)
  assert.equal(calls.length, 2)
})
