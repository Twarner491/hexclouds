import { weatherResponse } from './functions/api/weather.js'

const privateHeaders = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }
// One household or server usually holds a whole IPv6 /64.
function network(ip) {
  if (!ip.includes(':')) return ip
  const [head, tail] = ip.split('::').map(s => s.split(':').filter(Boolean))
  if (tail) head.push(...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail)
  return head.slice(0, 4).join(':')
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    const { pathname } = url
    if (url.hostname === 'www.hexclouds.com' ||
        (url.hostname === 'hexclouds.com' && url.protocol !== 'https:')) {
      url.protocol = 'https:'
      url.hostname = 'hexclouds.com'
      return Response.redirect(url.href, 308)
    }
    if (pathname === '/api/weather') {
      if (request.headers.get('Sec-Fetch-Site') === 'cross-site') {
        return new Response(null, {status:403, headers:privateHeaders})
      }
      // Only the edge limiter sees the client IP. The weather providers
      // receive a fresh request with coarse coordinates, no client headers.
      const key = network(request.headers.get('CF-Connecting-IP') || 'unknown')
      if (!(await env.WEATHER_LIMIT.limit({key})).success) {
        return new Response(null, {status:429, headers:{...privateHeaders,'Retry-After':'60'}})
      }
      // Visitors share upstream requests. Finish this one even if its
      // visitor closes the page, or the others would wait on it forever.
      const reply = weatherResponse(request.url, request.method)
      ctx.waitUntil(reply)
      return reply
    }
    if (pathname.startsWith('/api/')) return new Response(null, {status:404, headers:privateHeaders})
    return env.ASSETS.fetch(request)
  }
}
