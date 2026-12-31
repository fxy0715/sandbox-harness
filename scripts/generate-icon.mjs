import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SIZE = 1024
const CORNER_RADIUS = 200
const CENTER = SIZE / 2

const CRC_TABLE = new Int32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c
})

function crc32(buffer) {
  let c = 0xffffffff
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const typeBuffer = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])))
  return Buffer.concat([length, typeBuffer, data, crc])
}

function insideRoundedRect(x, y) {
  const limit = SIZE - 1 - CORNER_RADIUS
  const nx = Math.min(Math.max(x, CORNER_RADIUS), limit)
  const ny = Math.min(Math.max(y, CORNER_RADIUS), limit)
  const dx = x - nx
  const dy = y - ny
  return dx * dx + dy * dy <= CORNER_RADIUS * CORNER_RADIUS
}

function pixel(x, y) {
  if (!insideRoundedRect(x, y)) return null

  const t = (x + y) / (2 * (SIZE - 1))
  const lerp = (from, to) => Math.round(from + (to - from) * t)
  const base = [lerp(0x2d, 0x0f), lerp(0xd4, 0x76), lerp(0xbf, 0x6e)]

  const shaftHalfWidth = 55
  const shaftTop = 470
  const shaftBottom = 760
  const headTop = 270
  const headBottom = 470
  const headHalfWidthAtBase = 160

  const inShaft = Math.abs(x - CENTER) <= shaftHalfWidth && y >= shaftTop && y <= shaftBottom
  const inHead =
    y >= headTop &&
    y <= headBottom &&
    Math.abs(x - CENTER) <= headHalfWidthAtBase * ((y - headTop) / (headBottom - headTop))

  return inShaft || inHead ? [0xf0, 0xff, 0xfc] : base
}

const raw = Buffer.alloc(SIZE * (SIZE * 3 + 1))
let offset = 0
for (let y = 0; y < SIZE; y++) {
  raw[offset++] = 0
  for (let x = 0; x < SIZE; x++) {
    const [r, g, b] = pixel(x, y) ?? [0, 0, 0]
    raw[offset++] = r
    raw[offset++] = g
    raw[offset++] = b
  }
}

const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(SIZE, 0)
ihdr.writeUInt32BE(SIZE, 4)
ihdr[8] = 8
ihdr[9] = 2

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
])

const output = join(dirname(fileURLToPath(import.meta.url)), '..', 'build', 'icon.png')
mkdirSync(dirname(output), { recursive: true })
writeFileSync(output, png)
console.log(`Icon written: ${output} (${png.length} bytes)`)
