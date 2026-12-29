import assert from 'node:assert/strict'
import test from 'node:test'
import { readMetadata } from '../public/metadata.js'

const empty = { lat:null, lon:null, elevation:null, time:null, bearing:null, focal35:null, localTime:null }
const bytes = (...args) => Buffer.from(args)
const join = (...parts) => Buffer.concat(parts.map(p => typeof p === 'string' ? Buffer.from(p) : p))
const uint = (value, width, little = false) => {
  const b = Buffer.alloc(width)
  if (little) b.writeUIntLE(value,0,width)
  else b.writeUIntBE(value,0,width)
  return b
}
const read = data => readMetadata(new File([data], 'IMG_0001.jpg', { lastModified: Date.now() }))

// A tiny TIFF with independent EXIF and GPS directories, both inline and
// pointer values, and optional deliberately malformed fields.
function tiff({ le = false, date, offset, fraction, location = false, gpsDay, stamp, lens,
                extra = [], make, status, mode, accuracy,
                bearing = 'T', ref = 1, lat = [33,30,0], lon = [122,15,0] } = {}) {
  const n = (x,w = 4) => uint(x,w,le)
  const ascii = (tag,value) => [tag,2,Buffer.from(value+'\0')]
  const rational = (tag,values) => [tag,5,join(...values.flatMap(x =>
    [n(Math.round(x*1000)),n(x === null ? 0 : 1000)]))]
  const exif = [...extra], gps = []
  if (lens) exif.push(lens)
  if (date) exif.push(ascii(0x9003,date))
  if (offset) exif.push(ascii(0x9011,offset))
  if (fraction) exif.push(ascii(0x9291,fraction))
  if (location) gps.push(
    ascii(1,'S'), rational(2,lat), ascii(3,'W'), rational(4,lon),
    [5,1,bytes(ref)], rational(6,[12.5]), ascii(16,bearing), rational(17,[351.5])
  )
  if (gpsDay) gps.push(ascii(29,gpsDay))
  if (stamp) gps.push(rational(7,stamp))
  if (status) gps.push(ascii(9,status))
  if (mode) gps.push(ascii(10,mode))
  if (accuracy != null) gps.push(rational(31,[accuracy]))
  const first = make ? 50 : 38
  const root = [[0x8769,4,n(first)], [0x8825,4,n(first+6+12*exif.length)]]
  if (make) root.unshift(ascii(0x010f,make))
  const values = []
  let end = first+12+12*(gps.length+exif.length)
  function directory(entries) {
    const table = entries.map(([tag,type,b]) => {
      const size = { 1:1, 2:1, 3:2, 4:4, 5:8, 7:1, 10:8 }[type]
      let field = Buffer.alloc(4)
      if (b.length <= 4) b.copy(field)
      else {
        field = n(end)
        values.push(b)
        end += b.length
      }
      return join(n(tag,2),n(type,2),n(b.length/size),field)
    })
    return join(n(entries.length,2),...table,n(0))
  }
  return join(le ? 'II' : 'MM',n(42,2),n(8),directory(root),directory(exif),directory(gps),...values)
}

function jpeg(data) {
  const segment = part => join(bytes(255,225),uint(part.length+2,2),part)
  return join(bytes(255,216),segment(Buffer.from('XMP header')),segment(join('Exif\0\0',data)),bytes(255,217))
}

const exposure = { date:'2026:01:01 00:15:12', offset:'+05:45', fraction:'321654', location:true }
const expected = { lat:-33.5, lon:-122.25, elevation:-12.5, bearing:351.5, focal35:null,
  time:Date.parse('2025-12-31T18:30:12.321Z'), localTime:'2026-01-01T00:15:12' }

test('JPEG APP1 EXIF can follow another APP1 and use either TIFF byte order', async () => {
  for (const le of [true,false]) assert.deepEqual(await read(jpeg(tiff({ ...exposure, le }))),expected)
})

test('35 mm equivalent is an inline EXIF SHORT in either byte order, including HEIC', async () => {
  for (const le of [true,false]) {
    const image = tiff({ ...exposure, le, lens:[0xa405,3,uint(28,2,le)] })
    for (const file of [jpeg(image), heif(image,true)]) {
      assert.deepEqual(await read(file), { ...expected, focal35:28 })
    }
  }
})

