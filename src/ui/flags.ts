import { renderSVG } from 'uqr'
import { FLAG_CODE, flagText } from '../detect/flag'
import { TEAMS } from '../rules'
import { button, el } from './dom'

/** Flaggen anzeigen: ganzer Bildschirm auf einem übrigen Handy oder zum Ausdrucken */

const code = (team: number) => renderSVG(flagText(team), FLAG_CODE)

let lock: WakeLockSentinel | null = null
let shown = false
async function awake(): Promise<void> {
  try {
    if (shown && document.visibilityState === 'visible') lock = (await navigator.wakeLock?.request('screen')) ?? null
  } catch {
    // Nicht überall erlaubt, dann Bildschirmsperre selbst ausschalten
  }
}
document.addEventListener('visibilitychange', () => void awake())

export function flagsView(show: (cls: string, ...content: Node[]) => void, back: () => void): void {
  const card = el('div', 'card flags', '<h2>Flaggen</h2><p>Jedes Team braucht eine. Nehmt pro Team ein übriges Handy oder druckt sie aus. Stellt sie weit auseinander und gut sichtbar auf.</p>')
  const row = el('div', 'row')
  for (const t of [0, 1]) row.append(button(`flag t${t}`, `<b>Team ${TEAMS[t]}</b><small>hier anzeigen</small>`, () => wave(t)))
  const more = el('div', 'row')
  more.append(button('', 'Zurück', back), button('', 'Beide drucken', printFlags))
  card.append(row, more)
  show('dim', card)

  function wave(team: number): void {
    shown = true
    void awake()
    const close = () => {
      shown = false
      void lock?.release().catch(() => {})
      lock = null
      flagsView(show, back)
    }
    const page = el('div', 'text', `<h2>Flagge<br>Team ${TEAMS[team]}</h2><p>Helligkeit ganz hoch, Handy hinstellen und liegen lassen.</p>`)
    page.append(button('', 'Schließen', close))
    show(`banner-flag t${team}`, el('div', 'qr', code(team)), page)
  }
}

function printFlags(): void {
  document.querySelector('.sheets')?.remove()
  const sheets = el('div', 'sheets')
  for (const t of [0, 1]) sheets.append(el('section', '', `<h1>Flagge Team ${TEAMS[t]}</h1>${code(t)}<p>Real-Life-Shooter</p>`))
  document.body.append(sheets)
  // Kurz warten, bis die Seite steht. Aufräumen erst beim nächsten Mal, das iPhone druckt verzögert.
  setTimeout(() => window.print(), 60)
}
