import type { PersonBox } from '../combat/geometry'
import { estimateDistance, fullHeight } from '../combat/geometry'
import type { Zone } from '../combat/hit'
import type { Crop } from '../detect/types'
import { button, el } from './dom'

/** Kurz und ohne genaues Gerät, z. B. „iPhone 18.5, Chrome“ */
function browserName(): string {
  const ua = navigator.userAgent
  const ios = ua.match(/OS (\d+)[_.](\d+)/)
  const os = /iPhone|iPad/.test(ua) ? `iPhone${ios ? ` ${ios[1]}.${ios[2]}` : ''}` : /Android/.test(ua) ? 'Android' : 'Computer'
  const app = /CriOS|Chrome/.test(ua) ? 'Chrome' : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /Version\/.*Safari/.test(ua) ? 'Safari' : 'anderer Browser'
  return `${os}, ${app}`
}

/** Zählt Ereignisse der letzten Sekunde */
export class Rate {
  private stamps: number[] = []
  add(now: number): void {
    this.stamps.push(now)
  }
  get(now: number): number {
    while (this.stamps.length && this.stamps[0] < now - 1000) this.stamps.shift()
    return this.stamps.length
  }
}

interface Measure {
  meters: number
  start: number
  frames: number
  detections: number
  aimed: number
  head: number
  distance: number
}

export interface Measured {
  meters: number
  fps: number
  det: number
  hit: number
  head: number
  distance: number
}

const LEAD_MS = 2500
const MEASURE_MS = 6000
const KEY = 'rls-messung'

/** Testanzeige: Boxen, Bilder/s, Erkennungen/s und die Messung bei 2, 5 und 10 m */
export class DebugView {
  readonly root = el('div', 'debug')
  readonly canvas = el('canvas', 'debug-boxes')
  private text = el('pre')
  private table = el('div', 'results')
  private status = el('div', 'status', 'Auf die Person zielen, dann die echte Entfernung tippen.')
  private current: Measure | null = null
  private results = new Map<number, Measured>()
  private lastText = 0
  extra = ''

  constructor() {
    const row = el('div', 'row')
    for (const m of [2, 5, 10]) row.append(button('', `${m} m`, () => this.begin(m)))
    row.append(button('', 'Teilen', () => void this.share()))
    this.root.append(this.text, row, this.status, this.table)
    try {
      for (const r of JSON.parse(localStorage.getItem(KEY) ?? '[]') as Measured[]) this.results.set(r.meters, r)
    } catch {
      // alte oder kaputte Werte ignorieren
    }
    this.renderTable()
  }

  frame(now: number, fps: number, det: number, latency: number, people: PersonBox[], aim: Zone | null, aimBox: PersonBox | null): void {
    if (this.current) {
      const c = this.current
      const t = now - c.start
      if (t >= 0) {
        c.frames++
        if (aim) c.aimed++
        if (aim === 'head') c.head++
        if (aimBox) c.distance += estimateDistance(aimBox)
        this.status.textContent = `${c.meters} m: ruhig draufhalten, noch ${Math.ceil((MEASURE_MS - t) / 1000)} s`
        if (t >= MEASURE_MS) this.finish(c, t)
      } else this.status.textContent = `${c.meters} m: gleich geht's los, auf die Brust zielen`
    }
    if (now - this.lastText < 250) return
    this.lastText = now
    this.text.textContent = `${fps} Bilder/s   ${det} Erkennungen/s   ${Math.round(latency)} ms\n${people.length} Person(en)${aimBox ? `, im Ziel: ${aim === 'head' ? 'Kopf' : 'Körper'}, ca. ${estimateDistance(aimBox).toFixed(1)} m` : ''}\n${this.extra}`
  }

  detected(): void {
    if (this.current && performance.now() >= this.current.start) this.current.detections++
  }

  draw(w: number, h: number, unitPx: number, people: PersonBox[], crop: Crop | null, explain: (id: number) => string = () => ''): void {
    const c = this.canvas
    if (c.width !== w || c.height !== h) {
      c.width = w
      c.height = h
    }
    const g = c.getContext('2d')!
    g.clearRect(0, 0, w, h)
    const X = (v: number) => w / 2 + v * unitPx
    const Y = (v: number) => h / 2 + v * unitPx
    if (crop) {
      g.strokeStyle = 'rgba(255,255,255,.35)'
      g.setLineDash([5, 5])
      const s = crop.size * unitPx
      g.strokeRect(w / 2 - s / 2, h / 2 - s / 2, s, s)
      g.setLineDash([])
    }
    g.font = '12px system-ui'
    for (const b of people) {
      g.lineWidth = 2
      g.strokeStyle = '#f2efe8'
      g.strokeRect(X(b.x), Y(b.y), b.w * unitPx, b.h * unitPx)
      if (!b.clipTop) {
        g.strokeStyle = '#e0a63a'
        g.strokeRect(X(b.x + b.w / 4), Y(b.y), (b.w / 2) * unitPx, fullHeight(b) * 0.15 * unitPx)
      }
      g.fillStyle = '#f2efe8'
      g.fillText(`#${b.id}  ${Math.round(b.score * 100)} %  ${estimateDistance(b).toFixed(1)} m`, X(b.x) + 4, Y(b.y + b.h) - 5)
      g.fillText(explain(b.id), X(b.x) + 4, Y(b.y + b.h) + 14)
    }
  }

  private begin(meters: number): void {
    this.current = { meters, start: performance.now() + LEAD_MS, frames: 0, detections: 0, aimed: 0, head: 0, distance: 0 }
  }

  private finish(c: Measure, t: number): void {
    this.current = null
    const s = t / 1000
    this.results.set(c.meters, {
      meters: c.meters,
      fps: Math.round(c.frames / s),
      det: Math.round((c.detections / s) * 10) / 10,
      hit: Math.round((c.aimed / Math.max(1, c.frames)) * 100),
      head: Math.round((c.head / Math.max(1, c.frames)) * 100),
      distance: c.aimed ? Math.round((c.distance / c.aimed) * 10) / 10 : 0,
    })
    try {
      localStorage.setItem(KEY, JSON.stringify([...this.results.values()]))
    } catch {
      // privater Modus
    }
    this.status.textContent = `${c.meters} m gemessen.`
    this.renderTable()
  }

  private renderTable(): void {
    const rows = [...this.results.values()].sort((a, b) => a.meters - b.meters)
    this.table.innerHTML = rows.length
      ? `<table><tr><th></th><th>Treffer</th><th>Bilder/s</th><th>Erk./s</th><th>geschätzt</th></tr>${rows.map((r) => `<tr><td>${r.meters} m</td><td>${r.hit} %</td><td>${r.fps}</td><td>${r.det}</td><td>${r.distance || '–'} m</td></tr>`).join('')}</table>`
      : ''
  }

  private async share(): Promise<void> {
    const rows = [...this.results.values()].sort((a, b) => a.meters - b.meters)
    const text = [`RL-Shooter Messung (${browserName()})`, ...rows.map((r) => `${r.meters} m: ${r.hit} % Treffer (Kopf ${r.head} %), ${r.fps} Bilder/s, ${r.det} Erkennungen/s, geschätzt ${r.distance} m`), this.extra].join('\n')
    try {
      if (navigator.share) await navigator.share({ text })
      else {
        await navigator.clipboard.writeText(text)
        this.status.textContent = 'Kopiert.'
      }
    } catch {
      // abgebrochen
    }
  }
}
