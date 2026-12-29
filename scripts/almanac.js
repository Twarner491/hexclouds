// One-time offline generator. Public reference sites only. Never sends
// photographs or asks Horizons for a visitor's time or location.
import {writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
const mode=process.argv[1]===fileURLToPath(import.meta.url) ? process.argv[2] : null
const day=86400000
const au=149597870.7
const rad=Math.PI/180
const jd=ms=>2440587.5+ms/day
async function horizons(lon,lat,km,span) {
  const args={COMMAND:'10',OBJ_DATA:'NO',EPHEM_TYPE:'OBSERVER',CENTER:'coord@399',SITE_COORD:[lon,lat,km],
    QUANTITIES:'4,20',APPARENT:'AIRLESS',EXTRA_PREC:'YES',CSV_FORMAT:'YES',CAL_FORMAT:'JD',ANG_FORMAT:'DEG',TIME_DIGITS:'FRACSEC',...span}
  const query=new URLSearchParams({format:'json'})
  for (const [key,value] of Object.entries(args)) query.set(key,"'"+value+"'")
  const response=await fetch('https://ssd.jpl.nasa.gov/api/horizons.api?'+query,{
    headers:{'User-Agent':'Hexclouds/2.0 (https://hexclouds.com/; https://theodore.net/)'},signal:AbortSignal.timeout(45000)})
  if (!response.ok) throw Error('JPL HTTP '+response.status)
  const {signature,error,result}=await response.json()
  if (error) throw Error(error.slice(0,250))
  console.log(signature)
  if (signature?.version!=='1.2' || !result?.includes('$$SOE') || !result.includes('$$EOE')) throw Error('Unexpected Horizons format')
  return result.split('$$SOE')[1].split('$$EOE')[0].trim().split('\n').map(line=>{
    const fields=line.split(',')
    const row=[0,3,4,5].map(i=>parseFloat(fields[i]))
    if(!row.every(Number.isFinite) || row[3]<.97 || row[3]>1.03) throw Error('Invalid solar sample')
    return row
  })
}
if(mode==='--table') {
  // Remove the dominant rotation before interpolating longitude, and
  // undo the reference site's parallax and rotational aberration.
  const date=Date.UTC(2020,11,30)
  const rows=await horizons(0,0,0,{START_TIME:'2020-12-30',STOP_TIME:'2027-12-31',STEP_SIZE:'1 d'})
  if(rows.length!==(Date.UTC(2027,11,31)-date)/day+1) throw Error('Missing dates')
  const table=rows.map(([t,az,el,range],i)=>{
    if (Math.abs(t-jd(date+i*day))>1e-7) throw Error('Wrong reference date')
    const x=Math.sin(el*rad)+6378.137/(range*au)
    const y=Math.cos(el*rad)*Math.sin(az*rad)-6378.137*7.292115e-5/299792.458
    const z=Math.cos(el*rad)*Math.cos(az*rad)
    const lon=(Math.atan2(y,x)/rad+360)%360-180
    const dec=Math.atan2(z,Math.hypot(x,y))/rad
    return [Math.round(lon*1e6),Math.round(dec*1e6),Math.round(range*1e5)]
  })
  const response=await fetch('https://maia.usno.navy.mil/ser7/finals2000A.data',{signal:AbortSignal.timeout(30000)})
  if (!response.ok) throw Error('Missing Earth orientation data')
  writeTable(date,table,await response.text())
} else if(['--checkpoints','--holdout'].includes(mode)) {
  const unseen=mode==='--holdout'
  const sites=unseen ? [[64.1,-21.9,25],[0,179.95,0],[-23.54,-46.6,750]] : [[37.8,-122.5,20],[35,135.7,30],[-33.9,18.4,12]]
  const years=unseen ? [2021,2023,2024] : [2022,2025,2026]
  const {sunset,approxSun}=await import('../public/sky.js')
  const samples=[]
  for (const [lat,lon,elevation] of sites) {
    const times=[]
    for(const year of years) for(let month=0;month<12;month++) {
      const noon=Date.UTC(year,month,unseen?7:15,12)-lon*240000
      times.push(Math.round(sunset(noon,{lat,lon,elevation},1,approxSun)/1000)*1000+(unseen?[7,13,17][month%3]:13)*60000)
    }
    const rows=await horizons(lon,lat,elevation/1000,{TLIST:times.map(t=>jd(t).toFixed(9)).join("' '"),TLIST_TYPE:'JD'})
    if(rows.length!==times.length) throw Error('Missing reference observations')
    rows.forEach(([t,azimuth,altitude],i)=>{
      if (Math.abs(t-jd(times[i]))>1e-7) throw Error('Unexpected time')
      samples.push({lat,lon,elevation,time:times[i],azimuth,altitude})
    })
  }
  writeFileSync(new URL(unseen?'../tests/holdout.json':'../tests/solar.json',import.meta.url),'[\n'+samples.map(s=>JSON.stringify(s)).join(',\n')+'\n]\n')
} else if(mode!==null) throw Error('Choose --table, --checkpoints or --holdout')

// USNO finals2000A columns 8-15, 19-27 and 38-46. Store polar motion
// in milliarcseconds. Future rows include the bulletin's predictions.
export function writeTable(date,table,finals) {
  const poles=new Map()
  for(const row of finals.split('\n')) {
    const t=parseFloat(row.slice(7,15))
    const x=parseFloat(row.slice(18,27)), y=parseFloat(row.slice(37,46))
    if([t,x,y].every(Number.isFinite)) poles.set(t,[Math.round(1000*x),Math.round(1000*y)])
  }
  const rows=table.map((entry,i)=>{
    const pole=poles.get(jd(date+i*day)-2400000.5)
    if(!pole || pole.some(x=>Math.abs(x)>1000)) throw Error('Missing polar motion on day '+i)
    return [...entry,...pole]
  })
  writeFileSync(new URL('../public/almanac.js',import.meta.url),
    '// NASA/JPL Horizons airless Sun and IERS/USNO polar motion at 00 UTC. See scripts/almanac.js.\n'+
    'export const epoch='+date+'\nexport const table=[\n'+rows.join(',\n')+'\n]\n')
}
