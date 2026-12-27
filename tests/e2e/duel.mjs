// Zwei Browserfenster spielen gegeneinander: echte Verbindung über einen eigenen
// Vermittlungsdienst auf diesem Rechner, erfundene Personen statt Kamera.
// Aufruf: npm run e2e (braucht ein installiertes Playwright)
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PeerServer } from 'peer'

const { chromium } = createRequire(import.meta.url)('playwright')
// Nie endlos hängen
setTimeout(() => (console.log('Abbruch: zu lange'), process.exit(1)), 100_000).unref()
const shots = process.env.SHOTS
const PEER = 9123
// E2E_ECHT=1: über den echten öffentlichen Dienst verbinden
const real = process.env.E2E_ECHT === '1'
const WEB = real ? 5312 : 5311
if (!real) process.env.VITE_PEER = `localhost:${PEER}`
const { build, preview } = await import('vite')

const outDir = await mkdtemp(join(tmpdir(), 'rls-e2e-'))
const http = real ? null : await new Promise((ok, fail) => PeerServer({ port: PEER, host: '127.0.0.1', path: '/' }, ok).on('error', fail))
await build({ logLevel: 'error', build: { outDir, emptyOutDir: true } })
const web = await preview({ logLevel: 'error', build: { outDir }, preview: { port: WEB, strictPort: true } })
const URL = `http://localhost:${WEB}/HANDYSPIEL-RL_SHOOTER/?mock=still&debug=1`

const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns'],
})
let failed = false
const step = (t) => console.log(`${((performance.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${t}`)
const t0 = performance.now()

async function phone(url) {
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, permissions: ['camera'] })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => ((failed = true), console.log('FEHLER in der Seite:', e.message)))
  p.on('console', (m) => m.type() === 'error' && !/ERR_|WebSocket/.test(m.text()) && console.log('Konsole:', m.text().slice(0, 300)))
  await p.goto(url)
  return p
}
const until = (p, fn, arg, timeout = 20_000) => p.waitForFunction(fn, arg, { timeout })
const text = (p, sel, want, timeout) => until(p, ([s, w]) => document.querySelector(s)?.textContent.includes(w), [sel, want], timeout)
const hp = (p) => p.textContent('.target em').then(Number)
const points = (p) => p.textContent('.clock span')
const weapon = (p, name) => p.dispatchEvent(`[aria-label="${name}"]`, 'pointerdown')
async function fire(p, ms = 60) {
  const e = { pointerId: 7, isPrimary: true, bubbles: true }
  await p.dispatchEvent('.fire', 'pointerdown', e)
  await p.waitForTimeout(ms)
  await p.dispatchEvent('.fire', 'pointerup', e)
}
/** Schießen, bis die Bedingung beim anderen gilt */
async function fireUntil(p, other, done, tries = 40) {
  for (let i = 0; i < tries; i++) {
    await fire(p)
    await p.waitForTimeout(250)
    if (await other.evaluate(done)) return
  }
  throw new Error('Kein Treffer angekommen')
}
const shot = (p, name) => shots && p.screenshot({ path: join(shots, `${name}.png`) })
const check = (ok, what) => {
  if (!ok) throw new Error(what)
}

try {
  const a = await phone(URL)
  await shot(a, 'start')
  await a.tap('text=Raum erstellen')
  await a.tap('text=Verstanden')
  await a.waitForSelector('.qr svg', { timeout: 30_000 })
  const code = (await a.textContent('.big')).trim()
  await shot(a, 'lobby-host')
  step(`Raum ${code} erstellt`)

  const b = await phone(`${URL}#raum=${code}`)
  await b.tap(`text=Raum ${code} beitreten`)
  await b.tap('text=Verstanden')
  await Promise.all([a, b].map((p) => text(p, '.invite', 'Verbunden', 30_000)))
  await shot(b, 'lobby-gast')
  step('Verbunden')

  await a.tap('text=3 min')
  await text(b, '.menu', '3 Minuten')
  await a.tap('.menu .primary')
  await b.tap('.menu .primary')
  await Promise.all([a, b].map((p) => p.waitForSelector('.playing .hud', { timeout: 5000 })))
  await a.waitForTimeout(500)
  await shot(a, 'countdown')
  await Promise.all([a, b].map((p) => until(p, () => !document.querySelector('.hud').classList.contains('unarmed'), null, 15_000)))
  step('Runde läuft')

  await fireUntil(a, b, () => Number(document.querySelector('.target em').textContent) < 100)
  await shot(b, 'getroffen')
  step(`Gast getroffen, Leben ${await hp(b)}`)
  await weapon(b, 'Sturmgewehr')
  await fireUntil(b, a, () => Number(document.querySelector('.target em').textContent) < 100)
  step(`Host getroffen, Leben ${await hp(a)}`)

  await weapon(a, 'Schrotflinte')
  await fireUntil(a, b, () => document.querySelector('.center').textContent.includes('Ausgeschaltet'), 60)
  await shot(b, 'raus')
  await Promise.all([text(a, '.clock span', 'Du 1 : 0'), text(b, '.clock span', 'Du 0 : 1')])
  step(`Abschuss gezählt: ${await points(a)} / ${await points(b)}`)
  await until(b, () => document.querySelector('.target em').textContent === '100' && !document.querySelector('.hud').classList.contains('unarmed'), null, 8000)
  step('Gast ist wieder dabei')

  await b.reload()
  await text(a, '.center', 'Verbindung weg', 12_000)
  await shot(a, 'pause')
  step('Gast lädt neu, Runde steht')
  await b.tap(`text=Raum ${code} beitreten`)
  await text(b, '.clock span', 'Du 0 : 1', 25_000)
  await until(a, () => !document.querySelector('.center').textContent, null, 5000)
  step('Gast ist zurück, Stand erhalten')

  const time = await a.textContent('.clock strong')
  await b.tap('.pause')
  await b.tap('text=Runde verlassen')
  await text(a, '.invite', 'Gewonnen', 5000)
  await text(a, '.final', 'Gegner', 2000)
  await shot(a, 'ergebnis')
  check(/^2:[0-5]\d$/.test(time), `Uhr zeigt ${time}`)
  step(`Gast weg, Host sieht das Ergebnis (Uhr stand auf ${time})`)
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
