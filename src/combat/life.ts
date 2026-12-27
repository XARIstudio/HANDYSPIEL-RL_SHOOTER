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
  | { type: 'respawned' }

/** Das eigene Leben in einer Runde: Schaden, Brand, Ausscheiden, Wiedereinstieg. */
export class Life {
  alive = true
  respawnAt = 0
  safeUntil = 0
  private health = new Health()
  private seen = new Set<string>()
  private burnBy = ''

  get hp(): number {
    return this.health.hp
  }

  safe(now: number): boolean {
    return this.alive && now < this.safeUntil
  }

  hit(h: IncomingHit, now: number): LifeEvent[] {
    // Dieselbe Meldung kann nach einem Verbindungsabbruch doppelt ankommen
    if (this.seen.has(h.id)) return []
    this.seen.add(h.id)
    if (!this.alive || this.safe(now)) return []
    const out = this.apply(h.damage, h.by, h.weapon, false, now)
    const f = WEAPONS[h.weapon].fireball
    if (this.alive && f) {
      this.health.burn(f.burn, f.burnTicks, f.burnTickMs, now)
      this.burnBy = h.by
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
      return [{ type: 'respawned' }]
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
