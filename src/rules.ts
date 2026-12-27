import type { HitResult } from './combat/hit'
import { Health } from './combat/health'
import { Life } from './combat/life'
import { WEAPONS, type WeaponId } from './combat/weapons'
import type { Suspect } from './combat/identify'
import { place } from './net/match'
import { hasTeams } from './net/messages'
import type { Session } from './net/session'

/** Jede Person im Bild zählt als Ziel (solo und zu zweit) */
export const ANYONE = '*'
export const TEAMS = ['A', 'B'] as const
/** mate = im eigenen Team, unknown = nicht erkannt, wer das ist */
export type TargetState = 'up' | 'down' | 'safe' | 'mate' | 'unknown'

export type RuleEvent = { type: 'burn'; damage: number } | { type: 'kill'; text: string }

/** Was gerade mit den Flaggen ist. mine = ich habe sie, good = mein Team, bad = unsere ist weg */
export interface FlagNote {
  text: string
  tone: 'mine' | 'good' | 'bad'
}

export type Status =
  | { kind: 'solo'; hp: number; kills: number; shots: number; hits: number; shield: number; frozen: boolean }
  | { kind: 'duel'; hp: number; points: string; left: number; safe: boolean; alive: boolean; shield: number; frozen: boolean; flags: FlagNote[] }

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
  frozen(who: string | null): boolean
  shielded(who: string | null): boolean
  /** Eigenen Schild hochziehen */
  raiseShield(): void
  shot(hit: boolean): void
  /** Fliegende Attacken treffen erst später */
  lateHit(): void
  strike(who: string | null, h: HitResult, weapon: WeaponId): 'hit' | 'blocked' | 'kill' | 'nothing'
  /** Etwas fliegt auf eine Person zu */
  warn(who: string | null, ms: number, weapon: WeaponId): void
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
  /** Nur für den eigenen Schild, solo schießt niemand zurück */
  private life = new Life()
  private frozenUntil = 0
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
  frozen(): boolean {
    return !this.downUntil && performance.now() < this.frozenUntil
  }
  shielded(): boolean {
    return false
  }
  raiseShield(): void {
    this.life.raiseShield(performance.now())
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
    const { burn, freezeMs } = WEAPONS[weapon]
    if (burn) this.dummy.burn(burn.damage, burn.ticks, burn.tickMs, now)
    if (freezeMs) this.frozenUntil = now + freezeMs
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

  status(now: number): Status {
    return { kind: 'solo', hp: this.dummy.hp, kills: this.kills, shots: this.shots, hits: this.hits, shield: this.life.shieldLevel(now), frozen: false }
  }

  reset(): void {
    this.kills = this.shots = this.hits = 0
    this.dummy.reset()
  }

  private fell(now: number): void {
    this.kills++
    this.frozenUntil = 0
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
    return s.players.filter((p) => p.id !== s.me).map((p) => ({ id: p.id, team: hasTeams(s.mode) ? p.team : null, look: s.looks.get(p.id) ?? null, up: p.online && s.state(p.id) !== 'down' }))
  }
  get myTeam(): number | null {
    return hasTeams(this.session.mode) ? (this.session.self?.team ?? null) : null
  }

  state(who: string | null): TargetState {
    const id = this.real(who)
    if (!id) return who === ANYONE ? 'up' : 'unknown'
    return this.session.isMate(id) ? 'mate' : this.session.state(id)
  }
  name(who: string | null): string {
    const id = this.real(who)
    if (!id) return who === ANYONE ? '' : 'unsicher'
    const flag = this.session.flags.includes(id)
    if (who === ANYONE) return flag ? 'hat die Flagge' : ''
    return this.session.nameOf(id) + (flag ? ' (hat die Flagge)' : '')
  }
  burning(who: string | null): boolean {
    const id = this.real(who)
    return id !== null && this.session.state(id) === 'up' && performance.now() < (this.burns.get(id) ?? 0)
  }

  frozen(who: string | null): boolean {
    const id = this.real(who)
    return id !== null && this.session.frozen(id)
  }
  shielded(who: string | null): boolean {
    const id = this.real(who)
    return id !== null && this.session.shielded(id)
  }
  raiseShield(): void {
    this.session.raiseShield()
  }

  shot(hit: boolean): void {
    this.session.countShot(hit)
  }
  lateHit(): void {
    this.session.countLateHit()
  }
  warn(who: string | null, ms: number, weapon: WeaponId): void {
    const id = this.real(who)
    if (id) this.session.warn(id, ms, weapon)
  }

  strike(who: string | null, h: HitResult, weapon: WeaponId): 'hit' | 'blocked' | 'nothing' {
    const id = this.real(who)
    if (!id || !this.session.armed || this.state(who) !== 'up') return 'nothing'
    this.session.strike(id, weapon, h.zone, h.damage)
    // Ob der Schild hält, entscheidet der Getroffene. Hier nur für die Anzeige.
    if (this.session.shielded(id)) return 'blocked'
    const f = WEAPONS[weapon].burn
    if (f) this.burns.set(id, performance.now() + f.ticks * f.tickMs)
    return 'hit'
  }

  tick(): RuleEvent[] {
    return []
  }

  status(now: number): Status {
    const s = this.session
    return { kind: 'duel', hp: s.life.hp, points: this.points(), left: s.phase === 'countdown' ? s.minutes * 60_000 : s.left(), safe: s.life.safe(now), alive: s.life.alive, shield: s.life.shieldLevel(now), frozen: s.life.frozen(now), flags: this.flagNotes() }
  }

  private flagNotes(): FlagNote[] {
    const s = this.session
    const me = s.self
    if (s.mode !== 'ctf' || !me) return []
    const out: FlagNote[] = []
    const theirs = s.flags[1 - me.team]
    const ours = s.flags[me.team]
    if (theirs === s.me) out.push({ text: 'Du hast die Flagge! Zurück zu eurer!', tone: 'mine' })
    else if (theirs) out.push({ text: `${s.nameOf(theirs)} hat ihre Flagge`, tone: 'good' })
    if (ours) out.push({ text: `${s.nameOf(ours)} hat eure Flagge!`, tone: 'bad' })
    return out
  }

  private points(): string {
    const s = this.session
    const me = s.self
    if (!me) return ''
    if (s.mode === 'ctf') return `Flaggen: Wir ${s.caps[me.team]} : ${s.caps[1 - me.team]} Team ${TEAMS[1 - me.team]}`
    if (s.mode === 'teams') return `Wir ${s.teams[me.team]} : ${s.teams[1 - me.team]} Team ${TEAMS[1 - me.team]}`
    if (s.standings.length <= 2) return `Du ${me.kills} : ${s.rival?.kills ?? 0} Gegner`
    return `Platz ${place(me, s.players)} von ${s.players.length}, ${me.kills} ${me.kills === 1 ? 'Abschuss' : 'Abschüsse'}`
  }

  private real(who: string | null): string | null {
    return who === ANYONE ? (this.session.rival?.id ?? null) : who
  }
}
