/**
 * Koordinaten im ganzen Spiel: Ursprung = Fadenkreuz (Bildmitte), x nach rechts,
 * y nach unten, Einheit = lange Seite des Kamerabilds. So bleiben Abstände in
 * beide Richtungen gleich, egal welche Auflösung oder welcher Zoom.
 */
export interface PersonBox {
  id: number
  x: number
  y: number
  w: number
  h: number
  score: number
  /** Person ragt oben/unten aus dem Kamerabild */
  clipTop: boolean
  clipBottom: boolean
}

export interface Point {
  x: number
  y: number
}

/** Blickwinkel der langen Bildseite, abgeglichen mit echten Messungen bei 2, 5 und 10 m */
export const FOV_LONG_DEG = 72
const HALF_TAN = Math.tan((FOV_LONG_DEG / 2) * (Math.PI / 180))
const PERSON_HEIGHT_M = 1.75

/** Winkel vom Fadenkreuz aus -> Bildeinheiten */
export function degToUnits(deg: number): number {
  return Math.tan((deg * Math.PI) / 180) / (2 * HALF_TAN)
}

/**
 * Ganze Körperhöhe. Ist die Person unten oder oben abgeschnitten, wird aus der
 * Breite geschätzt (ein Mensch ist etwa 2,5-mal so hoch wie breit).
 */
export function fullHeight(b: PersonBox): number {
  return b.clipTop || b.clipBottom ? Math.max(b.h, b.w * 2.5) : b.h
}

/** Grobe Entfernung in Metern aus der Körperhöhe im Bild */
export function estimateDistance(b: PersonBox): number {
  return PERSON_HEIGHT_M / (Math.max(fullHeight(b), 0.01) * 2 * HALF_TAN)
}
