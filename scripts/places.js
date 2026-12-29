// Recreate with node scripts/places.js /path/to/cities15000.zip.
// Source and license are retained in the file the browser downloads.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const source = 'https://download.geonames.org/export/dump/cities15000.zip'
const raw = execFileSync('unzip', ['-p',process.argv[2],'cities15000.txt'],
  {encoding:'utf8',maxBuffer:32*1024*1024})
const cities = raw.trimEnd().split('\n').map(row=>row.split('\t'))
  .sort((a,b)=>Number(b[14])-Number(a[14]))
  .map(row=>{
    const [,name,, ,lat,lon,,,country,,state] = row
    const region=country==='US' && state ? state+', US' : country
    return [name+', '+region,lat,lon].join('\t')
  })
writeFileSync(new URL('../public/places.txt',import.meta.url),
  '# GeoNames, '+source+' • CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ • Selected fields, sorted by population\n'+cities.join('\n')+'\n')
