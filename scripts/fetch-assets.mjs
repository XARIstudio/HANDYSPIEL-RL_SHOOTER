// Legt alles für die Personenerkennung unter public/detect/ ab:
// das WASM aus dem npm-Paket und das Modell von Google (mit Prüfsumme).
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const out = `${root}public/detect/`
const wasm = `${root}node_modules/@mediapipe/tasks-vision/wasm/`

const MODELS = [
  {
    file: 'person-f16.tflite',
    url: 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite',
    sha256: '4b59100025bea1235a84c1038879a6cccc9f6c49f5e41144e91e74d99e780993',
  },
  {
    file: 'person-int8.tflite',
    url: 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite',
    sha256: '0720bf247bd76e6594ea28fa9c6f7c5242be774818997dbbeffc4da460c723bb',
  },
]

const sha = (buf) => createHash('sha256').update(buf).digest('hex')

await mkdir(out, { recursive: true })
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
  await copyFile(wasm + f, out + f)
}

for (const m of MODELS) {
  const have = await readFile(out + m.file).catch(() => null)
  if (have && sha(have) === m.sha256) continue
  const res = await fetch(m.url)
  if (!res.ok) throw new Error(`Modell ${m.file}: HTTP ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  if (sha(buf) !== m.sha256) throw new Error(`Modell ${m.file}: Prüfsumme stimmt nicht`)
  await writeFile(out + m.file, buf)
  console.log(`Modell geladen: ${m.file} (${(buf.length / 1e6).toFixed(1)} MB)`)
}
