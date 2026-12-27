import * as THREE from 'three'

type Asking = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> }

/**
 * Wie sich das Handy gerade dreht. Damit zieht die Waffe träge nach und Rauch
 * bleibt an seinem Platz in der Welt. Ohne Sensor oder Erlaubnis bleibt alles auf 0.
 */
export class Motion {
  /** Drehung seit dem letzten Bild: hoch, links, gegen den Uhrzeiger (Bogenmaß) */
  readonly delta = new THREE.Vector3()
  private now = new THREE.Quaternion()
  private used = new THREE.Quaternion()
  private fresh = false
  private known = false
  private listening = false
  private euler = new THREE.Euler()
  private q = new THREE.Quaternion()

  /** Direkt nach einem Tippen aufrufen, das iPhone fragt sonst nicht */
  async start(): Promise<void> {
    if (this.listening || typeof DeviceOrientationEvent === 'undefined') return
    try {
      const ask = (DeviceOrientationEvent as Asking).requestPermission
      if (ask && (await ask.call(DeviceOrientationEvent)) !== 'granted') return
    } catch {
      return // dann ohne
    }
    if (this.listening) return
    this.listening = true
    window.addEventListener('deviceorientation', this.read)
  }

  private read = (e: DeviceOrientationEvent): void => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return
    const rad = Math.PI / 180
    this.euler.set(e.beta * rad, e.alpha * rad, -e.gamma * rad, 'YXZ')
    this.now.setFromEuler(this.euler).multiply(BACK_CAMERA)
    this.now.multiply(this.q.setFromAxisAngle(Z, -(screen.orientation?.angle ?? 0) * rad))
    this.fresh = true
  }

  /** Einmal pro Bild aufrufen */
  step(): THREE.Vector3 {
    this.delta.set(0, 0, 0)
    if (!this.fresh) return this.delta
    this.fresh = false
    if (this.known) {
      const d = this.q.copy(this.used).invert().multiply(this.now)
      const s = d.w < 0 ? -2 : 2
      // Sprung (Handy gedreht, Pause): nicht mitmachen
      if (Math.abs(d.w) > 0.96) this.delta.set(d.x * s, d.y * s, d.z * s)
    }
    this.known = true
    this.used.copy(this.now)
    return this.delta
  }
}

const Z = new THREE.Vector3(0, 0, 1)
/** Blick durch die Rückkamera statt auf den Bildschirm */
const BACK_CAMERA = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2)
