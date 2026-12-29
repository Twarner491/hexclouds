// Self-contained offline edition. Preserve module identity across imports.
import { readFileSync, writeFileSync } from 'node:fs'

const read = name => readFileSync(new URL('./public/' + name, import.meta.url))
const data = (type, bytes) => 'data:' + type + ';base64,' + bytes.toString('base64')
const script = name => read(name).toString()
  .replace("fetch('./places.txt')", () =>
    "fetch('" + data('text/plain;charset=utf-8',read('places.txt')) + "')")
  .replace("() => './heic.js'", () =>
    "() => URL.createObjectURL(new Blob(["+JSON.stringify(script('heic.js'))+"],{type:'text/javascript'}))")
  .replace(/from '(\.\/[a-z]+\.js)'/g, (_,src) =>
    "from '" + data('text/javascript',Buffer.from(script(src))) + "'")
const css = read('style.css').toString().replace(/url\(([-a-z]+\.woff2)\)/g, (_,font) =>
  'url(' + data('font/woff2',read(font)) + ')')
const licenses = ['crimson.txt','mono.txt','zones.txt','icons.txt','heic.txt'].map(name=>read(name).toString()).join('\n')
const html = read('index.html').toString()
  .replace(/  <link rel="(?:module)?preload"[^>]+>\n/g,'')
  .replace('</body>', () => '<template id="licenses">' + licenses.replaceAll('&','&amp;').replaceAll('<','&lt;') + '</template>\n</body>')
  .replace('<html lang="en">','<html lang="en" data-offline>')
  .replace('<link rel="stylesheet" href="style.css">', () => '<style>' + css + '</style>')
  .replace('<script type="module" src="app.js"></script>', () => '<script type="module">' + script('app.js') + '</script>')
  .replace('href="favicon.svg"', 'href="'+data('image/svg+xml', read('favicon.svg'))+'"')
  .replace('href="touch.png"', 'href="'+data('image/png', read('touch.png'))+'"')
  .replace('href="lands-end.jpg"', 'href="'+data('image/jpeg', read('lands-end.jpg'))+'"')
writeFileSync(new URL('./Hexclouds.html', import.meta.url), html)
console.log('Wrote Hexclouds.html')
