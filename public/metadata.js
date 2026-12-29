// Read only camera EXIF. Do not infer when a picture was taken from the
// device's timezone, a file timestamp, a thumbnail, or a later edit.
const empty = { lat: null, lon: null, elevation: null, time: null, bearing: null, focal35: null, localTime: null }
const limit = 4 * 1024 * 1024

class Bytes extends DataView {
  part(start, length = this.byteLength - start) {
    if (start < 0 || length < 0 || start + length > this.byteLength) throw new RangeError()
    return new Bytes(this.buffer, this.byteOffset + start, length)
  }
  text(start, length) {
    const view = this.part(start, length)
    return String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset, length))
  }
}

function dateString(value) {
  if (!/^\d{4}:\d{2}:\d{2}$/.test(value)) return null
  const date = value.replaceAll(':', '-')
  const t = Date.parse(date + 'T00:00:00Z')
  return Number.isFinite(t) && new Date(t).toISOString().startsWith(date) ? date : null
}

// Phones set their clock from the network but can reuse an older GPS fix.
// A camera is the other way around: its clock drifts and its fix is live.
const phone = /^(apple|google|samsung|xiaomi|redmi|huawei|honor|oneplus|oppo|vivo|realme|motorola|nothing|fairphone|lge)\b/i

function capture(exif, gps, make) {
  const original = exif(0x9003) ?? ''
  const day = dateString(original.slice(0,10))
  const localTime = day && /^ ([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(original.slice(10))
    ? day + 'T' + original.slice(11) : null
  const offset = exif(0x9011)
  const fraction = exif(0x9291)
  const ms = /^\d+$/.test(fraction) ? Number((fraction + '000').slice(0, 3)) : 0
  const exposure = localTime && /^(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/.test(offset)
    ? Date.parse(localTime + offset) + ms : null
  // The GPS date and time form an independent UTC pair. Never combine a
  // local date with a UTC clock, even when the two dates are usually equal.
  const gpsDay = dateString(gps(29))
  const stamp = gps(7,5)
  let fixTime = null
  if (gpsDay && stamp?.length === 3) {
    const [h,m,s] = stamp
    if (Number.isInteger(h) && h < 24 && Number.isInteger(m) && m < 60 && s < 60) {
      fixTime = Date.parse(gpsDay + 'T00:00:00Z') + Math.round((h*3600 + m*60 + s)*1000)
    }
  }
  // A stale fix cannot safely supply the location for another exposure.
  // Allow 15 minutes for cached fixes and clock drift when both clocks
  // have offsets. Without an offset the wall clock could be 14 h from UTC.
  let stale = false
  if (fixTime != null && localTime) {
    stale = exposure != null ? Math.abs(exposure-fixTime) > 15*60_000
      : Math.abs(Date.parse(localTime+'Z')+ms-fixTime) > 14*3600_000+1000
  } else if (gpsDay && day) {
    // Adjacent local and UTC calendar dates are common near midnight.
    stale = Math.abs(Date.parse(day)-Date.parse(gpsDay)) > 86_400_000
  }
  if (exposure != null) return { localTime, time:exposure, stale }
  // The phone can reuse a fix from minutes earlier. See resolveTime().
  if (!stale && fixTime != null) return {
    localTime, time:fixTime, ...(localTime && phone.test(make) ? { clock:'gps' } : {})
  }
  const wall = localTime && ms ? localTime + '.' + String(ms).padStart(3,'0') : localTime
  return { localTime: wall, time: null, stale }
}

function coordinate(values, ref, signs, max) {
  if (values?.length !== 3 || (ref !== signs[0] && ref !== signs[1])) return null
  const [d,m,s] = values
  // Some writers round 59.999… seconds to 60. Let that one case carry
  // into the next minute, still enforcing the final geographic limit.
  const degrees = d + (m + s/60)/60
  if (degrees > max || m >= 60 || s > 60) return null
  return degrees && ref === signs[1] ? -degrees : degrees
}

const single = values => values?.length === 1 ? values[0] : null

function lens(exif) {
  const equivalent = exif(0xa405,3)
  const width = exif(0xa002,4) ?? exif(0xa002,3)
  const height = exif(0xa003,4) ?? exif(0xa003,3)
  const focalAspect = width && height ? Math.max(width,height)/Math.min(width,height) : null
  if (equivalent) return focalAspect ? { focal35:equivalent, focalAspect } : { focal35:equivalent }
  // Focal-plane sampling density is a physical measurement. Print DPI,
  // a lens focal length alone, or an assumed sensor size cannot replace it.
  const focal = single(exif(0x920a,5))
  const x = single(exif(0xa20e,5)), y = single(exif(0xa20f,5))
  const mm = ({2:25.4, 3:10})[exif(0xa210,3)]
  const zoom = single(exif(0xa404,5))
  const unknown = { focal35: null }
  if (!focal || !width || !height || !x || !y || !mm || (zoom && zoom !== 1)) return unknown
  // Our projection assumes square pixels and a single rectilinear frame.
  const diagonal = mm*Math.hypot(width/x,height/y)
  if (Math.abs(x/y-1) > .01 || focalAspect > 2 || diagonal <= 1 || diagonal >= 100) return unknown
  const focal35 = focal*Math.hypot(36,24)/diagonal
  return focal35 >= 12 && focal35 <= 2000 ? { focal35, focalDerived:true, focalAspect } : unknown
}

// iPhones save the direction of gravity with each photo, in g along the
// screen's left, bottom and rear axes. It gives the tilt without a horizon.
// ExifTool documents the tag. Skip shots where the phone was moving.
function appleGravity(note) {
  if (!note || note.byteLength < 16 || note.text(0,10) !== 'Apple iOS\0' || note.text(12,2) !== 'MM') return null
  const count = note.getUint16(14)
  if (count > 200 || 16+12*count > note.byteLength) return null
  for (let entry = 16; entry < 16+12*count; entry += 12) {
    if (note.getUint16(entry) !== 8 || note.getUint16(entry+2) !== 10 || note.getUint32(entry+4) !== 3) continue
    const at = note.getUint32(entry+8)
    if (at+24 > note.byteLength) return null
    const a = [0,8,16].map(i => note.getInt32(at+i)/note.getInt32(at+i+4))
    const g = Math.hypot(...a)
    return Math.abs(g-1) <= .05 ? a.map(x => x/g) : null
  }
  return null
}

// An edited crop keeps the original focal length, so it would give a wrong
// angle. These are the full 4:3 frames of iPhone rear cameras.
const iphoneFrames = ['3264x2448','4032x3024','5712x4284','8064x6048']
function apple(exif, root) {
  if (root(0x010f) !== 'Apple') return {}
  const [w,h] = [0xa002,0xa003].map(tag => exif(tag,4) ?? exif(tag,3))
  if (!iphoneFrames.includes(Math.max(w,h)+'x'+Math.min(w,h))) return {focal35:null}
  const gravity = /\bback\b/.test(exif(0xa434) ?? '') ? appleGravity(exif(0x927c,7)) : null
  return gravity ? {gravity} : {}
}

function tiff(data) {
  if (data.text(0,6) === 'Exif\0\0') data = data.part(6)
  const order = data.text(0,2)
  const le = order === 'II'
  const short = p => data.getUint16(p,le)
  const long = p => data.getUint32(p,le)
  if ((!le && order !== 'MM') || short(2) !== 42) return { ...empty }

  // Only follow the primary image's two known pointers. No thumbnail or
  // arbitrary directory traversal, including on cyclic or malformed input.
  function directory(start) {
    const tags = new Map()
    if (Number.isInteger(start) && start >= 8 && start+2 <= data.byteLength) {
      const count = short(start)
      if (count <= 4096 && start+2+count*12 <= data.byteLength) {
        for (let i = 0; i < count; i++) {
          const entry = start + 2 + i*12
          tags.set(short(entry), entry)
        }
      }
    }
    return (tag, expected = 2) => {
      const entry = tags.get(tag)
      if (!entry || short(entry+2) !== expected) return null
      const n = long(entry+4)
      const size = n * (expected === 5 || expected === 10 ? 8 : expected === 4 ? 4 : expected === 3 ? 2 : 1)
      const at = size <= 4 ? entry+8 : long(entry+8)
      if (!n || at + size > data.byteLength) return null
      if (expected === 7) return data.part(at,n)
      if (n > 64) return null
      if (expected === 2) return data.text(at,n).split('\0')[0].trim()
      if (expected === 1 && n === 1) return data.getUint8(at)
      if (expected === 3 && n === 1) return short(at)
      if (expected === 4 && n === 1) return long(at)
      if (![5,10].includes(expected) || (n !== 1 && n !== 3)) return null
      const integer = expected === 10 ? p => data.getInt32(p,le) : long
      const numbers = []
      for (let i = 0; i < n; i++) {
        const denominator = integer(at+8*i+4)
        if (!denominator) return null
        numbers.push(integer(at+8*i)/denominator)
      }
      return numbers
    }
  }

  const root = directory(long(4))
  const exif = directory(root(0x8769,4))
  const fix = directory(root(0x8825,4))
  const active = fix(9) === 'V' ? () => null : fix
  const {stale, ...clock} = capture(exif,active,root(0x010f) ?? '')
  const gps = stale ? () => null : active
  const lat = coordinate(gps(2,5), gps(1), 'NS', 90)
  const lon = coordinate(gps(4,5), gps(3), 'EW', 180)
  const accuracy = single(gps(31,5))
  const altitude = gps(10) === '2' ? null : single(gps(6,5))
  const ref = gps(5,1)
  const elevation = altitude != null && [0,1,2,3].includes(ref) ? (ref % 2 ? -1 : 1)*altitude : null
  const direction = single(gps(17,5))
  const heading = ['T','M'].includes(gps(16)) && direction >= 0 && direction <= 360 && direction != null ? direction % 360 : null
  const pitch = single(exif(0x9405,10))
  return {
    lat, lon,
    ...(lat != null && lon != null && accuracy > 0 ? { accuracy } : {}),
    elevation: elevation >= -500 && elevation <= 20_000 ? elevation : null,
    // The solar model uses true north. resolvePhoto corrects a magnetic
    // heading. GPS course is not a camera direction.
    bearing: heading,
    ...(heading != null && gps(16) === 'M' ? { magnetic:true } : {}),
    ...(pitch != null && Math.abs(pitch) <= 90 ? { pitch } : {}),
    ...lens(exif),
    ...apple(exif,root),
    ...clock
  }
}

// HEIF (including iPhone HEIC) stores Exif as a separate item. Resolve its
// declared location rather than searching compressed pixels for TIFF bytes.
function box(header, start, end) {
  let length = header.getUint32(0)
  const type = header.text(4,4)
  const prefix = length === 1 ? 16 : 8
  if (length === 1) length = Number(header.getBigUint64(8))
  if (!length) length = end - start
  if (length < prefix || length > end-start) throw new RangeError()
  return { type, start: start+prefix, end: start+length }
}

function* children(data, start) {
  const end = data.byteLength
  while (start < end) {
    const item = box(data.part(start), start, end)
    yield { type: item.type, data: data.part(item.start,item.end-item.start) }
    start = item.end
  }
}

function exifId(info) {
  for (const { type, data } of children(info, info.getUint8(0) ? 8 : 6)) {
    if (type !== 'infe') continue
    const version = data.getUint8(0)
    if (version === 2 && data.text(8,4) === 'Exif') return data.getUint16(4)
    if (version === 3 && data.text(10,4) === 'Exif') return data.getUint32(4)
  }
  return null
}

async function heif(meta, read) {
  const parts = new Map()
  for (const {type,data} of children(meta,4)) parts.set(type,data)
  if (!parts.has('iinf') || !parts.has('iloc')) return null
  const id = exifId(parts.get('iinf'))
  if (id === null) return null
  const loc = parts.get('iloc')
  const version = loc.getUint8(0)
  if (version > 2) return null
  let p = 4
  function take(bytes) {
    if (bytes > 8) throw new RangeError()
    let value = 0
    for (let i = 0; i < bytes; i++) value = value*256 + loc.getUint8(p++)
    if (!Number.isSafeInteger(value)) throw new RangeError()
    return value
  }
  const sizes = take(1), widths = take(1)
  const idSize = version === 2 ? 4 : 2
  const count = take(idSize)
  for (let item = 0; item < count; item++) {
    const key = take(idSize)
    const method = version ? take(2) & 15 : 0
    const external = take(2)
    const base = take(widths >> 4)
    const extents = take(2)
    const indexWidth = version ? widths & 15 : 0
    if (key !== id) {
      p += extents * (indexWidth + (sizes >> 4) + (sizes & 15))
      continue
    }
    if (external || method > 1 || !extents || extents > 64) return null
    const chunks = []
    let total = 0
    for (let i = 0; i < extents; i++) {
      take(indexWidth)
      const offset = base + take(sizes >> 4)
      const length = take(sizes & 15)
      total += length
      if (!length || total > limit) return null
      const extent = method ? parts.get('idat')?.part(offset,length) : await read(offset,length)
      if (!extent) return null
      chunks.push(new Uint8Array(extent.buffer,extent.byteOffset,length))
    }
    const bytes = new Bytes(await new Blob(chunks).arrayBuffer())
    return bytes.part(4 + bytes.getUint32(0))
  }
  return null
}

async function extract(file) {
  // Small slices skip image payloads, even when an EXIF block comes last.
  const size = file.size
  const head = new Bytes(await file.slice(0,128*1024).arrayBuffer())
  async function read(start,length) {
    if (length > limit || start < 0 || start+length > size) throw new RangeError()
    if (start+length <= head.byteLength) return head.part(start,length)
    return new Bytes(await file.slice(start,start+length).arrayBuffer())
  }
  if (head.getUint16(0) === 0xffd8) {
    let p = 2
    for (let i = 0; i < 512 && p+4 <= size; i++) {
      const marker = await read(p,4)
      if (marker.getUint8(0) !== 255) break
      const kind = marker.getUint8(1)
      if (kind === 0xda || kind === 0xd9) break
      if (kind === 255) { p++; continue }
      const length = marker.getUint16(2)
      if (length < 2) break
      if (kind === 0xe1 && length >= 8 && (await read(p+4,6)).text(0,6) === 'Exif\0\0') {
        return read(p+4,length-2)
      }
      p += 2 + length
    }
    return null
  }
  if (['II','MM'].includes(head.text(0,2))) return read(0, Math.min(limit,size))
  const png = head.getUint32(0) === 0x89504e47 && head.getUint32(4) === 0x0d0a1a0a
  const webp = head.text(0,4) === 'RIFF' && head.text(8,4) === 'WEBP'
  if (png || webp) {
    let p = png ? 8 : 12
    for (let i = 0; i < 512 && p+8 <= size; i++) {
      const block = await read(p,8)
      const name = block.text(png ? 4 : 0,4)
      const length = block.getUint32(png ? 0 : 4,webp)
      if (name === (png ? 'eXIf' : 'EXIF')) return read(p+8,length)
      if (name === 'IEND') break
      p += length + (png ? 12 : 8 + length%2)
    }
  } else if (head.text(4,4) === 'ftyp') {
    let p = 0
    for (let i = 0; i < 128 && p+8 <= size; i++) {
      const item = box(await read(p,Math.min(16,size-p)),p,size)
      if (item.type === 'meta') return heif(await read(item.start,item.end-item.start),read)
      p = item.end
    }
  }
  return null
}

export async function readMetadata(file) {
  try {
    const data = await extract(file)
    if (data) return tiff(data)
  } catch {
    // Unreadable files and corrupt metadata are equivalent to missing tags.
  }
  return { ...empty }
}
