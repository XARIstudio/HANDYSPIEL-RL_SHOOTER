/** Liest die QR-Codes der Flaggen aus dem Kamerabild. Das Bild bleibt auf dem Handy. */
export interface FlagEye {
  look(video: HTMLVideoElement, now: number, found: (team: number) => void): void
}

const FLAG_TEXT = 'RLS-FLAGGE-'

/** Kurzer Text aus Großbuchstaben, damit der Code grob und auf Entfernung lesbar bleibt */
export const flagText = (team: number): string => FLAG_TEXT + 'AB'[team]

/** Eine Stufe größer als nötig: erst ab da hat der Code eine Hilfsmarke und bleibt auch schräg lesbar */
export const FLAG_CODE = { border: 2, ecc: 'H', minVersion: 2 } as const

export function readFlag(text: string): number | null {
  const i = text.startsWith(FLAG_TEXT) ? ['A', 'B'].indexOf(text.slice(FLAG_TEXT.length)) : -1
  return i < 0 ? null : i
}

const EVERY_MS = 160
/** Kantenlänge des Ausschnitts, den der Worker bekommt */
export const EYE_SIZE = 460

export class FlagReader implements FlagEye {
  private worker: Worker | null = null
  private canvas = document.createElement('canvas')
  private busy = false
  private last = 0
  private wide = false

  look(v: HTMLVideoElement, now: number, found: (team: number) => void): void {
    if (this.busy || now - this.last < EVERY_MS) return
    this.last = now
    this.worker ??= new Worker(new URL('./flag.worker.ts', import.meta.url))
    this.canvas.width = this.canvas.height = EYE_SIZE
    const g = this.canvas.getContext('2d', { willReadFrequently: true })
    if (!g) return
    // Abwechselnd: Mitte in voller Auflösung (weit weg) und fast das ganze Bild (nah dran)
    this.wide = !this.wide
    const side = Math.min(v.videoWidth, v.videoHeight)
    const cut = this.wide ? side : Math.min(side, EYE_SIZE)
    g.drawImage(v, (v.videoWidth - cut) / 2, (v.videoHeight - cut) / 2, cut, cut, 0, 0, EYE_SIZE, EYE_SIZE)
    const px = g.getImageData(0, 0, EYE_SIZE, EYE_SIZE).data
    this.busy = true
    this.worker.onmessage = (e: MessageEvent<string | null>) => {
      this.busy = false
      const team = e.data === null ? null : readFlag(e.data)
      if (team !== null) found(team)
    }
    this.worker.onerror = (e) => {
      console.warn('Flagge lesen:', e.message)
      this.busy = false
    }
    this.worker.postMessage(px, [px.buffer])
  }
}

/** Für Tests: der Test bestimmt, welche Flagge zu sehen ist (?mock=test) */
export class StagedFlags implements FlagEye {
  look(_v: HTMLVideoElement, _now: number, found: (team: number) => void): void {
    const team = readFlag(FLAG_TEXT + ((globalThis as { rlsFlag?: string }).rlsFlag ?? ''))
    if (team !== null) found(team)
  }
}
