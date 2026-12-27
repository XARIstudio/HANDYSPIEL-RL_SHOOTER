import { renderSVG } from 'uqr'
import { MINUTES } from '../net/match'
import type { PlayerInfo } from '../net/messages'
import type { Session } from '../net/session'
import { CODE_LENGTH, cleanCode } from '../net/transport'
import { button, el } from './dom'

/** Der Code steht hinter dem #, geht also nie an einen Server. */
export function roomLink(code: string): string {
  return `${location.origin}${location.pathname}#raum=${code}`
}

export function roomFromLink(): string | null {
  return cleanCode(/^#raum=(.+)$/.exec(location.hash)?.[1] ?? null)
}

export function joinView(join: (code: string) => void, back: () => void): HTMLElement {
  const form = el('form', 'card join', '<h2>Raum beitreten</h2><p>Gib den Code ein, der auf dem anderen Handy steht.</p>')
  const input = el('input', 'code')
  Object.assign(input, { type: 'text', autocomplete: 'off', spellcheck: false, maxLength: CODE_LENGTH + 2, placeholder: 'CODE', enterKeyHint: 'go' })
  input.setAttribute('autocapitalize', 'characters')
  input.setAttribute('autocorrect', 'off')
  input.setAttribute('aria-label', 'Raumcode')
  const go = el('button', 'primary', 'Beitreten')
  go.type = 'submit'
  const hint = el('p', 'warn')
  input.addEventListener('input', () => {
    input.value = input.value.toUpperCase()
    hint.textContent = ''
  })
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    const code = cleanCode(input.value)
    if (code) {
      input.blur()
      join(code)
    } else hint.textContent = `Der Code hat ${CODE_LENGTH} Zeichen, ohne I, L, O, 0 und 1.`
  })
  const row = el('div', 'row')
  row.append(button('', 'Zurück', back), go)
  form.append(input, hint, row)
  setTimeout(() => input.focus(), 50)
  return form
}

/** Lobby und Ergebnis. Zeichnet nur neu, wenn sich etwas geändert hat. */
export class RoomView {
  readonly root = el('div', 'room')
  private seen = ''
  private copied = false

  constructor(
    private session: Session,
    private code: string,
    private leave: () => void,
  ) {}

  update(trouble: string | null): void {
    const s = this.session
    const sig = JSON.stringify([s.phase, s.players, s.minutes, s.connected, trouble, this.copied])
    if (sig === this.seen) return
    this.seen = sig
    this.root.replaceChildren(s.phase === 'results' ? this.score() : this.invite(), this.controls(trouble))
  }

  private invite(): HTMLElement {
    const box = el('div', 'invite')
    if (this.session.rival) {
      box.append(el('h2', '', 'Verbunden'), el('p', '', 'Tippt beide auf „Bereit“. Danach habt ihr 10 Sekunden, um euch zu verteilen.'))
      return box
    }
    box.append(el('p', '', this.session.isHost ? 'Raumcode' : 'Suche Raum'), el('strong', 'big', this.code))
    if (this.session.isHost) {
      box.append(el('div', 'qr', renderSVG(roomLink(this.code), { border: 2, ecc: 'M' })))
      box.append(button('', this.copied ? 'Link kopiert' : 'Link teilen', () => void this.share()))
    }
    return box
  }

  private async share(): Promise<void> {
    const url = roomLink(this.code)
    try {
      if (navigator.share) return await navigator.share({ title: 'Real-Life-Shooter', text: `Komm in meinen Raum: ${this.code}`, url })
      await navigator.clipboard.writeText(url)
      this.copied = true
      this.seen = ''
    } catch {
      // abgebrochen
    }
  }

  private score(): HTMLElement {
    const { self, lastRival: rival } = this.session
    const box = el('div', 'invite')
    const diff = (self?.kills ?? 0) - (rival?.kills ?? 0)
    box.append(el('h2', '', !rival ? 'Runde vorbei' : diff > 0 ? 'Gewonnen' : diff < 0 ? 'Verloren' : 'Unentschieden'), scoreTable(self, rival))
    return box
  }

  private controls(trouble: string | null): HTMLElement {
    const s = this.session
    const box = el('div', 'menu')
    const me = s.self?.ready ?? false
    const status = el('div', 'players')
    status.append(line('Du', me ? 'bereit' : 'nicht bereit', me))
    status.append(s.rival ? line('Gegner', s.rival.ready ? 'bereit' : 'nicht bereit', s.rival.ready) : line('Gegner', s.isHost ? 'noch nicht da' : 'wird gesucht …', false))
    box.append(status)
    if (s.isHost) {
      const seg = el('div', 'segments')
      for (const m of MINUTES) {
        const b = button(m === s.minutes ? 'on' : '', `${m} min`, () => s.setMinutes(m))
        b.setAttribute('aria-pressed', String(m === s.minutes))
        seg.append(b)
      }
      box.append(seg)
    } else if (s.rival) box.append(el('p', '', `Runde: ${s.minutes} Minuten`))
    if (trouble) {
      const p = el('p', 'warn')
      p.textContent = trouble
      box.append(p)
    }
    const ready = button('primary', me ? 'Doch nicht bereit' : s.phase === 'results' ? 'Revanche' : 'Bereit', () => s.setReady(!me))
    ready.disabled = !s.rival || !s.connected
    box.append(ready, button('', 'Raum verlassen', this.leave))
    return box
  }
}

export function scoreTable(self: PlayerInfo | undefined, rival: PlayerInfo | undefined): HTMLElement {
  const t = el('table', 'final', '<tr><th></th><th>Abschüsse</th><th>Tode</th><th>Trefferquote</th></tr>')
  for (const [name, p] of [['Du', self], ['Gegner', rival]] as const) {
    if (p) t.append(el('tr', '', `<td>${name}</td><td>${p.kills}</td><td>${p.deaths}</td><td>${p.shots ? Math.round((p.hits / p.shots) * 100) : 0} %</td>`))
  }
  return t
}

function line(name: string, text: string, on: boolean): HTMLElement {
  return el('div', on ? 'on' : '', `<b>${name}</b><span>${text}</span>`)
}
