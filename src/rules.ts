import type { HitResult } from './combat/hit'
import { Health } from './combat/health'
import { WEAPONS, type WeaponId } from './combat/weapons'
import type { Suspect } from './combat/identify'
import { place } from './net/match'
import type { Session } from './net/session'

/** Jede Person im Bild zählt als Ziel (solo und zu zweit) */
export const ANYONE = '*'
export const TEAMS = ['A', 'B'] as const
/** mate = im eigenen Team, unknown = nicht erkannt, wer das ist */
export type TargetState = 'up' | 'down' | 'safe' | 'mate' | 'unknown'

export type RuleEvent = { type: 'burn'; damage: number } | { type: 'kill'; text: string }

export type Status =
  | { kind: 'solo'; hp: number; kills: number; shots: number; hits: number }
  | { kind: 'duel'; hp: number; points: string; left: number; safe: boolean; alive: boolean }

/** Was ein Treffer bewirkt. Einmal fürs Solo-Üben, einmal mit anderen. who = Spieler, ANYONE oder null (nicht erkannt) */
export interface Rules {
  /** Darf gerade geschossen werden? */
  readonly armed: boolean
  /** Wer im Bild sein könnte. null = nicht unterscheiden, jede Person ist ein Ziel */
  readonly suspects: Suspect[] | null
  readonly myTeam: number | null
  state(who: string | null): TargetState
  /** Leer = keinen Namen zeigen */
  name(who: string | null): string
  burning(who: string | null): boolean
  shot(hit: boolean): void
  /** Feuerball trifft erst nach dem Flug */
  lateHit(): void
  strike(who: string | null, h: HitResult, weapon: WeaponId): 'hit' | 'kill' | 'nothing'
  /** Feuerball fliegt auf eine Person zu */
  warn(who: string | null, ms: number): void
  tick(now: number): RuleEvent[]
  status(now: number): Status
}

const DOWN_MS = 1500

/** Solo: Jede Person ist ein Übungsziel mit 100 Leben. */
export class Training implements Rules {
  readonly armed = true
  readonly suspects = null
  readonly myTeam = null
  private dummy = new Health()
  private downUntil = 0
  private kills = 0
  private shots = 0
  private hits = 0

  state(): 'up' | 'down' {
    return this.downUntil ? 'down' : 'up'
  }
  name(): string {
    return ''
  }
  burning(): boolean {
    return this.dummy.burning
  }
  shot(hit: boolean): void {
    this.shots++
    if (hit) this.hits++
  }
  lateHit(): void {
    this.hits++
  }
  warn(): void {}

  strike(_who: string | null, h: HitResult, weapon: WeaponId): 'hit' | 'kill' | 'nothing' {
    if (this.downUntil) return 'nothing'
    const now = performance.now()
    const killed = this.dummy.damage(h.damage)
    const f = WEAPONS[weapon].fireball
    if (f) this.dummy.burn(f.burn, f.burnTicks, f.burnTickMs, now)
    if (killed) this.fell(now)
    return killed ? 'kill' : 'hit'
  }

  tick(now: number): RuleEvent[] {
    const out: RuleEvent[] = []
    for (const t of this.dummy.tick(now)) {
      out.push({ type: 'burn', damage: t.damage })
      if (t.killed) {
        this.fell(now)
        out.push({ type: 'kill', text: 'Verbrannt' })
      }
    }
    if (this.downUntil && now >= this.downUntil) {
      this.downUntil = 0
      this.dummy.reset()
    }
    return out
  }

  status(): Status {
    return { kind: 'solo', hp: this.dummy.hp, kills: this.kills, shots: this.shots, hits: this.hits }
  }

  reset(): void {
    this.kills = this.shots = this.hits = 0
    this.dummy.reset()
  }

  private fell(now: number): void {
    this.kills++
    this.downUntil = now + DOWN_MS
  }
}

/** Mit anderen Handys: Treffer gehen übers Netz, das Leben führt der Getroffene. */
export class Versus implements Rules {
  private burns = new Map<string, number>()

  constructor(private session: Session) {}

  get armed(): boolean {
    return this.session.armed
  }

  get suspects(): Suspect[] | null {
    const s = this.session
    // Zu zweit ist jede Person im Bild der Gegner, dann braucht es keinen Scan
    if (s.standings.length <= 2) return null
    return s.players.filter((p) => p.id !== s.me).map((p) => ({ id: p.id, team: s.mode === 'teams' ? p.team : null, look: s.looks.get(p.id) ?? null, up: p.online && s.state(p.id) !== 'down' }))
  }
  get myTeam(): number | null {
    return this.session.mode === 'teams' ? (this.session.self?.team ?? null) : null
  }

  state(who: string | null): TargetState {
    const id = this.real(who)
    if (!id) return who === ANYONE ? 'up' : 'unknown'
    return this.session.isMate(id) ? 'mate' : this.session.state(id)
  }
  name(who: string | null): string {
    if (who === ANYONE) return ''
    return who ? this.session.nameOf(who) : 'unsicher'
  }
  burning(who: string | null): boolean {
    const id = this.real(who)
    return id !== null && this.session.state(id) === 'up' && performance.now() < (this.burns.get(id) ?? 0)
  }

  shot(hit: boolean): void {
    this.session.countShot(hit)
  }
  lateHit(): void {
    this.session.countLateHit()
  }
  warn(who: string | null, ms: number): void {
    const id = this.real(who)
    if (id) this.session.warn(id, ms)
  }

  strike(who: string | null, h: HitResult, weapon: WeaponId): 'hit' | 'nothing' {
    const id = this.real(who)
    if (!id || !this.session.armed || this.state(who) !== 'up') return 'nothing'
    this.session.strike(id, weapon, h.zone, h.damage)
    const f = WEAPONS[weapon].fireball
    if (f) this.burns.set(id, performance.now() + f.burnTicks * f.burnTickMs)
    return 'hit'
  }

  tick(): RuleEvent[] {
    return []
  }

  status(now: number): Status {
    const s = this.session
    return { kind: 'duel', hp: s.life.hp, points: this.points(), left: s.phase === 'countdown' ? s.minutes * 60_000 : s.left(), safe: s.life.safe(now), alive: s.life.alive }
  }

  private points(): string {
    const s = this.session
    const me = s.self
    if (!me) return ''
    if (s.mode === 'teams') return `Wir ${s.teams[me.team]} : ${s.teams[1 - me.team]} Team ${TEAMS[1 - me.team]}`
    if (s.standings.length <= 2) return `Du ${me.kills} : ${s.rival?.kills ?? 0} Gegner`
    return `Platz ${place(me, s.players)} von ${s.players.length}, ${me.kills} ${me.kills === 1 ? 'Abschuss' : 'Abschüsse'}`
  }

  private real(who: string | null): string | null {
    return who === ANYONE ? (this.session.rival?.id ?? null) : who
  }
}
