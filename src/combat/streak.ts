/** Ansagen für besondere Abschüsse. Kennt weder Bildschirm noch Uhr. */

export interface Call {
  text: string
  /** 1..4, je höher desto größer die Ansage */
  level: number
}

/** So schnell hintereinander, dass es als Doppelabschuss zählt (Wiedereinstieg dauert schon 4 s) */
export const MULTI_MS = 14_000

export class Streak {
  private last = -Infinity
  private chain = 0
  private row = 0
  private total = 0

  /** Neue Runde */
  reset(): void {
    this.chain = this.row = this.total = 0
  }

  /** Selbst ausgeschaltet: Serie vorbei */
  died(): void {
    this.chain = this.row = 0
  }

  /** first = in dieser Runde ist vorher noch niemand gefallen */
  kill(now: number, first = false): Call | null {
    // Die Kette reißt, sobald die Pause seit dem letzten Abschuss zu lang war
    if (now - this.last > MULTI_MS) this.chain = 0
    this.last = now
    const n = ++this.chain
    this.row++
    this.total++
    if (n >= 4) return { text: n === 4 ? 'Vierfachabschuss' : 'Nicht zu stoppen', level: 4 }
    if (n === 3) return { text: 'Dreifachabschuss', level: 3 }
    if (n === 2) return { text: 'Doppelabschuss', level: 2 }
    if (this.row === 5) return { text: '5 ohne Tod', level: 3 }
    if (this.row === 3) return { text: '3 ohne Tod', level: 2 }
    if (this.total === 1 && first) return { text: 'Erster Abschuss', level: 1 }
    return null
  }
}
