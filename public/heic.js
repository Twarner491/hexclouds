// Only used when the browser cannot display the original HEIC. Keep the
// original file for EXIF and pass an upright preview back to the UI.
import { decodeHeic, isHeic, parseISOBMFF, getHeicInfo, parseSps, parseIpma, findBox } from './tsheic.js'

const MAX_BYTES = 24 * 1024 * 1024
const MAX_EDGE = 2880

function check(ok) {
  if (!ok) throw new RangeError('Invalid or unsupported HEIC photo')
}

function checkSize(w, h) {
  check(w > 0 && h > 0 && w <= 8192 && h <= 8192 && w * h <= 32_000_000)
}

function colorSpace(boxes, primary, sps) {
  // iPhones often describe Display P3 only in an ICC profile. Look at the
  // primary image's properties, ignoring any depth maps and thumbnails.
  const properties = findBox(boxes, 'ipco').children
  const association = parseIpma(findBox(boxes, 'ipma').data).find(a => a.itemId === primary)
  for (const i of association?.propertyIndexes ?? []) {
    const property = properties[i - 1]
    if (property?.type !== 'colr') continue
    const data = property.data
    const type = String.fromCharCode(...data.subarray(0, 4))
    if (type === 'nclx' && data[4] === 0 && data[5] === 12) return 'display-p3'
    if (type === 'prof' || type === 'rICC') {
      const profile = new TextDecoder().decode(data.subarray(4, 4096)).replaceAll('\0', '')
      if (/Display P3/i.test(profile)) return 'display-p3'
    }
  }
  return sps.color?.colourPrimaries === 12 ? 'display-p3' : 'srgb'
}

export function decodePixels(bytes) {
  check(bytes.length <= MAX_BYTES && isHeic(bytes))
  const boxes = parseISOBMFF(bytes)
  const {width, height, grid, primaryItemId, hvcC, bitDepth} = getHeicInfo(bytes, boxes)
  checkSize(width, height)
  check(bitDepth === 8 && hvcC?.sps.length && hvcC.pps.length)
  const sps = parseSps(hvcC.sps[0])
  const {picWidthInLumaSamples: w, picHeightInLumaSamples: h, log2CtbSize} = sps
  // Encoded frames and padded tile grids can exceed the declared display
  // size. Bound all three before allocating the decoder's working planes.
  checkSize(w, h)
  check(sps.bitDepthLuma === 8 && sps.bitDepthChroma === 8 && sps.chromaFormatIdc === 1)
  check(log2CtbSize >= 4 && log2CtbSize <= 6 && sps.log2MaxTransformBlockSize <= 5)
  const block = 1 << log2CtbSize
  check(Math.ceil(w / block) * Math.ceil(h / block) <= 65_536)
  if (grid) {
    const {rows, columns, outputWidth, outputHeight, tileItemIds} = grid
    check(rows * columns === tileItemIds.length && tileItemIds.length <= 512)
    check(grid.tileWidth === w && grid.tileHeight === h)
    checkSize(columns * w, rows * h)
    check(width === outputWidth && height === outputHeight)
    check(Math.ceil(width / w) === columns && Math.ceil(height / h) === rows)
  } else {
    check(width === sps.width && height === sps.height && width <= w && height <= h)
  }
  const space = colorSpace(boxes, primaryItemId, sps)
  // The decoder applies HEIF irot and imir. Applying EXIF again can rotate
  // a portrait twice.
  return {...decodeHeic(bytes, {strict: true}), colorSpace: space}
}

export async function decodeHEIC(file) {
  check(file instanceof Blob && file.size > 0 && file.size <= MAX_BYTES)
  const {data, width, height, colorSpace} = decodePixels(new Uint8Array(await file.arrayBuffer()))
  const pixels = new ImageData(new Uint8ClampedArray(data.buffer), width, height, {colorSpace})
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height))
  const canvas = new OffscreenCanvas(Math.round(width * scale), Math.round(height * scale))
  const bitmap = await createImageBitmap(pixels, {
    resizeWidth: canvas.width, resizeHeight: canvas.height, resizeQuality: 'high'
  })
  try {
    canvas.getContext('2d', {colorSpace:'srgb'}).drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  } finally {
    bitmap.close()
  }
  return canvas.convertToBlob({type:'image/png'})
}

if (typeof self !== 'undefined' && typeof document === 'undefined') {
  self.addEventListener('message', async ({data}) => {
    const result = await decodeHEIC(data).catch(() => null)
    self.postMessage(result)
    self.close()
  }, {once:true})
}
