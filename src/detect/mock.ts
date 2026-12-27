import type { Crop, Detection, Detector, RawBox } from './types'

/** Person in Einheiten der langen Bildseite, Ursprung = Fadenkreuz */
export interface MockPerson {
  x: number
  y: number
  w: number
  h: number
  /** Farben von Oberteil und Hose, für Tests mit mehreren Spielern */
  shirt?: string
  legs?: string
}

/** Erfundene Personen statt echter Erkennung, für Tests und Entwicklung (?mock=1) */
export class MockDetector implements Detector {
  readonly label = 'Mock'
  readonly trouble = ''
  readonly blocking = false
  ready = false
  private canvas = document.createElement('canvas')

  constructor(private script: (time: number) => MockPerson[] = wander) {}

  async init(onProgress: (f: number) => void): Promise<void> {
    onProgress(1)
    this.ready = true
  }

  async detect(_video: HTMLVideoElement, crop: Crop, time: number): Promise<Detection | null> {
    if (!this.ready) return null
    this.ready = false
    const people = this.script(time)
    this.paint(people, crop)
    await new Promise((r) => setTimeout(r, 60))
    this.ready = true
    return { time, crop, boxes: toCrop(people, crop), image: this.canvas }
  }

  close(): void {
    this.ready = false
  }

  private paint(people: MockPerson[], crop: Crop): void {
    const size = (this.canvas.width = this.canvas.height = 320)
    const g = this.canvas.getContext('2d')!
    g.fillStyle = '#8a8f86'
    g.fillRect(0, 0, size, size)
    const k = size / crop.size
    for (const p of people) {
      const part = (color: string, from: number, to: number) => {
        g.fillStyle = color
        g.fillRect((p.x + crop.size / 2) * k, (p.y + p.h * from + crop.size / 2) * k, p.w * k, p.h * (to - from) * k)
      }
      part('#c49a80', 0, 0.16)
      part(p.shirt ?? '#a02020', 0.16, 0.52)
      part(p.legs ?? '#303850', 0.52, 1)
    }
  }
}

export function toCrop(people: MockPerson[], crop: Crop): RawBox[] {
  const out: RawBox[] = []
  for (const p of people) {
    const x1 = Math.max(0, p.x / crop.size + 0.5)
    const y1 = Math.max(0, p.y / crop.size + 0.5)
    const x2 = Math.min(1, (p.x + p.w) / crop.size + 0.5)
    const y2 = Math.min(1, (p.y + p.h) / crop.size + 0.5)
    if (x2 > x1 && y2 > y1) out.push({ x: x1, y: y1, w: x2 - x1, h: y2 - y1, score: 0.8 })
  }
  return out
}

/** Steht genau im Fadenkreuz (?mock=still) */
export function still(): MockPerson[] {
  return [{ x: -0.045, y: -0.11, w: 0.09, h: 0.27 }]
}

/** Der Test bestimmt selbst, wer wo steht (?mock=test) */
export function staged(): MockPerson[] {
  return (globalThis as { rlsPeople?: MockPerson[] }).rlsPeople ?? []
}

/** Eine Person in etwa 5 m, die langsam hin und her geht */
function wander(time: number): MockPerson[] {
  return [{ x: Math.sin(time / 2600) * 0.12 - 0.045, y: -0.11, w: 0.09, h: 0.27 }]
}
