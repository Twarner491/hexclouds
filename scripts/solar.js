import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {sun,approxSun,shadowHeight} from '../public/sky.js'

// Compare against airless topocentric directions withheld from the daily
// table. Keep all non-solar assumptions identical across both calculations.
const observations=JSON.parse(readFileSync(new URL('../tests/solar.json',import.meta.url)))
const holdout=JSON.parse(readFileSync(new URL('../tests/holdout.json',import.meta.url)))
const stats=errors=>{
  errors.sort((a,b)=>a-b)
  return {n:errors.length,mean:errors.reduce((a,b)=>a+b,0)/errors.length,
    p95:errors[Math.ceil(errors.length*.95)-1],max:errors.at(-1)}
}
export function benchmark(solar=sun,unseen=false) {
  const altitude=[],azimuth=[],floor=[]
  for(const row of unseen ? holdout : observations) {
    const p=solar(row.time,row)
    altitude.push(Math.abs(row.altitude-p.altitude)*3600)
    azimuth.push(Math.abs(row.azimuth-p.azimuth)*3600)
    for(const angle of [5,10,15,30,60,90]) for(const delta of [0,45,90,135,180]) {
      if(angle===90 && delta!==0) continue
      const boundary=s=>shadowHeight(-s.altitude-50/60,angle,row.azimuth+delta-s.azimuth,row.elevation)
      const exact=boundary(row)
      if(exact>20) continue
      floor.push(1000*Math.abs(exact-boundary(p)))
    }
  }
  return {altitudeArcsec:stats(altitude),azimuthArcsec:stats(azimuth),shadowMeters:stats(floor)}
}
if(process.argv[1]===fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify({usno:benchmark(approxSun),daily:benchmark(),testUSNO:benchmark(approxSun,true),testDaily:benchmark(sun,true)},null,2))
}
