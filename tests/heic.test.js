import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeHEIC, decodePixels } from '../public/heic.js'

// Two 32px squares (#ee4422 and #3366dd) encoded with macOS sips, no EXIF.
const swatches = () => Buffer.from(`
AAAAJGZ0eXBoZWljAAAAAG1pZjFNaVBybWlhZk1pSEJoZWljAAABhm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QA
AAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAAjaWlu
ZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAOZpcHJwAAAAxWlwY28AAAATY29scm5jbHgAAgACAAaAAAAADGNs
bGkAywBAAAAAFGlzcGUAAAAAAAAAQAAAACAAAAAJaXJvdAAAAAAQcGl4aQAAAAADCAgIAAAAcWh2Y0MBA3AAAACwAAAA
AAAe8AD8/fj4AAALA6AAAQAXQAEMAf//A3AAAAMAsAAAAwAAAwAecCShAAEAI0IBAQNwAAADALAAAAMAAAMAHqAUIEHB
jCOIe5FlU3AgIGAIogABAAlEAcBhcshEU2QAAAAZaXBtYQAAAAAAAAABAAEGgQIDBYaEAAAAHmlsb2MAAAAARAAAAQAB
AAAAAQAAAboAAABXAAAAAW1kYXQAAAAAAAAAZwAAAFMoAa+jT0aBfP/3OH//cr+y+6rz1f/wQfI/YYIv+hQMhWPUA5/2
c6h7J7BQL/Q+g2BY5raPjQ9SSo3chDqmZ0MtIkLN8j0XGzdNdGMJampxTuv/wA==
`, 'base64')

test('decodes a HEIC still and respects the container rotation', () => {
  for (const turns of [0, 1, 2, 3]) {
    const file = swatches()
    file[file.indexOf('irot') + 4] = turns
    const {data, width, height, colorSpace} = decodePixels(file)
    assert.deepEqual([width, height], turns % 2 ? [32, 64] : [64, 32])
    assert.equal(colorSpace, 'srgb')
    assert.equal(data[0] > data[2], turns === 0 || turns === 3)
    assert.equal(data.at(-4) > data.at(-2), turns === 1 || turns === 2)
  }
})

test('reads Display P3 primaries from the color property', () => {
  const file = swatches()
  file.writeUInt16BE(12, file.indexOf('nclx') + 4)
  assert.equal(decodePixels(file).colorSpace, 'display-p3')
})

test('rejects truncation and unreasonable dimensions and table counts', () => {
  assert.throws(() => decodePixels(swatches().subarray(0, -1)))
  for (const [box, offset, value] of [['ispe', 8, 9000], ['ipma', 8, 0xffffffff]]) {
    const file = swatches()
    file.writeUInt32BE(value, file.indexOf(box) + offset)
    assert.throws(() => decodePixels(file), RangeError)
  }
})

test('checks file size before reading any bytes', async () => {
  class Oversized extends Blob {
    get size() { return 25 * 1024 * 1024 }
    arrayBuffer() { assert.fail('oversized file read') }
  }
  await assert.rejects(decodeHEIC(new Oversized()), RangeError)
})
