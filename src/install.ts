/** „Als App installieren“: Android fragt selbst, das iPhone braucht eine Anleitung. */

interface InstallPrompt extends Event {
  prompt(): Promise<void>
}

let offer: InstallPrompt | null = null

export const installed = (): boolean => matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || (navigator as { standalone?: boolean }).standalone === true

export function setupApp(onOffer: () => void): void {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    offer = e as InstallPrompt
    onOffer()
  })
  if (import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {})
}

/** false = Browser kann nicht selbst fragen, dann Anleitung zeigen */
export async function install(): Promise<boolean> {
  if (!offer) return false
  await offer.prompt()
  offer = null
  return true
}
