import type { Crop, Detection, Detector, RawBox } from './types'

/** Person in Einheiten der langen Bildseite, Ursprung = Fadenkreuz */
export interface MockPerson {
  x: number
  y: number
  w: number
  h: number
}

/** Erfundene Personen statt echter Erkennung, für Tests und Entwicklung (?mock=1) */
export class MockDetector implements Detector {
  readonly label = 'Mock'
  readonly trouble = ''
  readonly blocking = false
  ready = false

  constructor(private script: (time: number) => MockPerson[] = wander) {}

  async init(onProgress: (f: number) => void): Promise<void> {
    onProgress(1)
    this.ready = true
  }

  async detect(_video: HTMLVideoElement, crop: Crop, time: number): Promise<Detection | null> {
    if (!this.ready) return null
    this.ready = false
    await new Promise((r) => setTimeout(r, 60))
    this.ready = true
    return { time, crop, boxes: toCrop(this.script(time), crop) }
  }

  close(): void {
    this.ready = false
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

/** Eine Person in etwa 5 m, die langsam hin und her geht */
function wander(time: number): MockPerson[] {
  return [{ x: Math.sin(time / 2600) * 0.12 - 0.045, y: -0.11, w: 0.09, h: 0.27 }]
}
