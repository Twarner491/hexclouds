// Offline weather cache only. The example itself goes through openPhoto.
// Rebuild the bracketing archive for the rounded site and the panoramic
// wedge centered on the camera's true heading. No pixel or result is saved.
import { readFileSync, writeFileSync } from 'node:fs'
import { readMetadata } from '../public/metadata.js'
import { cells } from '../public/air.js'
import { getPhotoProfiles } from '../weather.js'

const image = new URL('../public/lands-end.jpg', import.meta.url)
const site = await readMetadata(new Blob([readFileSync(image)]))
if (![site.lat, site.lon, site.time, site.bearing].every(Number.isFinite)) throw Error('Missing EXIF')
const hour = Math.floor(site.time / 3600000)*3600
const points = []
for (let elevation=30; elevation>=5; elevation-=.5) {
  for (const delta of [0,-5,5,-10,10,-15,15]) {
    for (const point of cells(site,{elevation,bearing:site.bearing+delta})) {
      if (!points.some(p=>p.lat===point.lat && p.lon===point.lon)) points.push(point)
    }
  }
}
const rows=[]
console.log('Weather cells:',points.length)
for (const {lat,lon} of points) {
  let profiles
  for (let i=0; i<4 && !profiles?.every(p=>p.levels.some(l=>l.rh!=null)); i++) {
    if (i) await new Promise(done=>setTimeout(done,5000))
    profiles=await getPhotoProfiles(lat,lon,hour).catch(()=>null)
  }
  if (!profiles) throw Error('Missing weather at '+lat+', '+lon)
  rows.push({lat,lon,hour,profiles})
}
writeFileSync(new URL('../public/offshore.js', import.meta.url),
  '// GFS and ECMWF via Open-Meteo, CC BY 4.0. See scripts/lands.js.\n'+
  'export const offshore=[\n'+rows.map(p=>JSON.stringify(p)).join(',\n')+'\n]\n')
