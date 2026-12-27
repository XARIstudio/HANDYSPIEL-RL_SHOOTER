import type { PersonBox } from '../combat/geometry'
import type { Crop } from './types'

/** Suchgrößen, wenn niemand im Fadenkreuz ist: ganzes Bild, mittel, weit weg */
const SEARCH = [1, 0.56, 0.28]
const MIN_SIZE = 0.16

/**
 * Wählt den Bildausschnitt für die nächste Erkennung. Weit entfernte Personen
 * sind im ganzen Bild nur wenige Pixel groß. Deshalb wird um das Fadenkreuz
 * herum ausgeschnitten, passend zur Größe der verfolgten Person.
 */
export class CropPlanner {
  private step = 0
  private turn = 0

  next(people: PersonBox[], zoom: number): Crop {
    this.turn++
    const target = nearestToCrosshair(people)
    if (target) {
      const reach = Math.max(-target.x, target.x + target.w, -target.y, target.y + target.h)
      const aimed = distanceToBox(target) < target.w * 0.3
      // Steht jemand im Fadenkreuz, fast nur noch diese Person verfolgen,
      // sonst jedes zweite Mal weitersuchen.
      if (reach < 0.62 && this.turn % (aimed ? 8 : 2) !== 0) {
        return { size: clamp(2 * 1.3 * reach, MIN_SIZE, 1) }
      }
    }
    this.step = (this.step + 1) % SEARCH.length
    const size = SEARCH[this.step]
    // Im Zoom ist nur die Bildmitte zu sehen, also enger suchen
    return { size: zoom > 1 ? Math.max(MIN_SIZE, size / 1.8) : size }
  }
}

function distanceToBox(b: PersonBox): number {
  const dx = Math.max(b.x, 0, -(b.x + b.w))
  const dy = Math.max(b.y, 0, -(b.y + b.h))
  return Math.hypot(dx, dy)
}

function nearestToCrosshair(people: PersonBox[]): PersonBox | null {
  let best: PersonBox | null = null
  for (const p of people) if (!best || distanceToBox(p) < distanceToBox(best)) best = p
  return best
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}
