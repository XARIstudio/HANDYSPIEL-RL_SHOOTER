import { fullHeight, type PersonBox } from '../combat/geometry'
import type { Crop } from './types'

/**
 * Woran man einen Spieler erkennt: die Farbverteilung von Oberteil und Hose.
 * Nur diese Zahlen gehen an die anderen Handys, nie ein Bild.
 */
export interface Look {
  /** Bis zu 4 Ansichten (vorne, hinten, Seite), je BINS Werte fürs Oberteil und für die Hose, 0..255 */
  views: number[][]
  /** Durchschnittsfarben für die Anzeige */
  colors: [string, string]
}

/** Eine Messung an einem Bild */
export interface Sample {
  view: number[]
  rgb: [number[], number[] | null]
}

const HUES = 12
const GREYS = [6, 27, 48, 70, 93]
export const BINS = GREYS.length + HUES * 2
export const VIEW_SIZE = BINS * 2
export const MAX_VIEWS = 4
/** Oberteil zählt mehr: Beine sind öfter verdeckt und öfter gleich */
const TORSO = 0.64

/** Farbverteilung eines Flecks. px = RGBA-Werte. Gespeichert als Wurzel, dann ist die Ähnlichkeit ein einfaches Produkt. */
export function histogram(px: ArrayLike<number>): number[] {
  const h = new Array<number>(BINS).fill(0)
  for (let i = 0; i < px.length; i += 4) {
    const [L, a, b] = lab(px[i], px[i + 1], px[i + 2])
    const chroma = Math.hypot(a, b)
    // Dunkle Farben wirken im Bild fast grau, dort reicht weniger Buntheit
    const lo = 5 + L * 0.05
    const colored = smooth((chroma - lo) / (lo * 1.7))
    spread(h, 0, GREYS, L, 1 - colored)
    if (colored <= 0) continue
    const hue = ((Math.atan2(b, a) / (2 * Math.PI) + 1) % 1) * HUES
    const i0 = Math.floor(hue) % HUES
    const f = hue - Math.floor(hue)
    const light = smooth((L - 25) / 35)
    for (const [bin, w] of [[i0, 1 - f], [(i0 + 1) % HUES, f]] as const) {
      h[GREYS.length + bin * 2] += colored * w * (1 - light)
      h[GREYS.length + bin * 2 + 1] += colored * w * light
    }
  }
  const sum = h.reduce((x, y) => x + y, 0) || 1
  return h.map((v) => Math.round(Math.sqrt(v / sum) * 255))
}

/** 0 = völlig anders, 1 = gleich */
export function similarity(a: number[], b: number[]): number {
  const torso = dot(a, b, 0)
  const seen = (v: number[]) => v.slice(BINS).some((x) => x > 0)
  // Ohne Beine im Bild entscheidet nur das Oberteil
  return seen(a) && seen(b) ? torso * TORSO + dot(a, b, BINS) * (1 - TORSO) : torso
}

export function matchLook(view: number[], look: Look): number {
  return Math.max(0, ...look.views.map((v) => similarity(view, v)))
}

/** So ähnlich sehen sich zwei Spieler von ihrer verwechselbarsten Seite */
export function compareLooks(a: Look, b: Look): number {
  return Math.max(0, ...a.views.map((v) => matchLook(v, b)))
}

/** Fasst die Messungen eines Scans zu wenigen typischen Ansichten zusammen */
export function buildLook(samples: Sample[]): Look | null {
  if (!samples.length) return null
  const groups: { sum: number[]; n: number; mean: number[] }[] = []
  for (const { view } of samples) {
    let best = groups[0]
    let sim = -1
    for (const g of groups) {
      const s = similarity(view, g.mean)
      if (s > sim) [best, sim] = [g, s]
    }
    if (!best || (sim < 0.86 && groups.length < MAX_VIEWS)) {
      groups.push({ sum: [...view], n: 1, mean: view })
      continue
    }
    best.sum = best.sum.map((v, i) => v + view[i])
    best.n++
    best.mean = best.sum.map((v) => Math.round(v / best.n))
  }
  // Einzelne Ausreißer (jemand lief durchs Bild) weglassen
  const solid = groups.filter((g) => g.n >= Math.max(1, samples.length * 0.12))
  const mean = (k: 0 | 1): string => {
    const list = samples.map((s) => s.rgb[k]).filter((c): c is number[] => c !== null)
    if (!list.length) return '#000000'
    return `#${[0, 1, 2].map((i) => Math.round(list.reduce((s, c) => s + c[i], 0) / list.length).toString(16).padStart(2, '0')).join('')}`
  }
  return { views: (solid.length ? solid : groups).map((g) => g.mean), colors: [mean(0), mean(1)] }
}

