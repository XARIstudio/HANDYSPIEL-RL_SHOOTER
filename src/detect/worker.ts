import type { ObjectDetector } from '@mediapipe/tasks-vision'
import { createCore, runCore, type CoreAssets } from './core'

export type WorkerRequest = { type: 'init'; assets: CoreAssets } | { type: 'frame'; id: number; image: ImageBitmap; time: number }
export type WorkerReply =
  | { type: 'ready' }
  | { type: 'failed'; message: string }
  | { type: 'result'; id: number; boxes: import('./types').RawBox[]; error?: string }

const ctx = self as unknown as {
  postMessage(m: WorkerReply): void
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null
}

let det: ObjectDetector | null = null

// Kamerabilder verlassen das Handy nie: Der Worker darf nur eigene Dateien laden.
const realFetch = self.fetch.bind(self)
self.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), self.location.href)
  if (url.protocol !== 'blob:' && url.protocol !== 'data:' && url.origin !== self.location.origin) return Promise.reject(new Error('Gesperrt: ' + url.origin))
  return realFetch(input, init)
}

ctx.onmessage = async (e) => {
  const m = e.data
  if (m.type === 'init') {
    try {
      // Eigene Zeichenfläche mitgeben: MediaPipe erkennt sonst am Browsernamen
      // (z. B. Chrome auf dem iPhone) fälschlich, dass es im Worker nicht geht.
      det = await createCore(m.assets, new OffscreenCanvas(1, 1))
      ctx.postMessage({ type: 'ready' })
    } catch (err) {
      ctx.postMessage({ type: 'failed', message: String(err) })
    }
    return
  }
  let boxes: import('./types').RawBox[] = []
  let error: string | undefined
  try {
    if (det) boxes = runCore(det, m.image, m.time)
  } catch (err) {
    error = String(err)
  }
  m.image.close()
  ctx.postMessage({ type: 'result', id: m.id, boxes, error })
}
