import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'

const BASE = '/HANDYSPIEL-RL_SHOOTER/'

/** Hängt dem Service Worker die Liste aller Dateien dieser Version an */
const worker: Plugin = {
  name: 'app-worker',
  apply: 'build',
  generateBundle(_, bundle) {
    const files = Object.keys(bundle).filter((f) => f.startsWith('assets/')).map((f) => BASE + f).sort()
    this.emitFile({ type: 'asset', fileName: 'sw.js', source: `const FILES = ${JSON.stringify(files)}\n${readFileSync('src/sw.js', 'utf8')}` })
  },
}

// Nur für den automatischen Test: eigener Verbindungsdienst auf diesem Rechner
const local = process.env.VITE_PEER

export default defineConfig({
  plugins: [worker, ...(local ? [{ name: 'test-peer', transformIndexHtml: (h: string) => h.replace('https://0.peerjs.com wss://0.peerjs.com', `http://${local} ws://${local}`) }] : [])],
  base: BASE,
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  // Klassischer Worker: MediaPipe lädt sein WASM dort per importScripts.
  worker: { format: 'iife' },
})
