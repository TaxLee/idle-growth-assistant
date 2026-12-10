/* global self, caches, Request, URL, fetch */
// The production build substitutes its revision and integrity-checked resource list.
const cachePrefix = 'idle-growth-assistant:shell:'
const cacheName = cachePrefix + '__REVISION__'
const entries = __PRECACHE_ENTRIES__ // eslint-disable-line no-undef
const assets = new Set(entries.map(([path]) => path))
const ocrPrefix = 'idle-growth-assistant:ocr:'
const ocrCache = ocrPrefix + '__OCR_REVISION__'
const isOcr = (path) => path.startsWith('/assets/ocr/')
const ocrEntries = entries.filter(([path]) => isOcr(path))
const checkedRequest = ([path, integrity]) =>
  new Request(path, { integrity, cache: 'reload', redirect: 'error' })
let ocrDownload

async function serveOcr(path) {
  const cache = await caches.open(ocrCache)
  const hit = await cache.match(path)
  if (hit) return hit
  // The worker, engine and language data must be usable together after going offline.
  ocrDownload ??= cache.addAll(ocrEntries.map(checkedRequest)).finally(() => {
    ocrDownload = undefined
  })
  await ocrDownload
  return cache.match(path)
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName)
      try {
        // addAll commits the batch atomically. Integrity also rejects a 200 SPA fallback.
        await cache.addAll(
          entries.filter(([path]) => !isOcr(path)).map(checkedRequest),
        )
      } catch (error) {
        await caches.delete(cacheName)
        throw error
      }
    })(),
  )
})

// The browser activates an update after every client using the old worker closes.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(
        keys
          .filter(
            (key) =>
              (key.startsWith(cachePrefix) && key !== cacheName) ||
              (key.startsWith(ocrPrefix) && key !== ocrCache),
          )
          .map((key) => caches.delete(key)),
      )
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  const path =
    request.mode === 'navigate' && !url.pathname.split('/').pop().includes('.')
      ? '/index.html'
      : url.pathname
  if (!assets.has(path)) return
  if (isOcr(path)) {
    event.respondWith(serveOcr(path))
    return
  }
  event.respondWith(
    caches
      .open(cacheName)
      .then(async (cache) => (await cache.match(path)) ?? fetch(request)),
  )
})
