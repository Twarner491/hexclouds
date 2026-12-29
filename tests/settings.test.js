import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {editPhoto,fields,coordinates} from '../public/settings.js'
import {resolvePhoto} from '../public/photo.js'
import {readMetadata} from '../public/metadata.js'
import {photoView} from '../public/view.js'
import {illumination} from '../public/optics.js'
import {PhotoArchive} from '../public/archive.js'
import {candidates,chooseColors,fanIndex} from '../public/palette.js'
import {coverage} from '../public/mask.js'

const here={lat:37.8,lon:-122.5}
const tags=await readMetadata(new Blob([readFileSync(new URL('../public/lands-end.jpg',import.meta.url))]))
const full=raw=>({...resolvePhoto(raw),width:916,height:1104})
const saved=full(tags)
const draft=fields(saved)
const edit=(raw,changes,where=here)=>editPhoto(raw,full(raw),{...fields(full(raw)),...changes},where)

test('city input accepts signed coordinates including zero and rejects incomplete or impossible pairs',()=>{
  for(const str of ['37.8, -122.5','37.8° −122.5°','37.8;-122.5'])assert.deepEqual(coordinates(str),here)
  assert.deepEqual(coordinates('0 0'),{lat:0,lon:0})
  for(const str of ['',',','1','1,','3, 9, 13','90.4,42','lat, lon','32 -181','NaN,0','5e2 5'])assert.equal(coordinates(str),null)
})

test('opening and applying without edits preserves exact EXIF and camera precision',()=>{
  const raw={...tags,time:tags.time+419,bearing:245.6179234,magnetic:true,accuracy:31}
  assert.deepEqual(edit(raw,{}),raw)
  assert.equal(draft.day,'2026-11-14')
  assert.equal(draft.clock,'17:18:14')
  assert.equal(draft.place,'37.8, -122.5')
  assert.equal(fields(full({})).clock,'')
})

test('a scan recovers solar time, while the original uses its own camera metadata for forecast columns',()=>{
  const original=Object.freeze({})
  const scan=full(edit(original,draft))
  assert.equal(scan.time,saved.time)
  assert.equal(scan.zone,saved.zone)
  const view=info=>photoView({...info,horizon:{y:.92,slope:-.01}},550,371)
  assert.equal(view(scan),null)
  assert.equal(scan.bearing,undefined)
  const adjusted=full(edit(tags,draft))
  assert.deepEqual(view(adjusted),view(saved))
  const archive=new PhotoArchive(adjusted,()=>assert.fail('unexpected network'))
  const profiles=archive.cached(view(adjusted))
  assert.ok(profiles?.length>0)
  assert.equal(archive.key,'')
  assert.equal(archive.timer,undefined)
  archive.close()
})

test('time and location corrections recompute the solar state without mutating metadata',()=>{
  const noon=full(edit(tags,{clock:'12:00'}))
  assert.equal(illumination(noon.time,noon,{}).state,'day')
  assert.equal(illumination(saved.time,saved,{}).state,'dusk')
  const newYork=full(edit(tags,{}, {lat:40.7128,lon:-74.006,city:'New York, NY, US'}))
  assert.equal(newYork.time,Date.parse('2026-11-14T17:18:14-05:00'))
  assert.equal(newYork.elevation,null)
  assert.equal(newYork.city,'New York, NY, US')
  assert.equal(saved.elevation,20)
  assert.equal(full(edit({}, {...draft,day:'1992-11-14'})).time,Date.parse('1992-11-14T17:18:14-08:00'))
})

test('adding a location to a UTC-only timestamp updates the displayed day and preserves the instant',()=>{
  const raw={time:Date.parse('2026-11-15T01:18:14.181Z')}
  const current=full(raw)
  assert.equal(fields(current).day,'2026-11-15')
  const local=fields(current,here)
  assert.equal(local.day,'2026-11-14')
  assert.equal(local.clock,'17:18:14')
  assert.equal(editPhoto(raw,current,local,here).time,raw.time)
  const changed=editPhoto(raw,current,{...local,clock:'17:20'},here)
  assert.equal(full(changed).time,Date.parse('2026-11-15T01:20:00Z'))
})

test('missing, invalid and ambiguous local times are not silently guessed',()=>{
  for(const [which,value] of [['place',null],['day',''],['clock','']]) {
    assert.throws(()=>edit(tags,{[which]:value},which==='place'?null:here),e=>e.field===which)
  }
  for(const [day,clock] of [['2026-03-08','02:35'],['2026-11-01','01:17']]){
    assert.throws(()=>edit(tags,{day,clock}),e=>e.field==='clock')
  }
})

