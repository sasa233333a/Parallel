/* global ASSETS, VERSION */
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(VERSION)
      await cache.addAll(ASSETS.map((path) => new Request(path, { cache: 'reload' })))
      await self.skipWaiting()
    })(),
  )
})
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      await Promise.all(
        names.filter((n) => n.startsWith('duallog-') && n !== VERSION).map((n) => caches.delete(n)),
      )
      await self.clients.claim()
    })(),
  )
})
self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/'))
    return
  if (request.mode === 'navigate' && ['/', '/index.html'].includes(url.pathname)) {
    event.respondWith(
      (async () => {
        const controller = new AbortController()
        const stop = setTimeout(() => controller.abort(), 4500)
        try {
          const response = await fetch(request, { cache: 'no-store', signal: controller.signal })
          if (response.ok) return response
        } catch {
          /* Serve the last complete web build. */
        } finally {
          clearTimeout(stop)
        }
        return (await caches.match('/')) || Response.error()
      })(),
    )
  } else if (ASSETS.includes(url.pathname)) {
    event.respondWith(caches.match(url.pathname).then((r) => r || fetch(request)))
  }
})
