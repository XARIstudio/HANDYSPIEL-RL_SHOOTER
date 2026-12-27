import { Health } from './health'
import { WEAPONS, type WeaponId } from './weapons'

export const RESPAWN_MS = 4000
export const SAFE_MS = 2000

export interface IncomingHit {
  id: string
  by: string
  weapon: WeaponId
  damage: number
}

export type LifeEvent =
  | { type: 'hurt'; damage: number; by: string; weapon: WeaponId; burn: boolean }
  | { type: 'died'; by: string; weapon: WeaponId }
  | { type: 'frozen'; ms: number }
  /** Schild hat etwas abgehalten, broken = dabei zerbrochen */
  | { type: 'blocked'; broken: boolean }
  /** Schild ist abgelaufen */
  | { type: 'shieldEnd' }
  | { type: 'thawed' }
  | { type: 'respawned' }

/** Das eigene Leben in einer Runde: Schaden, Brand, Ausscheiden, Wiedereinstieg. */
export class Life {
  alive = true
  respawnAt = 0
  safeUntil = 0
  frozenUntil = 0
  private shieldUntil = 0
  private shieldLeft = 0
  private health = new Health()
  private seen = new Set<string>()
  private burnBy = ''

  get hp(): number {
    return this.health.hp
  }

  safe(now: number): boolean {
    return this.alive && now < this.safeUntil
  }

  shielded(now: number): boolean {
    return this.alive && this.shieldLeft > 0 && now < this.shieldUntil
  }

  frozen(now: number): boolean {
    return this.alive && now < this.frozenUntil
  }

  /** 1 = frisch, 0 = weg. Zählt Zeit und Schaden, je nachdem was knapper ist. */
  shieldLevel(now: number): number {
    const s = WEAPONS.shield.shield!
    return this.shielded(now) ? Math.min(this.shieldLeft / s.absorb, (this.shieldUntil - now) / s.ms) : 0
  }

  raiseShield(now: number): void {
    const s = WEAPONS.shield.shield!
    if (!this.alive) return
    this.shieldLeft = s.absorb
    this.shieldUntil = now + s.ms
  }

  hit(h: IncomingHit, now: number): LifeEvent[] {
    // Dieselbe Meldung kann nach einem Verbindungsabbruch doppelt ankommen
    if (this.seen.has(h.id)) return []
    this.seen.add(h.id)
    if (!this.alive || this.safe(now)) return []
    const out: LifeEvent[] = []
    let damage = h.damage
    if (this.shielded(now)) {
      const held = Math.min(damage, this.shieldLeft)
      damage -= held
      this.shieldLeft -= held
      out.push({ type: 'blocked', broken: this.shieldLeft <= 0 })
      // Feuer und Eis kommen nicht durch, solange der Schild hält
      if (damage <= 0) return out
    }
    out.push(...this.apply(damage, h.by, h.weapon, false, now))
    const w = WEAPONS[h.weapon]
    if (this.alive && w.burn) {
      this.health.burn(w.burn.damage, w.burn.ticks, w.burn.tickMs, now)
      this.burnBy = h.by
    }
    if (this.alive && w.freezeMs) {
      this.frozenUntil = now + w.freezeMs
      out.push({ type: 'frozen', ms: w.freezeMs })
    }
    return out
  }

  tick(now: number): LifeEvent[] {
    const out: LifeEvent[] = []
    if (!this.alive) {
      if (now < this.respawnAt) return out
      this.alive = true
      this.health.reset()
      this.safeUntil = now + SAFE_MS
      this.clear()
      return [{ type: 'respawned' }]
    }
    if (this.shieldLeft > 0 && now >= this.shieldUntil) {
      this.shieldLeft = 0
      out.push({ type: 'shieldEnd' })
    }
    if (this.frozenUntil && now >= this.frozenUntil) {
      this.frozenUntil = 0
      out.push({ type: 'thawed' })
    }
    for (const t of this.health.tick(now)) {
      out.push({ type: 'hurt', damage: t.damage, by: this.burnBy, weapon: 'fireball', burn: true })
      if (t.killed) out.push(this.die(this.burnBy, 'fireball', now))
    }
    return out
  }

  /** Neue Runde */
  reset(): void {
    this.alive = true
    this.respawnAt = this.safeUntil = 0
    this.health.reset()
    this.seen.clear()
    this.clear()
  }

  private clear(): void {
    this.frozenUntil = this.shieldUntil = this.shieldLeft = 0
  }

  private apply(damage: number, by: string, weapon: WeaponId, burn: boolean, now: number): LifeEvent[] {
    const killed = this.health.damage(damage)
    const out: LifeEvent[] = [{ type: 'hurt', damage, by, weapon, burn }]
    if (killed) out.push(this.die(by, weapon, now))
    return out
  }

  private die(by: string, weapon: WeaponId, now: number): LifeEvent {
    this.alive = false
    this.respawnAt = now + RESPAWN_MS
    return { type: 'died', by, weapon }
  }
}
