import type { PlayerInfo, Phase, Snapshot } from './messages'

export const COUNTDOWN_MS = 10_000
export const MAX_PLAYERS = 2
/** So lange wartet die Runde auf jemanden, dessen Verbindung weg ist */
export const REJOIN_MS = 15_000
export const MINUTES = [3, 5, 10]

interface Player extends PlayerInfo {
  lostAt: number
}

/**
 * Uhr und Punktestand. Läuft nur beim Host, alle anderen bekommen Snapshots.
 * Arbeitet mit einer Spielerliste, damit später mehr als zwei mitspielen können.
 */
export class Match {
  phase: Phase = 'lobby'
  minutes = 5
  round = 0
  private left = 0
  private last = 0
  private players: Player[] = []
  private deaths = new Set<string>()

  /** false = Raum voll */
  join(id: string): boolean {
    const known = this.players.find((p) => p.id === id)
    if (known) {
      known.online = true
      return true
    }
    if (this.players.length >= MAX_PLAYERS || this.phase === 'countdown' || this.phase === 'running') return false
    this.players.push({ id, ready: false, online: true, lostAt: 0, kills: 0, deaths: 0, shots: 0, hits: 0 })
    return true
  }

  leave(id: string): void {
    this.players = this.players.filter((p) => p.id !== id)
    if (this.phase === 'countdown' || this.phase === 'running') this.finish()
    else if (this.phase === 'results') this.phase = 'lobby'
    for (const p of this.players) p.ready = false
  }

  lost(id: string, now: number): void {
    const p = this.players.find((x) => x.id === id)
    if (!p || !p.online) return
    p.online = false
    p.ready = false
    p.lostAt = now
  }

  ready(id: string, ready: boolean): void {
    const p = this.players.find((x) => x.id === id)
    if (!p || (this.phase !== 'lobby' && this.phase !== 'results')) return
    p.ready = ready
    if (this.players.length >= 2 && this.players.every((x) => x.ready && x.online)) this.begin()
  }

  setMinutes(m: number): void {
    if (MINUTES.includes(m) && (this.phase === 'lobby' || this.phase === 'results')) this.minutes = m
  }

  stats(id: string, shots: number, hits: number, round: number): void {
    const p = this.players.find((x) => x.id === id)
    if (!p || round !== this.round) return
    // Zähler steigen nur, verspätete Meldungen ändern nichts
    p.shots = Math.max(p.shots, shots)
    p.hits = Math.max(p.hits, hits)
  }

  /** Abschuss zählen. deathId schützt vor doppelter Meldung. */
  death(deathId: string, victim: string, by: string, round: number): boolean {
    if (this.phase !== 'running' || round !== this.round || this.deaths.has(deathId)) return false
    const v = this.players.find((p) => p.id === victim)
    if (!v) return false
    this.deaths.add(deathId)
    v.deaths++
    const k = this.players.find((p) => p.id === by)
    if (k && k !== v) k.kills++
    return true
  }

  get paused(): boolean {
    return (this.phase === 'countdown' || this.phase === 'running') && this.players.some((p) => !p.online)
  }

  tick(now: number): void {
    // Große Sprünge heißen: Handy des Hosts war eingefroren, die Runde stand
    const dt = this.last ? Math.min(1000, Math.max(0, now - this.last)) : 0
    this.last = now
    for (const p of [...this.players]) if (!p.online && now - p.lostAt > REJOIN_MS) this.leave(p.id)
    if (this.paused || (this.phase !== 'countdown' && this.phase !== 'running')) return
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
      left: Math.max(0, Math.round(this.left)),
      minutes: this.minutes,
      round: this.round,
      paused: this.paused,
      players: this.players.map(({ lostAt: _, ...p }) => p),
    }
  }

  private begin(): void {
    this.phase = 'countdown'
    this.left = COUNTDOWN_MS
    this.round++
    this.deaths.clear()
    for (const p of this.players) Object.assign(p, { ready: false, kills: 0, deaths: 0, shots: 0, hits: 0 })
  }

  private finish(): void {
    this.phase = 'results'
    this.left = 0
    for (const p of this.players) p.ready = false
  }
}
