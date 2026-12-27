// Macht das Spiel als App startbar, auch ohne Netz. FILES trägt vite.config.ts beim Bauen ein.
const CACHE = 'rls-app'
const KEEP = new Set(FILES)

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE)
      // Dateien alter Versionen wegräumen, die heißen nach jeder Änderung anders
      for (const r of await cache.keys()) if (new URL(r.url).pathname.includes('/assets/') && !KEEP.has(new URL(r.url).pathname)) await cache.delete(r)
      await self.clients.claim()
    })(),
  ),
)

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  // Die Erkennung hat ihren eigenen Speicher (src/detect/mediapipe.ts)
  if (/\.(tflite|wasm)$/.test(url.pathname)) return
  if (KEEP.has(url.pathname)) e.respondWith(stored(e.request))
  else e.respondWith(fresh(e.request))
})

/** Name enthält eine Prüfsumme, kann sich also nie ändern */
async function stored(req) {
  const cache = await caches.open(CACHE)
  const hit = await cache.match(req)
  if (hit) return hit
  const res = await fetch(req)
  if (res.ok) await cache.put(req, res.clone())
  return res
}

/** Immer zuerst das Neueste, nur ohne Netz aus dem Speicher */
async function fresh(req) {
  const cache = await caches.open(CACHE)
  try {
    const res = await fetch(req)
    if (res.ok) await cache.put(new URL(req.url).pathname, res.clone())
    return res
  } catch (err) {
    const hit = await cache.match(new URL(req.url).pathname)
    if (hit) return hit
    throw err
  }
}
