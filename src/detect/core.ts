import { ObjectDetector } from '@mediapipe/tasks-vision'
import type { RawBox } from './types'

/** Kantenlänge des Bilds, das ins Modell geht (EfficientDet-Lite0 arbeitet mit 320) */
export const INPUT = 320

export type Delegate = 'GPU' | 'CPU'

export interface CoreAssets {
  loaderUrl: string
  wasmUrl: string
  model: Uint8Array
  delegate: Delegate
}

/** Der eigentliche MediaPipe-Aufruf, läuft im Worker oder notfalls direkt auf der Seite. */
export async function createCore(a: CoreAssets, canvas?: HTMLCanvasElement | OffscreenCanvas): Promise<ObjectDetector> {
  return ObjectDetector.createFromOptions(
    { wasmLoaderPath: a.loaderUrl, wasmBinaryPath: a.wasmUrl },
    {
      baseOptions: { modelAssetBuffer: a.model, delegate: a.delegate },
      canvas,
      runningMode: 'VIDEO',
      categoryAllowlist: ['person'],
      scoreThreshold: 0.25,
      maxResults: 8,
    },
  )
}

let lastStamp = 0

export function runCore(det: ObjectDetector, image: ImageBitmap | HTMLCanvasElement, time: number): RawBox[] {
  // MediaPipe verlangt streng steigende Zeitstempel
  lastStamp = Math.max(lastStamp + 1, Math.round(time))
  const res = det.detectForVideo(image, lastStamp)
  return res.detections.flatMap((d) => {
    const b = d.boundingBox
    if (!b) return []
    return [{ x: b.originX / INPUT, y: b.originY / INPUT, w: b.width / INPUT, h: b.height / INPUT, score: d.categories[0]?.score ?? 0 }]
  })
}
