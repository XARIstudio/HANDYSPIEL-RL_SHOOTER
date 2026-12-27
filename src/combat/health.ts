import { MAX_HEALTH } from './weapons'

export interface DamageTick {
  damage: number
  killed: boolean
}

/** Leben eines Ziels inklusive Brandschaden. In Etappe 1 für das Übungsziel. */
export class Health {
  hp = MAX_HEALTH
  private burns: { at: number; damage: number }[] = []

  damage(amount: number): boolean {
    if (this.hp <= 0) return false
    this.hp = Math.max(0, this.hp - amount)
    if (this.hp === 0) this.burns = []
    return this.hp === 0
  }

  /** Verteilt den Brandschaden gleichmäßig auf ganze Zahlen */
  burn(total: number, ticks: number, tickMs: number, now: number): void {
    if (this.hp <= 0) return
    this.burns = [] // ein neuer Brand ersetzt den alten
    let left = total
    for (let i = 1; i <= ticks; i++) {
      const d = Math.round(left / (ticks - i + 1))
      left -= d
      this.burns.push({ at: now + i * tickMs, damage: d })
    }
  }

  tick(now: number): DamageTick[] {
    const out: DamageTick[] = []
    while (this.burns.length && this.burns[0].at <= now) {
      const b = this.burns.shift()!
      out.push({ damage: b.damage, killed: this.damage(b.damage) })
    }
    return out
  }

  get burning(): boolean {
    return this.burns.length > 0
  }

  reset(): void {
    this.hp = MAX_HEALTH
    this.burns = []
  }
}