test('zero, malformed or physical focal length cannot supply the field of view', async () => {
  for (const lens of [[0xa405,3,uint(0,2)], [0xa405,3,uint(28,4)], [0xa405,4,uint(28,4)],
    [0x920a,5,join(uint(65,4),uint(10,4))]]) {
    assert.deepEqual(await read(tiff({ ...exposure, lens })), expected)
  }
})

test('physical focal length with actual focal-plane density and dimensions gives diagonal equivalence', async () => {
  for (const le of [true,false]) {
    const n = (v,w=4) => uint(v,w,le)
    const rational = (tag,x,y=1) => [tag,5,join(n(x),n(y))]
    const extra = [
      rational(0x920a,25), [0xa002,4,n(3600)], [0xa003,3,n(2400,2)],
      rational(0xa20e,2000), rational(0xa20f,2000), [0xa210,3,n(3,2)]
    ]
    const photo = await read(jpeg(tiff({le,extra})))
    assert.ok(Math.abs(photo.focal35-50) < 1e-8)
    assert.equal(photo.focalDerived,true)
    assert.equal(photo.focalAspect,1.5)
    assert.deepEqual(await read(tiff({le,extra,lens:[0xa405,3,n(52,2)]})), {...empty,focal35:52,focalAspect:1.5})
    for (const entries of [extra.slice(0,-1),extra.slice(1),[...extra,rational(0xa404,2)],
      [...extra.slice(0,-1),[0xa210,3,n(1,2)]], [...extra.slice(0,4),rational(0xa20f,500),extra.at(-1)]]) {
      assert.deepEqual(await read(tiff({le,extra:entries})),empty)
    }
  }
})

test('an explicit 35 mm lens keeps the aspect only when both EXIF dimensions are usable', async () => {
  const lens=[0xa405,3,uint(70,2)]
  const width=[0xa002,3,uint(3000,2)], height=[0xa003,4,uint(4000,4)]
  const image=await read(jpeg(tiff({lens,extra:[width,height]})))
  assert.deepEqual(image,{...empty,focal35:70,focalAspect:4/3})
  for (const extra of [[width],[height],[[0xa002,3,uint(0,2)],height]]) {
    assert.deepEqual(await read(tiff({lens,extra})),{...empty,focal35:70})
  }
})

test('camera elevation is an optional signed angle, unrelated to GPS height or compass reference', async () => {
  for (const le of [true,false]) {
    const angle = (value,denominator=2) => [0x9405,10,join(uint(value>>>0,4,le),uint(denominator,4,le))]
    for (const pitch of [-8.5,0,32.5]) {
      assert.deepEqual(await read(tiff({le,extra:[angle(pitch*2)]})),{...empty,pitch})
    }
    assert.deepEqual(await read(tiff({le,extra:[angle(200)]})),empty)
    assert.deepEqual(await read(tiff({le,extra:[angle(100,0)]})),empty)
  }
})

test('GPS date and fractional UTC time survive a local midnight disagreement', async () => {
  const fields = { date:exposure.date, gpsDay:'2025:12:31',stamp:[18,30,12.125] }
  assert.deepEqual(await read(tiff(fields)), {
    ...empty, time:Date.parse('2025-12-31T18:30:12.125Z'), localTime:expected.localTime
  })
  // Only a phone's clock is worth more than its GPS fix.
  assert.equal((await read(tiff({ ...fields, make:'Apple' }))).clock, 'gps')
  assert.equal((await read(tiff({ ...fields, make:'Canon' }))).clock, undefined)
  assert.equal((await read(tiff({ ...fields, date:null }))).localTime, null)
  assert.equal((await read(tiff({ ...fields, gpsDay:null }))).time, null)
  assert.equal((await read(tiff({ ...fields, stamp:null }))).time, null)
})

