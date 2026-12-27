import { hasTeams, type Mode, type PlayerInfo, type Phase, type Snapshot } from './messages'

export const COUNTDOWN_MS = 10_000
export const MAX_PLAYERS = 6
/** So lange wartet eine Runde, die ohne die fehlende Person nicht weitergehen kann */
export const REJOIN_MS = 15_000
/** So lange bleibt der Platz frei, wenn die anderen weiterspielen können */
export const AWAY_MS = 60_000
export const MINUTES = [3, 5, 10]
export const MAX_NAME = 12
/** Wer so viele Flaggen geholt hat, gewinnt sofort */
export const WIN_CAPS = 3

interface Player extends PlayerInfo {
  lostAt: number
}

/** Uhr, Teams und Punktestand. Läuft nur beim Host, alle anderen bekommen Snapshots. */
export class Match {
  phase: Phase = 'lobby'
  mode: Mode = 'ffa'
  minutes = 5
  round = 0
  private left = 0
  private last = 0
  private players: Player[] = []
  private teamKills: [number, number] = [0, 0]
  private caps: [number, number] = [0, 0]
  private flags: [string | null, string | null] = [null, null]
  private deaths = new Set<string>()

  join(id: string, name = ''): 'ok' | 'full' | 'busy' {
    const known = this.find(id)
    if (known) {
      known.online = true
      if (name) known.name = cleanName(name)
      return 'ok'
    }
    if (this.live) return 'busy'
    if (this.players.length >= MAX_PLAYERS) return 'full'
    let n = 1
    while (this.players.some((p) => p.name === `Spieler ${n}`)) n++
    const team = this.size(0) <= this.size(1) ? 0 : 1
    this.players.push({ id, name: cleanName(name) || `Spieler ${n}`, team, look: 0, ready: false, online: true, played: false, lostAt: 0, kills: 0, deaths: 0, shots: 0, hits: 0, caps: 0 })
    return 'ok'
  }

  leave(id: string): void {
    if (!this.find(id)) return
    this.dropFlag(id)
    this.players = this.players.filter((p) => p.id !== id)
    if (this.live) {
      // Zu dritt oder mehr geht es ohne die Person weiter
      if (!this.viable) this.finish()
      return
    }
    if (this.phase === 'results' && this.players.length < 2) this.phase = 'lobby'
    for (const p of this.players) p.ready = false
  }

  lost(id: string, now: number): void {
    const p = this.find(id)
    if (!p || !p.online) return
    p.online = false
    p.ready = false
    // Wer weg ist, kann nicht getroffen werden, also auch keine Flagge festhalten
    this.dropFlag(id)
    p.lostAt = now
  }

  ready(id: string, ready: boolean): void {
    const p = this.find(id)
    if (!p || this.live) return
    p.ready = ready
    this.maybeBegin()
  }

  rename(id: string, name: string): void {
    const p = this.find(id)
    if (p && cleanName(name)) p.name = cleanName(name)
  }

  /** Aussehen ist gescannt */
  scanned(id: string): void {
    const p = this.find(id)
    if (!p) return
    p.look++
    this.maybeBegin()
  }

  setTeam(id: string, team: number): void {
    const p = this.find(id)
    if (!p || this.live || (team !== 0 && team !== 1)) return
    p.team = team
    this.maybeBegin()
  }

  setMode(mode: Mode): void {
    if (this.live || mode === this.mode) return
    this.mode = mode
    for (const p of this.players) p.ready = false
  }

  setMinutes(m: number): void {
    if (MINUTES.includes(m) && !this.live) this.minutes = m
  }

  stats(id: string, shots: number, hits: number, round: number): void {
    const p = this.find(id)
    if (!p || round !== this.round) return
    // Zähler steigen nur, verspätete Meldungen ändern nichts
    p.shots = Math.max(p.shots, shots)
    p.hits = Math.max(p.hits, hits)
  }

  /** Abschuss zählen. deathId schützt vor doppelter Meldung. */
  death(deathId: string, victim: string, by: string, round: number): boolean {
    if (this.phase !== 'running' || round !== this.round || this.deaths.has(deathId)) return false
    const v = this.find(victim)
    if (!v) return false
    this.deaths.add(deathId)
    v.deaths++
    this.dropFlag(victim)
    const k = this.find(by)
    if (k && k !== v && !(hasTeams(this.mode) && k.team === v.team)) {
      k.kills++
      this.teamKills[k.team]++
    }
    return true
  }

