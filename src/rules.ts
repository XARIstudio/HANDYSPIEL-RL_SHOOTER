import type { HitResult } from './combat/hit'
import { Health } from './combat/health'
import { WEAPONS, type WeaponId } from './combat/weapons'
import type { Session } from './net/session'

export type RuleEvent = { type: 'burn'; damage: number } | { type: 'kill'; text: string }

export type Status =
  | { kind: 'solo'; hp: number; kills: number; shots: number; hits: number }
  | { kind: 'duel'; hp: number; mine: number; theirs: number; left: number; safe: boolean; alive: boolean }

/** Was ein Treffer bewirkt. Einmal fürs Solo-Üben, einmal fürs Duell. */
export interface Rules {
  /** Darf gerade geschossen werden? */
  readonly armed: boolean
  readonly target: 'up' | 'down' | 'safe'
  readonly burning: boolean
  shot(hit: boolean): void
  /** Feuerball trifft erst nach dem Flug */
  lateHit(): void
  strike(h: HitResult, weapon: WeaponId): 'hit' | 'kill' | 'nothing'
  /** Feuerball fliegt auf eine Person zu */
  warn(ms: number): void
  tick(now: number): RuleEvent[]
  status(now: number): Status
}

const DOWN_MS = 1500

/** Solo: Jede Person ist ein Übungsziel mit 100 Leben. */
export class Training implements Rules {
  readonly armed = true
  private dummy = new Health()
  private downUntil = 0
  private kills = 0
  private shots = 0
  private hits = 0

  get target(): 'up' | 'down' {
    return this.downUntil ? 'down' : 'up'
  }
  get burning(): boolean {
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

  strike(h: HitResult, weapon: WeaponId): 'hit' | 'kill' | 'nothing' {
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

/** Duell: Treffer gehen übers Netz, das Leben führt der Getroffene. */
export class Duel implements Rules {
  private burnUntil = 0

  constructor(private session: Session) {}

  get armed(): boolean {
    return this.session.armed
  }
  get target(): 'up' | 'down' | 'safe' {
    return this.session.rivalState()
  }
  get burning(): boolean {
    return this.session.rivalState() === 'up' && performance.now() < this.burnUntil
  }
  shot(hit: boolean): void {
    this.session.countShot(hit)
  }
  lateHit(): void {
    this.session.countLateHit()
  }
  warn(ms: number): void {
    this.session.warn(ms)
  }

  strike(h: HitResult, weapon: WeaponId): 'hit' | 'nothing' {
    if (!this.session.armed || this.session.rivalState() !== 'up') return 'nothing'
    this.session.strike(weapon, h.zone, h.damage)
    const f = WEAPONS[weapon].fireball
    if (f) this.burnUntil = performance.now() + f.burnTicks * f.burnTickMs
    return 'hit'
  }

  tick(): RuleEvent[] {
    return []
  }

  status(now: number): Status {
    const s = this.session
    return { kind: 'duel', hp: s.life.hp, mine: s.self?.kills ?? 0, theirs: s.rival?.kills ?? 0, left: s.phase === 'countdown' ? s.minutes * 60_000 : s.left(), safe: s.life.safe(now), alive: s.life.alive }
  }
}
