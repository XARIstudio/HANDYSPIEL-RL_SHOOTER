/** Quadratischer Bildausschnitt um das Fadenkreuz. size in Einheiten der langen Bildseite. */
export interface Crop {
  size: number
}

/** Rohbox aus dem Modell, 0..1 innerhalb des Ausschnitts */
export interface RawBox {
  x: number
  y: number
  w: number
  h: number
  score: number
}

export interface Detection {
  /** Zeitpunkt des Kamerabilds (performance.now) */
  time: number
  crop: Crop
  boxes: RawBox[]
}

/** Austauschbare Personenerkennung: MediaPipe im Spiel, Mock im Test. */
export interface Detector {
  readonly label: string
  /** Warum schnellere Wege nicht gingen, leer = alles gut */
  readonly trouble: string
  /** true = rechnet auf der Seite selbst und hält dabei das Bild an */
  readonly blocking: boolean
  /** false = beschäftigt, dann wird das Bild übersprungen */
  readonly ready: boolean
  init(onProgress: (fraction: number) => void): Promise<void>
  detect(video: HTMLVideoElement, crop: Crop, time: number): Promise<Detection | null>
  close(): void
}