  /**
   * Spieler steht vor der Flagge von team. Fremde Flagge: mitnehmen. Eigene, mit der fremden
   * in der Tasche: Punkt. Mehrfach gemeldet ändert nichts.
   */
  touch(id: string, team: number, round: number): boolean {
    const p = this.find(id)
    if (this.mode !== 'ctf' || this.phase !== 'running' || this.paused || round !== this.round || !p?.online || (team !== 0 && team !== 1)) return false
    if (team !== p.team) {
      if (this.flags[team] !== null) return false
      this.flags[team] = id
      return true
    }
    const other = 1 - team
    if (this.flags[other] !== id) return false
    this.flags[other] = null
    p.caps++
    if (++this.caps[p.team] >= WIN_CAPS) this.finish()
    return true
  }

  /** Flagge ist sofort wieder zu Hause, sonst müsste man sie am Boden suchen */
  private dropFlag(id: string): void {
    for (const t of [0, 1]) if (this.flags[t] === id) this.flags[t] = null
  }

  /** Steht nur, wenn ohne die Fehlenden kein Gegner mehr da ist */
  get paused(): boolean {
    return this.live && !enough(this.players.filter((p) => p.online), this.mode)
  }

  tick(now: number): void {
    // Große Sprünge heißen: Handy des Hosts war eingefroren, die Runde stand
    const dt = this.last ? Math.min(1000, Math.max(0, now - this.last)) : 0
    this.last = now
    const wait = this.paused ? REJOIN_MS : AWAY_MS
    for (const p of [...this.players]) if (!p.online && now - p.lostAt > wait) this.leave(p.id)
    if (this.paused || !this.live) return
    this.left -= dt
    if (this.left > 0) return
    if (this.phase === 'countdown') {
      this.phase = 'running'
      this.left = this.minutes * 60_000
    } else this.finish()
  }

  snapshot(): Snapshot {
    return {
      phase: this.phase,
      mode: this.mode,
      left: Math.max(0, Math.round(this.left)),
      minutes: this.minutes,
      round: this.round,
      paused: this.paused,
      teams: [...this.teamKills],
      caps: [...this.caps],
      flags: [...this.flags],
      players: this.players.map(({ lostAt: _, ...p }) => p),
    }
  }

  private get live(): boolean {
    return this.phase === 'countdown' || this.phase === 'running'
  }

  private get viable(): boolean {
    return enough(this.players, this.mode)
  }

  private find(id: string): Player | undefined {
    return this.players.find((p) => p.id === id)
  }

  private size(team: number): number {
    return this.players.filter((p) => p.team === team).length
  }

  private maybeBegin(): void {
    if (this.live || missing(this.players, this.mode) || !this.players.every((p) => p.ready && p.online)) return
    this.phase = 'countdown'
    this.left = COUNTDOWN_MS
    this.round++
    this.deaths.clear()
    this.teamKills = [0, 0]
    this.caps = [0, 0]
    this.flags = [null, null]
    for (const p of this.players) Object.assign(p, { ready: false, played: true, kills: 0, deaths: 0, shots: 0, hits: 0, caps: 0 })
  }

  private finish(): void {
    this.phase = 'results'
    this.left = 0
    this.flags = [null, null]
    for (const p of this.players) p.ready = false
  }
}

function enough(players: { team: number }[], mode: Mode): boolean {
  return players.length >= 2 && (mode === 'ffa' || (players.some((p) => p.team === 0) && players.some((p) => p.team === 1)))
}

/** Was vor dem Start noch fehlt. Zu zweit muss niemand gescannt werden: Wer im Bild ist, ist der Gegner. */
export function missing(players: PlayerInfo[], mode: Mode): 'players' | 'teams' | 'looks' | null {
  if (players.length < 2) return 'players'
  if (!enough(players, mode)) return 'teams'
  return players.length > 2 && players.some((p) => !p.look) ? 'looks' : null
}

export function cleanName(text: string): string {
  return [...text.replace(/[\p{C}\s]+/gu, ' ').trim()].slice(0, MAX_NAME).join('').trim()
}

/** Bester zuerst: Abschüsse, dann weniger Tode */
export function ranking(players: PlayerInfo[]): PlayerInfo[] {
  return [...players].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)
}

/** Platz ab 1. Gleicher Stand = gleicher Platz. */
export function place(p: PlayerInfo, players: PlayerInfo[]): number {
  return 1 + players.filter((o) => o.kills > p.kills || (o.kills === p.kills && o.deaths < p.deaths)).length
}
