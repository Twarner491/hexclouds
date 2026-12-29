import { busy, getWeather, getPhotoProfiles } from '../../weather.js'

// Shared by the local Node server and the optional Pages function. The route
// accepts a coarse cell and an optional photo hour in Unix seconds.
const headers = {'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}
let active = 0
export async function weatherResponse(url, method = 'GET') {
  const fail = status => new Response(null, {status,
    headers: status > 400 && busy() ? {...headers,'Retry-After':'600'} : headers})
  if (method !== 'GET') return fail(405)
  const params = new URL(url).searchParams
  const photoHour = params.get('hour')
  if (params.size !== (photoHour === null ? 2 : 3)) return fail(400)
  if (photoHour !== null && !/^\d{10}$/.test(photoHour)) return fail(400)
  const values = ['lat','lon'].map(key => params.get(key))
  // The page asks for quarter-degree nodes. Older copies send tenths.
  if (values.some(s => !/^-?\d{1,3}(\.\d|\.25|\.75)?$/.test(s))) return fail(400)
  const [lat,lon] = values.map(Number)
  if (Math.abs(lat)>90 || Math.abs(lon)>180) return fail(400)
  // Retries hold a slot for a few seconds, and one photo can need four.
  if (active >= 48) return fail(429)
  try {
    active++
    if (photoHour !== null) {
      const hour = Number(photoHour)
      const profiles = await getPhotoProfiles(lat, lon, hour)
      if (!profiles) return fail(503)
      return Response.json({lat,lon,hour,profiles}, {headers})
    }
    const data = await getWeather(lat,lon)
    if (!data.levels.length && !data.stations.length) return fail(503)
    return Response.json({lat,lon,...data}, {headers})
  } catch (error) {
    return fail(error instanceof RangeError ? 400 : 503)
  } finally {
    active--
  }
}
export function onRequest({request}) {
  return weatherResponse(request.url, request.method)
}
