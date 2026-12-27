// Drei Handys mit Scan: erkennt das Spiel, wer getroffen wurde? Aufruf: npm run e2e
import { check, fire, fireUntil, phone, play, shot, step, text, until, URL } from './lib.mjs'

const CLOTHES = [
  { shirt: '#b02428', legs: '#303850' },
  { shirt: '#2848a0', legs: '#303850' },
  { shirt: '#2f8048', legs: '#77706a' },
]
const STRANGER = { shirt: '#d8c040', legs: '#d8d8d4' }
const at = (x, clothes) => ({ x: x - 0.045, y: -0.1, w: 0.09, h: 0.26, ...clothes })
/** Wer steht vor diesem Handy? */
const see = (p, ...people) => p.evaluate((list) => void (globalThis.rlsPeople = list), people)
const aim = (p, want) => until(p, (w) => document.querySelector('.cross').dataset.aim === w, want, 8000)
const count = (p, n) => until(p, (k) => document.querySelectorAll('.player').length === k, n, 30_000)
const life = (p) => p.textContent('.target em').then(Number)

await play(async () => {
  const [a, b, c] = [await phone(`${URL}&mock=test`), null, null]
  await a.tap('text=Raum erstellen')
  await a.tap('text=Verstanden')
  await a.waitForSelector('.qr svg', { timeout: 30_000 })
  const code = (await a.textContent('.big')).trim()
  const all = [a, b, c]
  for (const i of [1, 2]) {
    all[i] = await phone(`${URL}&mock=test#raum=${code}`)
    await all[i].tap(`text=Raum ${code} beitreten`)
    await all[i].tap('text=Verstanden')
    await count(all[i], i + 1)
  }
  await count(a, 3)
  await text(a, '.lobby', 'scannt seine Kleidung')
  step('Drei im Raum')

  await all[1].tap('.player >> nth=1')
  await all[1].fill('.name input', 'Fuchs')
  await all[1].tap('text=Speichern')
  await text(a, '.players', 'Fuchs')
  step('Name geändert')
  await shot(a, 'lobby-drei')

  // Der Host scannt die Gäste, ein Gast den Host
  await a.tap('.player >> nth=1')
  await a.tap('text=Kleidung scannen')
  await text(a, '.scan', 'Halt die Kamera')
  await shot(a, 'scan-leer')
  await see(a, at(0, CLOTHES[1]))
  await a.waitForSelector('.scan .primary:enabled', { timeout: 8000 })
  await a.tap('text=Scan starten')
  await a.waitForTimeout(2500)
  await shot(a, 'scan-laeuft')
  await text(a, '.scan h2', 'ist gescannt', 30_000)
  await shot(a, 'scan-fertig')
  step('Erster Scan fertig')
  await see(a, at(0, CLOTHES[2]))
  await a.tap('text=Weiter: Spieler 3')
  await a.waitForSelector('.scan .primary:enabled', { timeout: 8000 })
  await a.tap('text=Scan starten')
  await text(a, '.scan h2', 'ist gescannt', 30_000)
  await a.tap('text=Fertig')
  await see(all[1], at(0, CLOTHES[0]))
  await all[1].tap('.player >> nth=0')
  await all[1].tap('text=Kleidung scannen')
  await all[1].waitForSelector('.scan .primary:enabled', { timeout: 8000 })
  await all[1].tap('text=Scan starten')
  await text(all[1], '.scan h2', 'ist gescannt', 30_000)
  await all[1].tap('text=Fertig')
  await until(a, () => !document.querySelector('.player.todo') && document.querySelectorAll('.player .swatches').length === 3)
  await shot(a, 'lobby-gescannt')
  step('Alle gescannt')

  await a.tap('text=2 Teams')
  await text(all[2], '.players', 'Team B')
  await shot(a, 'lobby-teams')
  for (const p of all) await p.tap('.lobby .primary')
  // Erst der Countdown (gesperrt), dann die Runde
  await Promise.all(all.map((p) => p.waitForSelector('.playing .hud.unarmed', { timeout: 8000 })))
  await Promise.all(all.map((p) => until(p, () => document.querySelector('.playing .hud') && !document.querySelector('.hud').classList.contains('unarmed'), null, 25_000)))
  step('Runde läuft, Host und Spieler 3 gegen Fuchs')

  await see(a, at(0, CLOTHES[2]))
  await aim(a, 'mate')
  await shot(a, 'team')
  for (let i = 0; i < 3; i++) await fire(a), await a.waitForTimeout(300)
  await see(a, at(0, STRANGER))
  await aim(a, 'unknown')
  await shot(a, 'unsicher')
  for (let i = 0; i < 3; i++) await fire(a), await a.waitForTimeout(300)
  check((await life(all[1])) === 100 && (await life(all[2])) === 100, 'Team oder Fremder hat Schaden ausgelöst')
  step('Eigenes Team und Fremde zählen nicht')

  await see(a, at(0, CLOTHES[1]), at(0.16, CLOTHES[2]))
  await aim(a, 'body')
  await text(a, '.hud', 'Fuchs')
  await shot(a, 'gegner')
  await fireUntil(a, all[1], () => document.querySelector('.center').textContent.includes('Ausgeschaltet'), 60)
  await shot(a, 'abschuss')
  await shot(all[1], 'raus-drei')
  await text(a, '.clock span', 'Wir 1 : 0')
  await text(all[1], '.clock span', 'Wir 0 : 1')
  await text(all[2], '.feed', 'Fuchs erwischt')
  await shot(all[2], 'meldung')
  check((await life(all[2])) === 100, 'Falsche Person getroffen')
  step('Richtige Person ausgeschaltet, alle sehen es')

  await all[2].tap('.pause')
  await all[2].tap('text=Runde verlassen')
  await text(a, '.feed', 'verlassen', 5000)
  await aim(a, 'body')
  step('Einer geht, die Runde läuft weiter')
  await all[1].tap('.pause')
  await all[1].tap('text=Runde verlassen')
  await text(a, '.result', 'Gewonnen 1 : 0', 5000)
  check((await a.locator('.final tr').count()) === 4, 'Im Ergebnis fehlt jemand')
  await shot(a, 'ergebnis-drei')
  step('Ergebnis mit allen dreien')
})
