import { build } from 'vite'
import react from '@vitejs/plugin-react'
import { Resvg } from '@resvg/resvg-js'
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import assert from 'node:assert/strict'

const outDir = resolve('ios/Native/Web')
const iconDir = resolve('ios/Native/Assets.xcassets/AppIcon.appiconset')
const local = resolve('ios/Pilot/LocalAccount.tsx')
await build({
  configFile: false,
  envDir: false,
  publicDir: false,
  mode: 'ios-pilot',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [react()],
  resolve: {
    alias: [
      { find: /^\.\/editorLayout\.ts$/, replacement: resolve('ios/Pilot/EditorLayout.tsx') },
      { find: /^\.\/sync\.ts$/, replacement: resolve('ios/Pilot/planner.ts') },
      { find: /^\.\/(Account\.tsx|ReleaseNotes\.tsx)$/, replacement: local },
      { find: /^\.\/(desktop|releasePage)\.ts$/, replacement: resolve('ios/Pilot/offline.ts') },
    ],
  },
  build: {
    outDir,
    emptyOutDir: true,
    target: 'safari17.5',
    lib: {
      entry: resolve('ios/Pilot/main.tsx'), name: 'Parallel', formats: ['iife'],
      fileName: () => 'app.js', cssFileName: 'app',
    },
    modulePreload: false,
    sourcemap: false,
  },
})

copyFileSync('ios/Pilot/index.html', resolve(outDir, 'index.html'))
copyFileSync('public/favicon.svg', resolve(outDir, 'favicon.svg'))
assert.deepEqual(readdirSync(outDir).sort(), ['app.css', 'app.js', 'favicon.svg', 'index.html'])
const js = readFileSync(resolve(outDir, 'app.js'), 'utf8')
assert.ok(js.includes('parallel-ios-preview-1') && js.includes('parallel-ios-pilot-view-1'))
assert.doesNotMatch(js, /\/api\/|\bfetch\(|XMLHttpRequest|serviceWorker|WebSocket|parallelDesktop|sessionToken|-view-2|https?:\/\/127\./)

// The icon catalog requires a square, opaque RGB image. Strip the alpha
// channel entirely rather than relying on a renderer to optimize it out.
function chunk(type, bytes) {
  const data = Buffer.concat([Buffer.from(type), bytes])
  const chunk = Buffer.alloc(data.length + 8)
  chunk.writeUInt32BE(bytes.length)
  data.copy(chunk, 4)
  chunk.writeUInt32BE(crc32(data), 4 + data.length)
  return chunk
}
const svg = readFileSync('public/favicon.svg')
const size = 1024
const { pixels } = new Resvg(svg, { fitTo: { mode: 'width', value: size }, background: '#10141c' }).render()
const header = Buffer.alloc(13)
header.writeUInt32BE(size)
header.writeUInt32BE(size, 4)
header.set([8, 2], 8)
const rgb = Buffer.alloc((size * 3 + 1) * size)
for (let y = 0, i = 0, j = 0; y < size; y++) {
  j++
  for (let x = 0; x < size; x++, i += 4, j += 3) pixels.copy(rgb, j, i, i + 3)
}
mkdirSync(iconDir, { recursive: true })
writeFileSync(resolve(iconDir, 'Icon.png'), Buffer.concat([
  Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
  chunk('IDAT', deflateSync(rgb)), chunk('IEND', Buffer.alloc(0)),
]))
