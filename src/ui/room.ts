import { renderSVG } from 'uqr'
import { twins } from '../combat/identify'
import { compareLooks } from '../detect/look'
import { MAX_NAME, MINUTES, missing, place, ranking, WIN_CAPS } from '../net/match'
import { hasTeams, type Mode, type PlayerInfo } from '../net/messages'
import type { Session } from '../net/session'
import { CODE_LENGTH, cleanCode } from '../net/transport'
import { TEAMS } from '../rules'
import { button, el } from './dom'
import { swatches } from './scan'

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

export interface RoomActions {
  leave(): void
  /** Auf einen Spieler getippt */
  pick(id: string): void
  /** Flaggen zeigen oder drucken */
  flags(): void
}

const MODE_NAMES: Record<Mode, string> = { ffa: 'Jeder für sich', teams: '2 Teams', ctf: 'Capture the Flag' }

/** Lobby und Ergebnis. Zeichnet nur neu, wenn sich etwas geändert hat. */
export class RoomView {
  readonly root = el('div', 'room')
  private seen = ''
  private copied = false

  constructor(
    private session: Session,
    private code: string,
    private act: RoomActions,
  ) {}

  update(trouble: string | null): void {
    const s = this.session
    const sig = JSON.stringify([s.phase, s.players, s.mode, s.teams, s.caps, s.minutes, s.connected, trouble, this.copied, [...s.looks.values()].map((l) => l.colors)])
    if (sig === this.seen) return
    this.seen = sig
    this.root.replaceChildren(s.phase === 'results' ? scoreBoard(s) : this.invite(), this.controls(trouble))
  }

