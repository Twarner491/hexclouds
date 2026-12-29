import { weatherResponse } from './functions/api/weather.js'
import { createServer as http } from 'node:http'
import { createServer as https } from 'node:https'
import { readFileSync } from 'node:fs'
import { extname } from 'node:path'

const { PORT = 4178, HOST = '127.0.0.1', CERT, KEY } = process.env
const types = { '.svg': 'image/svg+xml', '.png':'image/png', '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.txt': 'text/plain', '.xml':'application/xml' }
const server = CERT && KEY ? https({ cert: readFileSync(CERT), key: readFileSync(KEY) }) : http()
server.on('request', async (req, res) => {
  const path = (req.url.split('?')[0] || '/').replace(/^\/$/, '/index.html')
  if (path === '/api/weather') {
    const response = await weatherResponse('http://localhost' + req.url, req.method)
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(Buffer.from(await response.arrayBuffer()))
    return
  }
  const mime = types[extname(path)]
  if (mime && /^\/[a-z0-9-]+\.[a-z0-9]+$/.test(path) && ['HEAD', 'GET'].includes(req.method)) {
    try {
      const data = readFileSync(new URL('./public' + path, import.meta.url))
      res.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': 'no-cache',
        'Permissions-Policy': 'geolocation=(self), camera=(self), microphone=()',
        'Content-Security-Policy': "default-src 'self'; connect-src 'self'; img-src 'self' blob:; form-action 'none'; object-src 'none'; base-uri 'none'",
      })
      return res.end(data)
    } catch {}
  }
  res.writeHead(404).end('Not found')
})
server.listen(Number(PORT), HOST, () => {
  console.log('hexclouds.com preview at http' + (CERT && KEY ? 's' : '') + '://' + HOST + ':' + PORT)
})
