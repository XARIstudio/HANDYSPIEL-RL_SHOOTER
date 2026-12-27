import { degToUnits, estimateDistance, FOV_LONG_DEG, fullHeight, type PersonBox, type Point } from './geometry'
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

/** Feuerball oder Eis bei Ankunft: Wer steht jetzt im Fadenkreuz? charge 0..1 */
export function resolveFlight(boxes: PersonBox[], spec: WeaponSpec, charge: number): HitResult | null {
  if (!spec.flight) return null
  const target = personAt(boxes, { x: 0, y: 0 }, degToUnits(spec.flight.radiusDeg))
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

/** So breit ist das Bild in einem Meter Entfernung */
export const VIEW_AT_1M = 2 * Math.tan((FOV_LONG_DEG / 2) * (Math.PI / 180))

const middle = (b: PersonBox): Point => ({ x: b.x + b.w / 2, y: b.y + fullHeight(b) * 0.35 })

/** Grobe Lage im Raum: seitlich und nach vorne, in Metern */
function ground(p: Point, distance: number): { side: number; ahead: number } {
  return { side: p.x * distance * VIEW_AT_1M, ahead: distance }
}

function apart(a: { side: number; ahead: number }, b: { side: number; ahead: number }): number {
  // Die Entfernung ist nur geschätzt, deshalb zählt der Abstand nach vorne weniger
  return Math.hypot(a.side - b.side, (a.ahead - b.ahead) * 0.7)
}

/** Blitz: trifft sofort und springt auf Nachbarn über. Reihenfolge = Weg des Blitzes. */
export function resolveLightning(boxes: PersonBox[], spec: WeaponSpec): HitResult[] {
  const c = spec.chain
  const first = c && personAt(boxes, { x: 0, y: 0 }, degToUnits(c.radiusDeg))?.box
  if (!c || !first || estimateDistance(first) > c.range) return []
  const out: HitResult[] = []
  const rest = boxes.filter((b) => b !== first)
  let damage = spec.damage
  let now: PersonBox | undefined = first
  while (now) {
    const distance = estimateDistance(now)
    out.push({ targetId: now.id, zone: 'body', damage: Math.round(damage), pellets: 1, point: middle(now), distance })
    if (out.length > c.jumps) break
    damage *= c.keep
    const here = ground(middle(now), distance)
    const next: { b: PersonBox; d: number } | undefined = rest.map((b) => ({ b, d: apart(here, ground(middle(b), estimateDistance(b))) })).filter((x) => x.d <= c.meters).sort((a, b) => a.d - b.d)[0]
    now = next?.b
    if (now) rest.splice(rest.indexOf(now), 1)
  }
  return out
}

/** Granate: alle im Umkreis, die gerade zu sehen sind. Wer in Deckung ist, bleibt heil. */
export function resolveBlast(boxes: PersonBox[], spec: WeaponSpec, at: Point, distance: number): HitResult[] {
  const b = spec.blast
  if (!b) return []
  const here = ground(at, distance)
  const out: HitResult[] = []
  for (const box of boxes) {
    const d = estimateDistance(box)
    const gap = apart(here, ground(middle(box), d))
    if (gap <= b.meters) out.push({ targetId: box.id, zone: 'body', damage: Math.round(spec.damage * (1 - (gap / b.meters) * (1 - b.edge))), pellets: 1, point: middle(box), distance: d })
  }
  return out
}

/** Wurfweite in Metern */
export function throwDistance(spec: WeaponSpec, charge: number): number {
  const b = spec.blast
  return b ? b.near + (b.far - b.near) * Math.min(1, Math.max(0, charge)) : 0
}
