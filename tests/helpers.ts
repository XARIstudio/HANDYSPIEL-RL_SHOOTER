import { degToUnits, FOV_LONG_DEG, type PersonBox } from '../src/combat/geometry'

/** Stehende Person in d Metern, waagerecht/senkrecht um dx/dy versetzt */
export function personAtDistance(d: number, dx = 0, dy = 0, id = 1): PersonBox {
  const h = 1.75 / (d * 2 * Math.tan((FOV_LONG_DEG / 2) * (Math.PI / 180)))
  const w = h * 0.34
  return { id, x: dx - w / 2, y: dy - h / 2, w, h, score: 0.9, clipTop: false, clipBottom: false }
}

/** Versetzt die Person so, dass das Fadenkreuz auf diesem Anteil der Körperhöhe liegt (0 = Scheitel) */
export function aimedAt(d: number, fraction: number): PersonBox {
  const p = personAtDistance(d)
  return { ...p, y: -p.h * fraction }
}

export function seeded(seed = 1): () => number {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296
    return s / 4294967296
  }
}

export { degToUnits }