test('only place, date and time can be edited, leaving existing camera metadata intact',()=>{
  assert.deepEqual(Object.keys(draft),['place','day','clock'])
  const edited=edit(tags,{pitch:'18',bearing:'280',lens:'30',elevation:'10',clock:'17:20'})
  for(const key of ['pitch','bearing','focal35','elevation'])assert.equal(edited[key],tags[key])
  assert.equal(edited.localTime,'2026-11-14T17:20:00')
})

test('palette spans the entire mask and only reports colors that were sampled',()=>{
  const w=64,h=80,mask=new Uint8Array(w*h).fill(1)
  mask.fill(0,30*w,48*w)
  const points=candidates({w,h,mask,field:coverage({w,h,mask}),scores:new Float32Array(w*h).fill(1)})
  assert.ok(points.some(p=>p.v<.1) && points.some(p=>p.v>.9))
  assert.ok(points.every(p=>p.v<.4||p.v>.58))
  const rows=Array.from({length:9},(_,i)=>({rgb:[130+i*5,130,90],hex:String(i),score:1,
    height:{lo:i+1,hi:i+1.5},v:i/9}))
  const palette=chooseColors([...rows,...rows])
  assert.equal(palette.length,5)
  assert.equal(new Set(palette.map(p=>p.hex)).size,5)
  assert.ok(palette.every((p,i)=>rows.includes(p) && (!i||p.height.hi<palette[i-1].height.hi)))
  const fallback=chooseColors(rows.map(p=>({...p,height:null})))
  assert.equal(fallback.length,5)
  assert.ok(fallback.every(p=>p.height==null))
  assert.equal(chooseColors([rows[0],rows[0]]).length,1)
})

test('the current swatch counts toward five unique colors and stays first as the picker moves',()=>{
  const samples=Array.from({length:8},(_,i)=>({
    hex:'#00'+String(i).repeat(4),rgb:[0,i*17,i*17],score:.8,v:i/8
  }))
  for(const color of samples){
    const selected={rgb:color.rgb,hex:color.hex}
    const colors=chooseColors(samples,selected)
    assert.equal(colors.length,5)
    assert.equal(colors[0],selected)
    assert.equal(new Set(colors.map(c=>c.hex)).size,5)
    assert.deepEqual(chooseColors([color],selected),[selected])
    assert.ok(colors.slice(1).every(c=>samples.includes(c)))
  }
})

test('overlapping bands can yield distinct swatches without inventing new heights',()=>{
  const samples=[6.2,6.2,6.3,6.4,6.5,6.6,6.2].map((estimate,i)=>({
    hex:'#'+(30+i*30).toString(16).repeat(3),rgb:Array(3).fill(30+i*30),v:i/7,score:1,
    height:{lo:5.6,hi:7.3,estimate,text:'≈ '+estimate*1000+'m'}
  }))
  const picked=chooseColors(samples,samples[0])
  assert.deepEqual(picked.map(p=>p.height.estimate),[6.2,6.6,6.5,6.4,6.3])
  for(const p of samples)p.height=samples[0].height
  assert.deepEqual(chooseColors(samples).map(p=>p.height.estimate),Array(5).fill(6.2))
})

test('a straight sweep down the preview reaches all four colors even as each tile lifts',()=>{
  for(const [radius,tile] of [[63,16],[76,20]]){
    const at=(down,dx=0,count=4)=>fanIndex(dx,down,radius,tile,count)
    assert.equal(at(0),-1)
    const sweep=Array.from({length:tile*4},(_,y)=>at(y))
    assert.deepEqual(sweep.filter((v,i)=>v!==sweep[i-1]),[-1,0,1,2,3,-1])
    for(let i=1;i<=4;i++){
      const y=tile*.65*i
      assert.equal(at(y),i-1)
      assert.equal(at(y+tile*.1,1),i-1)
    }
    assert.equal(at(2.6*tile,tile),-1)
    assert.equal(at(2.6*tile,0,2),-1)
    assert.equal(at(tile,0,0),-1)
  }
})

test('a small cloud inside one tile has enough distinct sampling locations on a finer pass',()=>{
  const w=256,h=240,mask=new Uint8Array(w*h)
  for(let y=66;y<78;y++)mask.fill(1,y*w+66,y*w+78)
  const map={w,h,mask,field:coverage({w,h,mask}),scores:new Float32Array(w*h).fill(1)}
  assert.equal(candidates(map).length,1)
  assert.ok(candidates(map,4).length>=5)
})
