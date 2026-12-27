import type { PersonBox } from '../combat/geometry'
import type { Detection } from './types'

interface Track {
  id: number
  cx: number
  cy: number
  w: number
  h: number
  vx: number
  vy: number
  score: number
  time: number
  clipTop: boolean
  clipBottom: boolean
}

/** Neue Person erst ab dieser Sicherheit, bekannte Person darf kurz darunter fallen */
const NEW_SCORE = 0.42
const KEEP_SCORE = 0.25
/** So lange bleibt eine Person ohne neue Erkennung bestehen, auf langsamen Handys länger */
const MIN_AGE_MS = 380
const MAX_AGE_MS = 1100
/** So weit wird die Bewegung höchstens vorausgerechnet */
const MAX_PREDICT_MS = 180
/** So nah am Rand gilt eine Person als abgeschnitten (die Boxen sind etwas ungenau) */
const EDGE = 0.025

/** Verfolgt Personen zwischen den Erkennungen und rechnet ihre Position weiter. */
export class Tracker {
  private tracks: Track[] = []
  private nextId = 1
  private keepMs = MIN_AGE_MS
  private lastTime: number | null = null

  /** videoW/videoH in Einheiten der langen Seite (eines davon ist 1) */
  update(d: Detection, videoW: number, videoH: number): void {
    const s = d.crop.size
    if (this.lastTime !== null) {
      // Abstand der Erkennungen glätten: 2,6 Runden darf eine Person fehlen
      const gap = Math.min(d.time - this.lastTime, 500)
      const goal = Math.min(MAX_AGE_MS, Math.max(MIN_AGE_MS, gap * 2.6))
      this.keepMs += (goal - this.keepMs) * 0.3
    }
    this.lastTime = d.time
    this.tracks = this.tracks.filter((t) => d.time - t.time < this.keepMs)
    const free = new Set(this.tracks)

    for (const raw of [...d.boxes].sort((a, b) => b.score - a.score)) {
      if (raw.score < KEEP_SCORE) continue
      const x1 = Math.max((raw.x - 0.5) * s, -videoW / 2)
      const y1 = Math.max((raw.y - 0.5) * s, -videoH / 2)
      const x2 = Math.min((raw.x + raw.w - 0.5) * s, videoW / 2)
      const y2 = Math.min((raw.y + raw.h - 0.5) * s, videoH / 2)
      const w = x2 - x1
      const h = y2 - y1
      if (w <= 0.004 || h <= 0.008) continue
      const cx = (x1 + x2) / 2
      const cy = (y1 + y2) / 2

      let match: Track | null = null
      let bestCost = 1
      for (const t of free) {
        const dt = Math.min(d.time - t.time, MAX_PREDICT_MS)
        const dist = Math.hypot(t.cx + t.vx * dt - cx, (t.cy + t.vy * dt - cy) * 0.6)
        const cost = dist / (0.6 * Math.max(t.w, w) + 0.03)
        if (cost < bestCost) {
          bestCost = cost
          match = t
        }
      }
      if (!match && raw.score < NEW_SCORE) continue
      // Doppelte Box auf einer schon bekannten Person ignorieren
      if (!match && this.tracks.some((t) => !free.has(t) && overlap(t, { cx, cy, w, h }) > 0.6)) continue

      // Nur vom engen Suchausschnitt abgeschnitten? Dann ist die bekannte Box
      // genauer: weiterrechnen statt schrumpfen.
      const cut = raw.y < EDGE || raw.y + raw.h > 1 - EDGE || raw.x < EDGE || raw.x + raw.w > 1 - EDGE
      if (match && cut && s < 1 && h <= match.h * 1.02) {
        free.delete(match)
        const dt = Math.min(d.time - match.time, MAX_PREDICT_MS)
        match.cx += match.vx * dt
        match.cy += match.vy * dt
        match.score = raw.score
        match.time = d.time
        continue
      }

      const clipTop = raw.y < EDGE || y1 <= -videoH / 2 + EDGE
      const clipBottom = raw.y + raw.h > 1 - EDGE || y2 >= videoH / 2 - EDGE
      if (match) {
        free.delete(match)
        const dt = Math.max(16, d.time - match.time)
        const k = 0.5
        match.vx = match.vx * (1 - k) + ((cx - match.cx) / dt) * k
        match.vy = match.vy * (1 - k) + ((cy - match.cy) / dt) * k
        match.cx = cx
        match.cy = cy
        match.w += (w - match.w) * 0.6
        match.h += (h - match.h) * 0.6
        Object.assign(match, { score: raw.score, time: d.time, clipTop, clipBottom })
      } else {
        this.tracks.push({ id: this.nextId++, cx, cy, w, h, vx: 0, vy: 0, score: raw.score, time: d.time, clipTop, clipBottom })
      }
    }
  }

  /** Alle Personen, weitergerechnet auf den Zeitpunkt now */
  people(now: number): PersonBox[] {
    const out: PersonBox[] = []
    for (const t of this.tracks) {
      const age = now - t.time
      if (age > this.keepMs) continue
      const dt = Math.min(Math.max(0, age), MAX_PREDICT_MS)
      const cx = t.cx + t.vx * dt
      const cy = t.cy + t.vy * dt
      out.push({ id: t.id, x: cx - t.w / 2, y: cy - t.h / 2, w: t.w, h: t.h, score: t.score, clipTop: t.clipTop, clipBottom: t.clipBottom })
    }
    return out
  }

  clear(): void {
    this.tracks = []
  }
}

interface Area {
  cx: number
  cy: number
  w: number
  h: number
}

/** Anteil der kleineren Fläche, der überdeckt ist */
function overlap(a: Area, b: Area): number {
  const ix = Math.min(a.cx + a.w / 2, b.cx + b.w / 2) - Math.max(a.cx - a.w / 2, b.cx - b.w / 2)
  const iy = Math.min(a.cy + a.h / 2, b.cy + b.h / 2) - Math.max(a.cy - a.h / 2, b.cy - b.h / 2)
  if (ix <= 0 || iy <= 0) return 0
  return (ix * iy) / Math.min(a.w * a.h, b.w * b.h)
}
