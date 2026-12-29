import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { Resvg } from '@resvg/resvg-js'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'

export default defineConfig({
  build: { rolldownOptions: { input: ['index.html', 'admin.html'] } },
  server: { host: '127.0.0.1', proxy: { '/api': 'http://127.0.0.1:8127' } },
  plugins: [
    react(),
    {
      name: 'parallel-version',
      transformIndexHtml(_, context) {
        if (context.path === '/admin.html') return []
        const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
        const notes: Record<string, string[]> = JSON.parse(
          readFileSync('release-notes.json', 'utf8'),
        )
        if (!notes[version]?.length || notes[version].some((line) => !line.trim()))
          throw new Error('请先填写 Parallel ' + version + ' 的更新日志')
        // Old tabs already fetch the current index to check for updates.
        // Include recent notes there so a pending installer can lag behind the web app.
        return [
          { tag: 'meta', attrs: { name: 'parallel-version', content: version } },
          ...[
            version,
            ...Object.keys(notes)
              .filter((v) => v !== version)
              .slice(0, 4),
          ].flatMap((release) =>
            notes[release].map((content) => ({
              tag: 'meta',
              injectTo: 'head' as const,
              attrs: { name: 'parallel-change', 'data-version': release, content },
            })),
          ),
        ]
      },
    },
    {
      name: 'duallog-offline',
      apply: 'build',
      closeBundle() {
        const svg = readFileSync('public/favicon.svg', 'utf8')
        for (const size of [180, 512]) {
          // Apple applies its own corner mask to a square, opaque canvas.
          const icon = new Resvg(svg, {
            fitTo: { mode: 'width', value: size },
            background: size === 180 ? '#10141C' : undefined,
          })
          writeFileSync(
            'dist/' + (size === 180 ? 'apple-touch-icon.png' : 'icon-512.png'),
            icon.render().asPng(),
          )
        }
        const assets = [
          '/',
          '/favicon.svg',
          '/apple-touch-icon.png',
          '/icon-512.png',
          '/app.webmanifest',
          ...readdirSync('dist/assets')
            .filter((n) => !n.startsWith('admin-'))
            .map((n) => '/assets/' + n),
        ]
        const code = readFileSync('src/offline.js', 'utf8')
        const hash = createHash('sha256')
          .update(code)
          .update(svg)
          .update(readFileSync('dist/index.html'))
          .update(readFileSync('public/app.webmanifest'))
          .digest('hex')
          .slice(0, 16)
        writeFileSync(
          'dist/sw.js',
          'const VERSION="duallog-' + hash + '", ASSETS=' + JSON.stringify(assets) + ';\n' + code,
        )
      },
    },
  ],
})
