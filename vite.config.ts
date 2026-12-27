import { defineConfig } from 'vite'

export default defineConfig({
  base: '/HANDYSPIEL-RL_SHOOTER/',
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  // Klassischer Worker: MediaPipe lädt sein WASM dort per importScripts.
  worker: { format: 'iife' },
})
