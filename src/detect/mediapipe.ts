import type { ObjectDetector } from '@mediapipe/tasks-vision'
import { createCore, INPUT, runCore, type CoreAssets, type Delegate } from './core'
import type { Crop, Detection, Detector, RawBox } from './types'
import type { WorkerReply, WorkerRequest } from './worker'

const BASE = `${import.meta.env.BASE_URL}detect/`
const CACHE = 'detect-0.10.21-1'

/** Probiert der Reihe nach: Grafikchip im Worker, Prozessor im Worker, dann beides direkt auf der Seite. */
type Mode = { delegate: Delegate; worker: boolean }

export class MediaPipeDetector implements Detector {
  label = 'lädt'
  trouble = ''
  private worker: Worker | null = null
  private direct: ObjectDetector | null = null
  private busy = false
  private seq = 0
  private waiting: ((boxes: RawBox[] | null) => void) | null = null
  private canvas = document.createElement('canvas')
  private g: CanvasRenderingContext2D
  private errors = 0

  /** force: 'cpu' oder 'gpu' zum Vergleichen auf echten Handys (?ki=cpu) */
  constructor(private force: string | null = null) {
    this.canvas.width = this.canvas.height = INPUT
    this.g = this.canvas.getContext('2d', { alpha: false })!
  }

  get ready(): boolean {
    return !this.busy && (this.worker !== null || this.direct !== null)
  }

  get blocking(): boolean {
    return this.direct !== null
  }

  async init(onProgress: (f: number) => void): Promise<void> {
    const canWorker = typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap === 'function'
    let modes: Mode[] = [
      { delegate: 'GPU', worker: true },
      { delegate: 'CPU', worker: true },
      { delegate: 'GPU', worker: false },
      { delegate: 'CPU', worker: false },
    ]
    if (this.force === 'cpu') modes = modes.filter((m) => m.delegate === 'CPU')
    if (this.force === 'gpu') modes = modes.filter((m) => m.delegate === 'GPU')
    const failed: string[] = []
    if (!canWorker) {
      modes = modes.filter((m) => !m.worker)
      failed.push('kein OffscreenCanvas')
    }

    // Fortschritt: WASM ist etwa 9,6 MB, das Modell 7,3 MB
    const part = { wasm: 0, model: 0 }
    const report = () => onProgress(Math.min(1, part.wasm * 0.57 + part.model * 0.43))
    const wasmP = load('vision_wasm_internal.wasm', 9574032, (f) => ((part.wasm = f), report()))
    const models = new Map<Delegate, Promise<Uint8Array>>()
    const model = (d: Delegate) => {
      if (!models.has(d)) {
        const [file, size] = d === 'GPU' ? ['person-f16.tflite', 7254339] : ['person-int8.tflite', 4602795]
        models.set(d, load(file as string, size as number, (f) => ((part.model = f), report())))
      }
      return models.get(d)!
    }
    void model(modes[0].delegate).catch(() => {})

    const wasmUrl = URL.createObjectURL(new Blob([(await wasmP) as BlobPart], { type: 'application/wasm' }))
    const loaderUrl = new URL(`${BASE}vision_wasm_internal.js`, location.href).href
    let last: unknown = null
    for (const m of modes) {
      try {
        const assets: CoreAssets = { loaderUrl, wasmUrl, model: (await model(m.delegate)).slice(), delegate: m.delegate }
        if (m.worker) await this.startWorker(assets)
        else this.direct = await createCore(assets, document.createElement('canvas'))
        await this.warmUp()
        this.trouble = failed.join('; ')
        this.label = `${m.delegate === 'GPU' ? 'Grafikchip' : 'Prozessor'}${m.worker ? '' : ', ohne Worker'}`
        return
      } catch (err) {
        last = err
        failed.push(`${m.delegate}${m.worker ? '' : ' direkt'}: ${String(err).split('\n')[0].slice(0, 90)}`)
        console.warn('Erkennung mit', m, 'nicht möglich:', err)
        this.close()
      }
    }
    throw new Error(`Personenerkennung startet nicht: ${String(last)}`)
  }

