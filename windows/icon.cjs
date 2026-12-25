// Reuse the installed calendar's artwork at the standard Windows icon sizes.
const fs = require('node:fs')
const { Resvg } = require('@resvg/resvg-js')
const svg = fs.readFileSync(process.argv[2], 'utf8')
// Resvg has no browser viewport. Select the same pixel-aligned variant
// used by the SVG media query for Windows at 100% and 125% DPI.
const compact = svg
  .replace('id="standard"', 'id="standard" display="none"')
  .replace('id="compact" display="none"', 'id="compact"')
if (compact === svg) throw new Error('Missing compact icon geometry')
const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
const header = Buffer.alloc(6 + sizes.length * 16)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(sizes.length, 4)
let offset = header.length
const images = sizes.map((size, i) => {
  const png = new Resvg(size < 24 ? compact : svg, { fitTo: { mode: 'width', value: size } }).render().asPng()
  if (size === 128 && process.argv[4]) fs.writeFileSync(process.argv[4], png)
  const p = 6 + 16 * i
  header[p] = header[p + 1] = size % 256
  header.writeUInt16LE(1, p + 4)
  header.writeUInt16LE(32, p + 6)
  header.writeUInt32LE(png.length, p + 8)
  header.writeUInt32LE(offset, p + 12)
  offset += png.length
  return png
})
fs.writeFileSync(process.argv[3], Buffer.concat([header, ...images]))