test('a stale GPS fix loses its location, altitude, heading and accuracy but not the exposure time', async () => {
  const fields = {...exposure,accuracy:4.25}
  for (const gps of [
    {gpsDay:'2001:01:01',stamp:[12,0,0]}, {gpsDay:'2001:01:01'},
    {gpsDay:'2025:12:31',stamp:[17,30,12]}, {gpsDay:'2025:12:31',stamp:[19,30,12]}
  ]) {
    assert.deepEqual(await read(tiff({...fields,...gps})),{
      ...empty,time:expected.time,localTime:expected.localTime
    })
  }
  // The local day changed at midnight. A near-simultaneous UTC fix is valid.
  const recent = await read(tiff({...fields,gpsDay:'2025:12:31',stamp:[18,30,8]}))
  assert.deepEqual(recent,{...expected,accuracy:4.25})
})

test('an impossible GPS timestamp cannot override an unzoned exposure or discard its milliseconds', async () => {
  const result = await read(tiff({ date:exposure.date, fraction:'00978', location:true,
    gpsDay:'2023:04:05', stamp:[12,30,45] }))
  assert.deepEqual(result,{...empty, localTime:'2026-01-01T00:15:12.009'})
})

test('void GPS fixes supply no location, time or direction and 2D fixes supply no height', async () => {
  const fix = { location:true, gpsDay:'2025:12:31', stamp:[23,0,42], accuracy:5.25 }
  assert.deepEqual(await read(tiff({...fix,status:'V'})),empty)
  assert.deepEqual(await read(tiff({...fix,...exposure,status:'V'})),{
    ...empty,time:expected.time,localTime:expected.localTime
  })
  assert.deepEqual(await read(tiff({...fix,status:'A',mode:'2',bearing:'M'})),{
    ...empty,lat:-33.5,lon:-122.25,time:Date.parse('2025-12-31T23:00:42Z'),accuracy:5.25,
    bearing:351.5,magnetic:true
  })
  assert.deepEqual(await read(tiff({accuracy:7})),empty)
  assert.deepEqual(await read(tiff({...exposure,accuracy:0})),expected)
})

test('an ambiguous wall clock stays local regardless of upload time and browser timezone', async () => {
  const local = { date:'2026:11:01 01:30:00' }
  for (const offset of [null,'-15:00','+12:60','PST','+00']) {
    assert.deepEqual(await read(tiff({ ...local, offset })), { ...empty,localTime:'2026-11-01T01:30:00' })
  }
  for (const date of ['2025:02:29 12:00:00','2026:11:31 00:00:00','2025:12:31 24:00:00']) {
    assert.deepEqual(await read(tiff({ date, offset:'+00:00' })),empty)
  }
  for (const stamp of [[24,0,0],[5,60,0],[1,2,null]]) {
    assert.deepEqual(await read(tiff({ gpsDay:'2025:12:01',stamp })),empty)
  }
})

test('invalid GPS fields are discarded individually, magnetic headings are marked', async () => {
  const rejected = await read(tiff({ ...exposure, lat:[90,0,1], lon:[100,60,0], ref:8, bearing:'X' }))
  assert.deepEqual(rejected, { ...empty, time:expected.time, localTime:expected.localTime })
  assert.deepEqual(await read(tiff({ ...exposure, bearing:'M' })), { ...expected, magnetic:true })
  const partial = await read(tiff({ location:true, lat:[40,0,null], lon:[0,0,0], ref:0 }))
  assert.deepEqual(partial, { ...empty, lon:0, elevation:12.5, bearing:351.5 })
})

test('exactly 60 GPS arcseconds can carry into the next minute within coordinate limits', async () => {
  const coords = (lat,lon) => read(tiff({ location:true, lat, lon }))
  const rounded = await coords([37,47,60], [179,59,60])
  assert.equal(rounded.lat, -37.8)
  assert.equal(rounded.lon, -180)
  const invalid = await coords([37,47,60.001], [180,0,60])
  assert.equal(invalid.lat, null)
  assert.equal(invalid.lon, null)
  assert.equal((await coords([0,60,0],[0,0,0])).lat, null)
})