  async detect(video: HTMLVideoElement, crop: Crop, time: number): Promise<Detection | null> {
    const vw = video.videoWidth
    const vh = video.videoHeight
    if (!this.ready || !vw || !vh) return null
    const s = crop.size * Math.max(vw, vh)
    // Das Quadrat darf über das Bild hinausragen, dort bleibt es schwarz
    const k = INPUT / s
    if (s > Math.min(vw, vh)) {
      this.g.fillStyle = '#000'
      this.g.fillRect(0, 0, INPUT, INPUT)
    }
    this.g.drawImage(video, INPUT / 2 - (vw / 2) * k, INPUT / 2 - (vh / 2) * k, vw * k, vh * k)
    const boxes = await this.run(time)
    return boxes && { time, crop, boxes, image: this.canvas }
  }

  close(): void {
    this.worker?.terminate()
    this.worker = null
    this.direct?.close()
    this.direct = null
    this.waiting?.(null)
    this.waiting = null
    this.busy = false
  }

  private async run(time: number): Promise<RawBox[] | null> {
    this.busy = true
    try {
      if (this.direct) return runCore(this.direct, this.canvas, time)
      const image = await createImageBitmap(this.canvas)
      if (!this.worker) return null
      return await new Promise<RawBox[] | null>((resolve) => {
        this.waiting = resolve
        this.send({ type: 'frame', id: ++this.seq, image, time }, [image])
      })
    } finally {
      this.busy = false
    }
  }

  /** Erster Durchlauf dauert lange (Shader übersetzen), deshalb schon beim Laden */
  private async warmUp(): Promise<void> {
    this.errors = 0
    this.g.fillStyle = '#555'
    this.g.fillRect(0, 0, INPUT, INPUT)
    for (let i = 0; i < 2; i++) await this.run(performance.now())
    if (this.errors) throw new Error('Probelauf fehlgeschlagen')
  }

  private startWorker(assets: CoreAssets): Promise<void> {
    return new Promise((resolve, reject) => {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'classic' })
      this.worker = w
      const timer = setTimeout(() => reject(new Error('Zeitüberschreitung')), 25000)
      w.onerror = (e) => {
        clearTimeout(timer)
        this.waiting?.(null)
        this.waiting = null
        reject(new Error(e.message || 'Worker-Fehler'))
      }
      w.onmessage = (e: MessageEvent<WorkerReply>) => {
        const m = e.data
        if (m.type === 'result') {
          if (m.error) {
            this.errors++
            if (this.errors < 4) console.warn('Erkennung:', m.error)
          }
          const done = this.waiting
          this.waiting = null
          done?.(m.error ? null : m.boxes)
          return
        }
        clearTimeout(timer)
        if (m.type === 'ready') resolve()
        else reject(new Error(m.message))
      }
      this.send({ type: 'init', assets }, [assets.model.buffer as ArrayBuffer])
    })
  }

  private send(m: WorkerRequest, transfer: Transferable[]): void {
    this.worker?.postMessage(m, transfer)
  }
}

/** Lädt eine Datei mit Fortschritt und merkt sie sich fürs nächste Mal. */
async function load(file: string, size: number, onProgress: (f: number) => void): Promise<Uint8Array> {
  const url = new URL(BASE + file, location.href).href
  const cache = await openCache()
  const hit = await cache?.match(url)
  if (hit) {
    const buf = new Uint8Array(await hit.arrayBuffer())
    if (buf.length === size) {
      onProgress(1)
      return buf
    }
  }
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`)
  const chunks: Uint8Array[] = []
  let got = 0
  if (res.body) {
    const reader = res.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      got += value.length
      onProgress(Math.min(1, got / size))
    }
  } else {
    chunks.push(new Uint8Array(await res.arrayBuffer()))
  }
  onProgress(1)
  const blob = new Blob(chunks as BlobPart[])
  await cache?.put(url, new Response(blob)).catch(() => {})
  return new Uint8Array(await blob.arrayBuffer())
}

async function openCache(): Promise<Cache | null> {
  try {
    for (const k of await caches.keys()) if (k.startsWith('detect-') && k !== CACHE) await caches.delete(k)
    return await caches.open(CACHE)
  } catch {
    return null
  }
}