  private invite(): HTMLElement {
    const box = el('div', 'invite')
    const host = this.session.isHost
    const found = this.session.players.length > 0
    box.append(el('p', '', host || found ? 'Raumcode' : 'Suche Raum'), el('strong', 'big', this.code))
    if (host) {
      box.append(el('div', 'qr', renderSVG(roomLink(this.code), { border: 2, ecc: 'M' })))
      box.append(button('', this.copied ? 'Link kopiert' : 'Link teilen', () => void this.share()))
    } else if (found) box.append(el('p', '', 'Verbunden. Der Host stellt Modus und Zeit ein.'))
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

  private controls(trouble: string | null): HTMLElement {
    const s = this.session
    const box = el('div', 'lobby')
    box.append(this.players())

    if (s.isHost) {
      const row = el('div', 'settings')
      row.append(
        segments(Object.entries(MODE_NAMES) as [Mode, string][], s.mode, (m) => s.setMode(m)),
        segments(MINUTES.map((m) => [m, `${m} min`] as [number, string]), s.minutes, (m) => s.setMinutes(m)),
      )
      box.append(row)
    } else if (s.players.length) box.append(el('p', 'rules', `${MODE_NAMES[s.mode]}, ${s.minutes} Minuten`))

    const hint = el('p', trouble ? 'warn' : '')
    hint.textContent = trouble ?? this.advice()
    box.append(hint)

    const me = s.self?.ready ?? false
    const row = el('div', 'row')
    const ready = button('primary', me ? 'Doch nicht bereit' : s.phase === 'results' ? 'Revanche' : 'Bereit', () => s.setReady(!me))
    ready.disabled = s.players.length < 2 || !s.connected
    row.append(button('', s.mode === 'ctf' ? 'Verlassen' : 'Raum verlassen', this.act.leave))
    if (s.mode === 'ctf') row.append(button('', 'Flaggen', this.act.flags))
    row.append(ready)
    box.append(row)
    return box
  }

  /** Was als Nächstes zu tun ist */
  private advice(): string {
    const s = this.session
    const what = missing(s.players, s.mode)
    if (what === 'players') return s.isHost ? 'Noch niemand da. Bis zu 6 Leute können mitspielen.' : 'Raum wird gesucht …'
    if (what === 'teams') return 'In jedem Team muss mindestens einer sein. Tippt auf euren Namen, um zu wechseln.'
    if (what === 'looks') return 'Tippt auf einen Namen und scannt seine Kleidung. Das kann einer für alle machen.'
    const pair = this.lookalikes()[0]
    if (pair) return twinText(s, pair)
    if (s.players.every((p) => p.ready)) return 'Gleich geht es los.'
    if (s.mode === 'ctf') return `Stellt je Team eine Flagge auf. Holt die fremde und bringt sie zu eurer: Kamera draufhalten reicht. Wer ${WIN_CAPS} hat, gewinnt.`
    return 'Tippt alle auf „Bereit“. Danach habt ihr 10 Sekunden, um euch zu verteilen.'
  }

  lookalikes(): ReturnType<typeof twins> {
    const s = this.session
    if (s.players.length <= 2) return []
    return twins(s.players.map((p) => ({ id: p.id, team: hasTeams(s.mode) ? p.team : null, look: s.looks.get(p.id) ?? null })), compareLooks).sort((a, b) => Number(b.serious) - Number(a.serious))
  }

  private players(): HTMLElement {
    const s = this.session
    const box = el('div', `players${hasTeams(s.mode) ? ' teams' : ''}`)
    if (hasTeams(s.mode)) {
      for (const t of [0, 1]) {
        const col = el('div', `team t${t}`, `<h3>Team ${TEAMS[t]}</h3>`)
        for (const p of s.players) if (p.team === t) col.append(this.card(p))
        box.append(col)
      }
    } else for (const p of s.players) box.append(this.card(p))
    return box
  }

  private card(p: PlayerInfo): HTMLElement {
    const s = this.session
    const many = s.players.length > 2
    const look = many ? s.looks.get(p.id) : undefined
    const b = button(`player${p.ready ? ' on' : ''}`, '<b></b><small></small>', () => this.act.pick(p.id))
    b.children[0].textContent = p.id === s.me ? `${p.name} (du)` : p.name
    const state = !p.online ? 'Verbindung weg' : many && !p.look ? 'noch nicht gescannt' : p.ready ? 'bereit' : 'nicht bereit'
    b.children[1].textContent = state
    if (many && !p.look) b.classList.add('todo')
    if (look) b.append(swatches(look))
    return b
  }
}

export function twinText(s: Session, pair: { a: string; b: string; serious: boolean }): string {
  const who = `${s.nameOf(pair.a)} und ${s.nameOf(pair.b)} sehen zu ähnlich aus.`
  return pair.serious ? `${who} Treffer zählen dann oft nicht. Einer sollte etwas anderes anziehen und neu gescannt werden.` : `${who} Treffer landen dann manchmal beim Falschen im Team, die Punkte stimmen trotzdem.`
}

/** Ergebnis der Runde mit Überschrift */
export function scoreBoard(s: Session): HTMLElement {
  const box = el('div', 'invite result')
  const all = s.standings
  const me = all.find((p) => p.id === s.me)
  let title = 'Runde vorbei'
  const ctf = s.mode === 'ctf'
  if (me && hasTeams(s.mode)) {
    const score = ctf ? s.caps : s.teams
    const diff = score[me.team] - score[1 - me.team]
    title = `${diff > 0 ? 'Gewonnen' : diff < 0 ? 'Verloren' : 'Unentschieden'} ${score[me.team]} : ${score[1 - me.team]}`
  } else if (me && all.length > 1) {
    const mine = place(me, all)
    const shared = all.filter((p) => place(p, all) === mine).length > 1
    title = mine > 1 ? (all.length > 2 ? `Platz ${mine}` : 'Verloren') : shared ? 'Unentschieden' : 'Gewonnen'
  }
  box.append(el('h2', '', title))
  const t = el('table', `final${all.length > 2 ? ' many' : ''}`, `<tr><th></th>${ctf ? '<th>Flaggen</th>' : ''}<th>Abschüsse</th><th>Tode</th>${ctf ? '' : '<th>Treffer</th>'}</tr>`)
  const rows = hasTeams(s.mode) ? [0, 1].flatMap((team) => ranking(all.filter((p) => p.team === team))) : ranking(all)
  for (const p of rows) {
    const tr = el('tr', `${p.id === s.me ? 'me' : ''}${hasTeams(s.mode) ? ` t${p.team}` : ''}`, `<td></td>${ctf ? `<td>${p.caps}</td>` : ''}<td>${p.kills}</td><td>${p.deaths}</td>${ctf ? '' : `<td>${p.shots ? Math.round((p.hits / p.shots) * 100) : 0} %</td>`}`)
    tr.children[0].textContent = p.name
    t.append(tr)
  }
  box.append(t)
  return box
}

/** Auf einen Spieler getippt: scannen, umbenennen, Team wechseln */
export function playerView(s: Session, id: string, act: { scan(): void; back(): void; rename(name: string): void }): HTMLElement {
  const p = s.players.find((x) => x.id === id)
  const card = el('div', 'card', '<h2></h2>')
  if (!p) {
    card.append(button('primary', 'Zurück', act.back))
    return card
  }
  const mine = id === s.me
  card.children[0].textContent = mine ? 'Dein Name' : p.name
  if (mine) {
    const form = el('form', 'row name')
    const input = el('input')
    Object.assign(input, { type: 'text', value: p.name, maxLength: MAX_NAME, autocomplete: 'off', spellcheck: false, enterKeyHint: 'done' })
    input.setAttribute('aria-label', 'Name')
    const save = el('button', '', 'Speichern')
    save.type = 'submit'
    form.append(input, save)
    form.addEventListener('submit', (e) => {
      e.preventDefault()
      input.blur()
      act.rename(input.value)
    })
    card.append(form)
    if (s.players.length > 2) card.append(el('p', '', p.look ? 'Du bist gescannt.' : 'Dich muss jemand anderes scannen: Auf seinem Handy deinen Namen antippen.'))
  } else {
    card.append(el('p', '', 'Das Handy merkt sich nur die Farben von Oberteil und Hose. Es wird kein Bild gespeichert oder verschickt.'), button('primary', p.look ? 'Neu scannen' : 'Kleidung scannen', act.scan))
  }
  if (hasTeams(s.mode) && (mine || s.isHost)) {
    card.append(
      button('', `In Team ${TEAMS[1 - p.team]} wechseln`, () => {
        s.setTeam(id, 1 - p.team)
        act.back()
      }),
    )
  }
  card.append(button('', 'Zurück', act.back))
  return card
}

function segments<T extends string | number>(list: [T, string][], now: T, pick: (v: T) => void): HTMLElement {
  const seg = el('div', 'segments')
  for (const [v, text] of list) {
    const b = button(v === now ? 'on' : '', text, () => pick(v))
    b.setAttribute('aria-pressed', String(v === now))
    seg.append(b)
  }
  return seg
}
