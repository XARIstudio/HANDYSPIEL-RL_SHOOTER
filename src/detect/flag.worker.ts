import jsQR from 'jsqr'

self.onmessage = (e: MessageEvent<Uint8ClampedArray>) => {
  const size = Math.sqrt(e.data.length / 4)
  const code = jsQR(e.data, size, size, { inversionAttempts: 'dontInvert' })
  self.postMessage(code?.data ?? null)
}
