// Gemeinsames für die Tests mit mehreren Browserfenstern: echte Verbindung über einen
// eigenen Vermittlungsdienst auf diesem Rechner, erfundene Personen statt Kamera.
// Braucht ein installiertes Playwright.
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PeerServer } from 'peer'

const { chromium } = createRequire(import.meta.url)('playwright')
// Nie endlos hängen
setTimeout(() => (console.log('Abbruch: zu lange'), process.exit(1)), 150_000).unref()
const shots = process.env.SHOTS
// Eigene Ports, damit beide Tests gleichzeitig laufen können
const second = process.argv[1].endsWith('group.mjs')
const PEER = second ? 9124 : 9123
// E2E_ECHT=1: über den echten öffentlichen Dienst verbinden
const real = process.env.E2E_ECHT === '1'
const WEB = (real ? 5312 : 5311) + (second ? 2 : 0)
if (!real) process.env.VITE_PEER = `localhost:${PEER}`
const { build, preview } = await import('vite')

const outDir = await mkdtemp(join(tmpdir(), 'rls-e2e-'))
const http = real ? null : await new Promise((ok, fail) => PeerServer({ port: PEER, host: '127.0.0.1', path: '/' }, ok).on('error', fail))
await build({ logLevel: 'error', build: { outDir, emptyOutDir: true } })
const web = await preview({ logLevel: 'error', build: { outDir }, preview: { port: WEB, strictPort: true } })
export const URL = `http://localhost:${WEB}/HANDYSPIEL-RL_SHOOTER/?debug=1`

const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns'],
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
