/** Rückkamera, Neustart nach App-Wechsel und „Bildschirm anlassen“. */
export class CameraError extends Error {}

export class Camera {
  private stream: MediaStream | null = null
  private lock: WakeLockSentinel | null = null
  private wanted = false
  private starting: Promise<void> | null = null
  onLost: (message: string) => void = () => {}

  constructor(readonly video: HTMLVideoElement) {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.wanted) void this.revive()
    })
  }

  async start(): Promise<void> {
    this.wanted = true
    this.starting ??= this.open().finally(() => (this.starting = null))
    return this.starting
  }

  stop(): void {
    this.wanted = false
    this.release()
    void this.lock?.release().catch(() => {})
    this.lock = null
  }

  get info(): string {
    return `${this.video.videoWidth}×${this.video.videoHeight}`
  }

  private async open(): Promise<void> {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      throw new CameraError(inAppBrowser() ? 'Dieser Browser gibt die Kamera nicht frei. Öffne den Link direkt in Safari oder Chrome.' : 'Kein Zugriff auf die Kamera. Öffne den Link in Safari oder Chrome.')
    }
    this.release()
    const size = { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } }
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, ...size } })
    } catch (e) {
      throw new CameraError(explain(e))
    }
    if (!this.wanted) {
      stream.getTracks().forEach((t) => t.stop())
      return
    }
    this.stream = stream
    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (this.wanted && document.visibilityState === 'visible') void this.revive()
    })
    this.video.srcObject = stream
    await this.video.play()
    if (!this.video.videoWidth) await new Promise((r) => this.video.addEventListener('loadeddata', r, { once: true }))
    void this.keepAwake()
  }

  private async revive(): Promise<void> {
    const track = this.stream?.getVideoTracks()[0]
    try {
      if (!track || track.readyState === 'ended' || track.muted) await this.start()
      else {
        await this.video.play()
        void this.keepAwake()
      }
    } catch (e) {
      this.onLost(e instanceof Error ? e.message : String(e))
    }
  }

  private async keepAwake(): Promise<void> {
    try {
      this.lock = (await navigator.wakeLock?.request('screen')) ?? null
    } catch {
      // Nicht überall erlaubt (z. B. Stromsparmodus), dann eben ohne
    }
  }

  private release(): void {
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    this.video.srcObject = null
  }
}

export function inAppBrowser(): boolean {
  return /Instagram|FBAN|FBAV|FB_IAB|WhatsApp|Line\/|Snapchat|TikTok|musical_ly|BytedanceWebview/i.test(navigator.userAgent)
}

function explain(e: unknown): string {
  const name = e instanceof DOMException ? e.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return inAppBrowser()
      ? 'Dieser Browser gibt die Kamera nicht frei. Öffne den Link direkt in Safari oder Chrome.'
      : 'Die Kamera ist blockiert. Erlaube sie in den Website-Einstellungen des Browsers und lade die Seite neu.'
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Keine Kamera gefunden.'
  if (name === 'NotReadableError' || name === 'AbortError') return 'Die Kamera wird gerade von einer anderen App benutzt. Schließ sie und versuch es nochmal.'
  return `Die Kamera startet nicht (${String(e)}).`
}
