// The release contains only the app, its licenses and the approved example.
// Never pick up other photographs, test fixtures, scratch files or source notes.
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs'
const root = new URL('../public/',import.meta.url)
const out = new URL('../.local/site/',import.meta.url)
const modules = ('air almanac app archive capture clouds declination decode features finder forest heic height icons mask metadata '+
  'optics palette photo picker print sample scale settings sky spatial sunset tsheic underside vapor view weights zones').split(' ')
const assets = [
  '_headers','index.html','style.css','favicon.svg','touch.png',
  'hexclouds.png','hexclouds-x.png','hexclouds-square.png','robots.txt','sitemap.xml',
  'crimson-pro-regular.woff2','jetbrains-mono-regular.woff2',
  'crimson.txt','heic.txt','icons.txt','mono.txt','zones.txt',
  'lands-end.jpg','offshore.js','places.txt',...modules.map(name=>name+'.js')
]
mkdirSync(out,{recursive:true})
for (const file of readdirSync(out)) {
  if (!assets.includes(file)) throw new Error('Unexpected file in .local/site: '+file)
}
for (const file of assets) copyFileSync(new URL(file,root),new URL(file,out))
console.log('Prepared '+assets.length+' Hexclouds files for Cloudflare.')