test('PNG eXIf and WebP EXIF support native TIFF and optional identifier after image bytes', async () => {
  const data = tiff(exposure)
  const png = join(bytes(137,80,78,71,13,10,26,10),uint(data.length,4),'eXIf',data,bytes(0,0,0,0))
  assert.deepEqual(await read(png),expected)
  const payload = join('Exif\0\0',data)
  const image = join('WEBPVP8 ',uint(200001,4,true),Buffer.alloc(200002),'EXIF',uint(payload.length,4,true),payload)
  assert.deepEqual(await read(join('RIFF',uint(image.length,4,true),image)),expected)
})

function heif(data, inline) {
  const box = (name,part) => join(uint(part.length+8,4),name,part)
  const type = box('ftyp',join('heic',bytes(0,0,0,0),'mif1'))
  const payload = join(uint(6,4),'Exif\0\0',data)
  const file = inline ? type : join(type,box('mdat',join(Buffer.alloc(200000),payload)))
  const offset = inline ? 0 : file.length-payload.length
  const flags = v => bytes(v,0,0,0)
  const info = box('infe',join(flags(2),uint(3,2),uint(0,2),'Exif\0'))
  const table = box('iinf',join(flags(0),uint(1,2),info))
  const location = box('iloc',join(flags(1),bytes(0x44,0),uint(1,2),uint(3,2),
    uint(inline ? 1 : 0,2),uint(0,2),uint(1,2),uint(offset,4),uint(payload.length,4)))
  const idat = inline ? box('idat',payload) : Buffer.alloc(0)
  return join(file,box('meta',join(flags(0),table,location,idat)))
}

test('HEIC locates a named Exif item inside idat or in large external image payloads', async () => {
  for (const inline of [true,false]) assert.deepEqual(await read(heif(tiff(exposure),inline)),expected)
})

test('unreadable, corrupt, truncated and untagged files yield no invented metadata', async () => {
  const good = jpeg(tiff(exposure))
  const fake = join(bytes(255,216,255,218),'Exif\0\0',tiff(exposure))
  const badPointer = join('MM',bytes(0,42,255,255,255,255))
  for (const data of [Buffer.alloc(0), bytes(0), fake, badPointer, good.subarray(0,30),
    join('0000ftyp'), heif(tiff(exposure),true).subarray(0,100), bytes(255,216,255,225,0,0)]) {
    assert.deepEqual(await read(data),empty)
  }
  assert.deepEqual(await readMetadata(null),empty)
})

// An iPhone maker note with one tag, the direction of gravity.
function makerNote(gravity, tag = 8) {
  const parts = gravity.flatMap(x => {
    const b = Buffer.alloc(8)
    b.writeInt32BE(Math.round(x*1e6),0)
    b.writeInt32BE(1e6,4)
    return b
  })
  return join('Apple iOS\0',uint(1,2),'MM',uint(1,2),uint(tag,2),uint(10,2),uint(3,4),uint(32,4),uint(0,4),...parts)
}

test('an uncropped iPhone photo supplies gravity, and a crop loses its lens and tilt', async () => {
  const phone = ({gravity = [-.01,-.94,.34], size = [3024,4032], lens = 'iPhone 17 back camera 6.8mm f/1.6', make = 'Apple', tag} = {}) =>
    read(tiff({...exposure, make, lens:[0xa405,3,uint(26,2)], extra:[
      [0xa002,4,uint(size[0],4)], [0xa003,4,uint(size[1],4)], [0xa434,2,Buffer.from(lens+'\0')],
      [0x927c,7,makerNote(gravity,tag)]]}))
  const {gravity,focal35} = await phone()
  assert.equal(focal35,26)
  assert.ok(Math.abs(Math.hypot(...gravity)-1)<1e-12 && gravity[2]>.3)
  for (const other of [{gravity:[0,-.8,.1]},{lens:'iPhone 17 front camera'},{make:'Canon'},{tag:9}]) {
    const photo = await phone(other)
    assert.equal(photo.gravity,undefined)
    assert.equal(photo.focal35,26)
  }
  const cropped = await phone({size:[2400,3200]})
  assert.deepEqual([cropped.gravity,cropped.focal35],[undefined,null])
})