/** Prüft, was von einem anderen Handy kommt */
export function readLook(raw: unknown): Look | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { views, colors } = raw as Record<string, unknown>
  if (!Array.isArray(views) || !views.length || views.length > MAX_VIEWS || !Array.isArray(colors) || colors.length !== 2) return null
  if (!colors.every((c) => typeof c === 'string' && /^#[0-9a-f]{6}$/.test(c))) return null
  if (!views.every((v) => Array.isArray(v) && v.length === VIEW_SIZE && v.every((x) => Number.isInteger(x) && x >= 0 && x <= 255))) return null
  return { views: views as number[][], colors: colors as [string, string] }
}

export interface Patch {
  x: number
  y: number
  w: number
  h: number
}

/** Wo am Körper gemessen wird. Kopf, Hände mit Handy und Schuhe bleiben draußen. */
export function patches(b: PersonBox): { torso: Patch; legs: Patch | null } {
  const mid = (from: number, to: number, share: number, tall: number): Patch => ({ x: b.x + (b.w * (1 - share)) / 2, y: b.y + tall * from, w: b.w * share, h: tall * (to - from) })
  if (b.clipTop) return { torso: mid(0.08, 0.42, 0.4, b.h), legs: null }
  // Halb hinter Deckung: Box ist breiter, als ein ganzer Mensch wäre
  const tall = b.h < b.w * 1.7 ? b.w * 2.5 : fullHeight(b)
  const torso = mid(0.25, 0.48, 0.4, tall)
  const legs = mid(0.56, 0.8, 0.5, tall)
  torso.h = Math.min(torso.h, b.h * 0.98 - (torso.y - b.y))
  return { torso, legs: legs.y + legs.h <= b.y + b.h * 1.02 ? legs : null }
}

const N = 12
const MAX_PEOPLE = 4

/** Liest die Farben aus dem Bild, auf dem gerade erkannt wurde. Alles in einem Rutsch, weil Auslesen teuer ist. */
export class LookReader {
  private canvas = document.createElement('canvas')
  private g: CanvasRenderingContext2D

  constructor() {
    this.canvas.width = N * 2
    this.canvas.height = N * MAX_PEOPLE
    this.g = this.canvas.getContext('2d', { willReadFrequently: true, alpha: false })!
  }

  /** null = zu klein oder abgeschnitten, um etwas zu erkennen */
  read(image: HTMLCanvasElement, crop: Crop, boxes: PersonBox[]): (Sample | null)[] {
    const list = boxes.slice(0, MAX_PEOPLE).map(patches)
    const scale = image.width / crop.size
    const ok = list.map((p, i) => [p.torso, p.legs].map((r, k) => {
      if (!r) return false
      const x = (r.x + crop.size / 2) * scale
      const y = (r.y + crop.size / 2) * scale
      const w = r.w * scale
      const h = r.h * scale
      if (w < 2 || h < 2 || x < 0 || y < 0 || x + w > image.width || y + h > image.height) return false
      this.g.drawImage(image, x, y, w, h, k * N, i * N, N, N)
      return true
    }))
    if (!ok.some((o) => o[0])) return ok.map(() => null)
    const all = this.g.getImageData(0, 0, N * 2, list.length * N).data
    return ok.map(([torso, legs], i) => {
      if (!torso) return null
      const a = cut(all, 0, i)
      const b = legs ? cut(all, 1, i) : null
      return { view: [...histogram(a), ...(b ? histogram(b) : new Array<number>(BINS).fill(0))], rgb: [average(a), b && average(b)] }
    })
  }
}

function cut(all: Uint8ClampedArray, col: number, row: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(N * N * 4)
  for (let y = 0; y < N; y++) out.set(all.subarray(((row * N + y) * N * 2 + col * N) * 4, ((row * N + y) * N * 2 + (col + 1) * N) * 4), y * N * 4)
  return out
}

function average(px: ArrayLike<number>): number[] {
  const s = [0, 0, 0]
  for (let i = 0; i < px.length; i += 4) for (let k = 0; k < 3; k++) s[k] += px[i + k]
  return s.map((v) => v / (px.length / 4))
}

function dot(a: number[], b: number[], from: number): number {
  let s = 0
  for (let i = from; i < from + BINS; i++) s += a[i] * b[i]
  return Math.min(1, s / (255 * 255))
}

/** Wert weich auf die zwei nächsten Stufen verteilen */
function spread(h: number[], at: number, steps: number[], v: number, weight: number): void {
  if (v <= steps[0]) h[at] += weight
  else if (v >= steps[steps.length - 1]) h[at + steps.length - 1] += weight
  else {
    let i = 0
    while (v > steps[i + 1]) i++
    const f = (v - steps[i]) / (steps[i + 1] - steps[i])
    h[at + i] += weight * (1 - f)
    h[at + i + 1] += weight * f
  }
}

function smooth(t: number): number {
  const c = Math.min(1, Math.max(0, t))
  return c * c * (3 - 2 * c)
}

const LINEAR = Float64Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4))

/** sRGB nach CIELAB: Helligkeit getrennt von der Farbe */
function lab(r: number, g: number, b: number): [number, number, number] {
  const [R, G, B] = [LINEAR[r | 0], LINEAR[g | 0], LINEAR[b | 0]]
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047)
  const y = f(0.2126 * R + 0.7152 * G + 0.0722 * B)
  const z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883)
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}
