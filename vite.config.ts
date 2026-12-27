import { defineConfig } from 'vite'

// Nur für den automatischen Test: eigener Verbindungsdienst auf diesem Rechner
const local = process.env.VITE_PEER

export default defineConfig({
  plugins: local ? [{ name: 'test-peer', transformIndexHtml: (h) => h.replace('https://0.peerjs.com wss://0.peerjs.com', `http://${local} ws://${local}`) }] : [],
  base: '/HANDYSPIEL-RL_SHOOTER/',
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  // Klassischer Worker: MediaPipe lädt sein WASM dort per importScripts.
  worker: { format: 'iife' },
})
