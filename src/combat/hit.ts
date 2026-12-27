import { degToUnits, estimateDistance, fullHeight, type PersonBox, type Point } from './geometry'
import type { WeaponSpec } from './weapons'

export type Zone = 'head' | 'body'

export interface HitResult {
  targetId: number
  zone: Zone
  damage: number
  /** Treffende Schrotkörner bzw. Kugeln */
  pellets: number
  point: Point
  distance: number
}

export interface ShotResult {
  hits: HitResult[]
  /** Einschläge neben dem Ziel */
  misses: Point[]
}

const HEAD_HEIGHT = 0.15
const HEAD_WIDTH = 0.5
/** Kleine Kulanz um die Box, weil die Erkennung leicht zittert */
const TOLERANCE_DEG = 0.25

export function zoneAt(b: PersonBox, p: Point, tolerance = 0): Zone | null {
  if (p.x < b.x - tolerance || p.x > b.x + b.w + tolerance) return null
  if (p.y < b.y - tolerance || p.y > b.y + b.h + tolerance) return null
  if (b.clipTop) return 'body' // Kopf ist nicht im Bild
  const inHeadRows = p.y <= b.y + fullHeight(b) * HEAD_HEIGHT
  const inHeadCols = Math.abs(p.x - (b.x + b.w / 2)) <= (b.w * HEAD_WIDTH) / 2
  return inHeadRows && inHeadCols ? 'head' : 'body'
}

/** Vorderste Person an einem Punkt: die größte Box ist die nächste. */
export function personAt(boxes: PersonBox[], p: Point, tolerance = degToUnits(TOLERANCE_DEG)): { box: PersonBox; zone: Zone } | null {
  let best: { box: PersonBox; zone: Zone } | null = null
  for (const box of boxes) {
    const zone = zoneAt(box, p, tolerance)
    if (zone && (!best || fullHeight(box) > fullHeight(best.box))) best = { box, zone }
  }
  return best
}

export function falloffFactor(spec: WeaponSpec, distance: number): number {
  const f = spec.falloff
  if (!f || distance <= f.near) return 1
  if (distance >= f.far) return f.min
  return 1 - ((distance - f.near) / (f.far - f.near)) * (1 - f.min)
}

/** Ein Schuss auf das Fadenkreuz mit Streuung. rng liefert Werte in [0, 1). */
export function resolveShot(boxes: PersonBox[], spec: WeaponSpec, spreadDeg: number, rng: () => number = Math.random): ShotResult {
  const radius = degToUnits(spreadDeg)
  const raw = new Map<string, HitResult>()
  const misses: Point[] = []

  for (let i = 0; i < spec.pellets; i++) {
    const r = radius * Math.sqrt(rng())
    const a = rng() * Math.PI * 2
    const p = { x: Math.cos(a) * r, y: Math.sin(a) * r }
    const target = personAt(boxes, p)
    if (!target) {
      misses.push(p)
      continue
    }
    const distance = estimateDistance(target.box)
    const damage = spec.damage * falloffFactor(spec, distance) * (target.zone === 'head' ? spec.headMultiplier : 1)
    const key = `${target.box.id}:${target.zone}`
    const have = raw.get(key)
    if (have) {
      have.damage += damage
      have.pellets++
    } else {
      raw.set(key, { targetId: target.box.id, zone: target.zone, damage, pellets: 1, point: p, distance })
    }
  }

  const hits = [...raw.values()].map((h) => ({ ...h, damage: Math.max(1, Math.round(h.damage)) }))
  return { hits, misses }
}

/** Feuerball bei Ankunft: Wer steht jetzt im Fadenkreuz? charge 0..1 */
export function resolveFireball(boxes: PersonBox[], spec: WeaponSpec, charge: number): HitResult | null {
  if (!spec.fireball) return null
  const target = personAt(boxes, { x: 0, y: 0 }, degToUnits(spec.fireball.radiusDeg))
  if (!target) return null
  return {
    targetId: target.box.id,
    zone: 'body',
    damage: Math.round(spec.damage * (0.5 + 0.5 * Math.min(1, Math.max(0, charge)))),
    pellets: 1,
    point: { x: 0, y: 0 },
    distance: estimateDistance(target.box),
  }
}
