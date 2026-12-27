// Gemeinsames für die Tests mit mehreren Browserfenstern: echte Verbindung über einen
// eigenen Vermittlungsdienst auf diesem Rechner, erfundene Personen statt Kamera.
// Braucht ein installiertes Playwright.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PeerServer } from 'peer'
import { encode } from 'uqr'

const { chromium } = createRequire(import.meta.url)('playwright')
// Nie endlos hängen
setTimeout(() => (console.log('Abbruch: zu lange'), process.exit(1)), 150_000).unref()
const shots = process.env.SHOTS
// Eigene Ports, damit alle Tests gleichzeitig laufen können
const nr = Math.max(0, ['duel.mjs', 'group.mjs', 'flag.mjs'].findIndex((f) => process.argv[1].endsWith(f)))
const PEER = 9123 + nr
// E2E_ECHT=1: über den echten öffentlichen Dienst verbinden
const real = process.env.E2E_ECHT === '1'
const WEB = (real ? 5312 : 5311) + nr * 2
if (!real) process.env.VITE_PEER = `localhost:${PEER}`
const { build, preview } = await import('vite')

const outDir = await mkdtemp(join(tmpdir(), 'rls-e2e-'))
const http = real ? null : await new Promise((ok, fail) => PeerServer({ port: PEER, host: '127.0.0.1', path: '/' }, ok).on('error', fail))
await build({ logLevel: 'error', build: { outDir, emptyOutDir: true } })
const web = await preview({ logLevel: 'error', build: { outDir }, preview: { port: WEB, strictPort: true } })
export const URL = `http://localhost:${WEB}/HANDYSPIEL-RL_SHOOTER/?debug=1`

const film = nr === 2 ? await flagFilm(join(outDir, 'flagge.y4m')) : null
const browser = await chromium.launch({
  args: [...(film ? [`--use-file-for-fake-video-capture=${film}`] : []), '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns'],
})
let failed = false
export const step = (t) => console.log(`${((performance.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${t}`)
const t0 = performance.now()

export async function phone(url) {
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, permissions: ['camera'] })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => ((failed = true), console.log('FEHLER in der Seite:', e.message)))
  p.on('console', (m) => m.type() === 'error' && !/ERR_|WebSocket/.test(m.text()) && console.log('Konsole:', m.text().slice(0, 300)))
  await p.goto(url)
  return p
}
export const until = (p, fn, arg, timeout = 20_000) => p.waitForFunction(fn, arg, { timeout })
export const text = (p, sel, want, timeout) => until(p, ([s, w]) => document.querySelector(s)?.textContent.includes(w), [sel, want], timeout)
export const hp = (p) => p.textContent('.target em').then(Number)
export const points = (p) => p.textContent('.clock span')
export const weapon = (p, name) => p.dispatchEvent(`[aria-label="${name}"]`, 'pointerdown')
export async function fire(p, ms = 60) {
  const e = { pointerId: 7, isPrimary: true, bubbles: true }
  await p.dispatchEvent('.fire', 'pointerdown', e)
  await p.waitForTimeout(ms)
  await p.dispatchEvent('.fire', 'pointerup', e)
}
/** Schießen, bis die Bedingung beim anderen gilt */
export async function fireUntil(p, other, done, tries = 40) {
  for (let i = 0; i < tries; i++) {
    await fire(p)
    await p.waitForTimeout(250)
    if (await other.evaluate(done)) return
  }
  throw new Error('Kein Treffer angekommen')
}
export const shot = (p, name) => shots && p.screenshot({ path: join(shots, `${name}.png`) })
export const check = (ok, what) => {
  if (!ok) throw new Error(what)
}


/** Ablauf ausführen, bei Fehlern den Zustand aller Handys zeigen, danach aufräumen */
export async function play(story) {
  try {
    await story()
} catch (e) {
    failed = true
    console.log('FEHLER:', e.message)
    for (const [i, c] of browser.contexts().entries())
      for (const p of c.pages()) {
        console.log(`Handy ${i + 1}:`, await p.evaluate(() => [document.querySelector('.debug pre')?.textContent, document.querySelector('.hud')?.className, document.querySelector('.cross')?.dataset.aim].join(' | ')))
        await shot(p, `fehler-${i + 1}`)
      }
  }
  await browser.close()
  await web.close()
  http?.close()
  await rm(outDir, { recursive: true, force: true })
  console.log(failed ? 'NICHT bestanden' : 'Bestanden')
  process.exit(failed ? 1 : 0)
}

/** Film für die falsche Kamera: Flagge von Team A hängt etwas schief an einer Wand */
async function flagFilm(path) {
  const { data, size } = encode('RLS-FLAGGE-A', { border: 2, ecc: 'H', minVersion: 2 })
  const [w, h, px] = [1280, 720, 7]
  const luma = Buffer.alloc(w * h, 120)
  const [c, s] = [Math.cos(0.12), Math.sin(0.12)]
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = (c * (x - w / 2) + s * (y - h / 2)) / px + size / 2
      const v = (c * (y - h / 2) - s * (x - w / 2)) / px + size / 2
      if (u >= 0 && v >= 0 && u < size && v < size) luma[y * w + x] = data[Math.floor(v)][Math.floor(u)] ? 40 : 220
    }
  const frame = Buffer.concat([Buffer.from('FRAME\n'), luma, Buffer.alloc((w * h) / 2, 128)])
  await writeFile(path, Buffer.concat([Buffer.from(`YUV4MPEG2 W${w} H${h} F30:1 Ip A1:1 C420jpeg\n`), frame, frame]))
  return path
}
