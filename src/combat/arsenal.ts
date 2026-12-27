import { SWITCH_MS, WEAPONS, WEAPON_ORDER, type WeaponId, type WeaponSpec } from './weapons'

export type ArsenalEvent =
  | { type: 'shot'; weapon: WeaponId; spreadDeg: number }
  | { type: 'dry'; weapon: WeaponId }
  | { type: 'reloadStart'; weapon: WeaponId; ms: number }
  | { type: 'reloadEnd'; weapon: WeaponId }
  | { type: 'reloadCancel'; weapon: WeaponId }
  | { type: 'switch'; weapon: WeaponId }
  | { type: 'chargeStart' }
  | { type: 'chargeCancel' }
  | { type: 'throw'; charge: number }

interface Slot {
  ammo: number
  /** Ab wann wieder geschossen werden darf */
  readyAt: number
}

/**
 * Magazine, Feuerrate, Nachladen und Aufladen. Kennt weder Bildschirm noch Uhr:
 * Zeiten kommen von außen, Ereignisse holt man mit takeEvents() ab.
 */
export class Arsenal {
  current: WeaponId = 'pistol'
  zoomed = false
  private slots = new Map<WeaponId, Slot>()
  private events: ArsenalEvent[] = []
  private trigger = false
  private firedThisPress = false
  private bloom = 0
  private lastTick = 0
  private drawnAt = 0
  private reloadUntil: number | null = null
  private chargeFrom: number | null = null

  constructor() {
    for (const id of WEAPON_ORDER) this.slots.set(id, { ammo: WEAPONS[id].magazine ?? 0, readyAt: 0 })
  }

  get spec(): WeaponSpec {
    return WEAPONS[this.current]
  }

  ammo(id: WeaponId = this.current): number {
    return this.slot(id).ammo
  }

  get reloading(): boolean {
    return this.reloadUntil !== null
  }

  /** 0..1, 0 wenn nicht nachgeladen wird */
  reloadProgress(now: number): number {
    if (this.reloadUntil === null) return 0
    return clamp01(1 - (this.reloadUntil - now) / this.spec.reloadMs)
  }

  chargeLevel(now: number): number {
    const f = this.spec.fireball
    if (this.chargeFrom === null || !f) return 0
    return clamp01((now - this.chargeFrom) / f.chargeMs)
  }

  get charging(): boolean {
    return this.chargeFrom !== null
  }

  /** Restliche Abklingzeit als Anteil, 1 = gerade benutzt */
  cooldown(id: WeaponId, now: number): number {
    return clamp01((this.slot(id).readyAt - now) / WEAPONS[id].intervalMs)
  }

  get spreadDeg(): number {
    const s = this.spec
    if (this.zoomed && s.zoom > 1) return s.zoomSpreadDeg
    return s.spreadDeg + this.bloom
  }

  press(now: number): void {
    if (this.trigger) return
    this.trigger = true
    this.firedThisPress = false
    if (this.spec.magazine !== null && this.ammo() === 0 && !this.reloading) this.events.push({ type: 'dry', weapon: this.current })
    this.tick(now)
  }

  release(now: number): void {
    if (!this.trigger) return
    this.trigger = false
    const f = this.spec.fireball
    if (f && this.chargeFrom !== null) {
      const held = now - this.chargeFrom
      const charge = this.chargeLevel(now)
      this.chargeFrom = null
      if (held < f.minChargeMs) {
        this.events.push({ type: 'chargeCancel' })
      } else {
        this.slot().readyAt = now + this.spec.intervalMs
        this.events.push({ type: 'throw', charge })
      }
    }
  }

  select(id: WeaponId, now: number): void {
    if (id === this.current) return
    this.abort()
    this.trigger = false
    this.zoomed = false
    this.bloom = 0
    this.current = id
    this.drawnAt = now + SWITCH_MS
    this.events.push({ type: 'switch', weapon: id })
  }

  reload(now: number): void {
    const s = this.spec
    if (s.magazine === null || this.reloading || this.ammo() >= s.magazine) return
    this.zoomed = false
    this.reloadUntil = Math.max(now, this.drawnAt) + s.reloadMs
    this.events.push({ type: 'reloadStart', weapon: this.current, ms: s.reloadMs })
  }

  toggleZoom(): void {
    if (this.spec.zoom > 1 && !this.reloading) this.zoomed = !this.zoomed
  }

  /** Alles abbrechen, zum Beispiel wenn die App in den Hintergrund geht */
  pause(): void {
    this.abort()
    this.trigger = false
    this.zoomed = false
  }

  /** Volle Magazine, zum Beispiel beim Wiedereinstieg */
  refill(): void {
    this.pause()
    this.bloom = 0
    for (const [id, s] of this.slots) {
      s.ammo = WEAPONS[id].magazine ?? 0
      s.readyAt = 0
    }
  }

  tick(now: number): void {
    const dt = Math.max(0, now - this.lastTick)
    this.lastTick = now
    const s = this.spec
    const slot = this.slot()

    if (this.reloadUntil !== null && now >= this.reloadUntil) {
      this.reloadUntil = null
      slot.ammo = s.magazine ?? 0
      this.events.push({ type: 'reloadEnd', weapon: this.current })
    }

    // Streuung beruhigt sich, sobald nicht mehr gehalten wird
    if (!this.trigger || this.reloading) this.bloom = Math.max(0, this.bloom - dt * 0.008)

    // Leeres Magazin lädt von selbst nach, sobald der letzte Schuss durch ist
    if (s.magazine !== null && slot.ammo === 0) {
      if (now >= slot.readyAt) this.reload(now)
      return
    }
    if (!this.trigger || this.reloading || now < this.drawnAt) return

    if (s.fireball) {
      if (this.chargeFrom === null && now >= slot.readyAt && !this.firedThisPress) {
        this.firedThisPress = true
        this.chargeFrom = now
        this.events.push({ type: 'chargeStart' })
      }
      return
    }

    if (now < slot.readyAt || (!s.auto && this.firedThisPress)) return

    this.firedThisPress = true
    slot.ammo--
    // Feste Taktung, damit die Feuerrate nicht von der Bildrate abhängt
    slot.readyAt = s.auto && now - slot.readyAt < s.intervalMs ? slot.readyAt + s.intervalMs : now + s.intervalMs
    this.events.push({ type: 'shot', weapon: s.id, spreadDeg: this.spreadDeg })
    this.bloom = Math.min(s.spreadMaxDeg, this.bloom + s.spreadPerShotDeg)
  }

  takeEvents(): ArsenalEvent[] {
    const e = this.events
    this.events = []
    return e
  }

  private abort(): void {
    if (this.reloadUntil !== null) {
      this.reloadUntil = null
      this.events.push({ type: 'reloadCancel', weapon: this.current })
    }
    if (this.chargeFrom !== null) {
      this.chargeFrom = null
      this.events.push({ type: 'chargeCancel' })
    }
  }

  private slot(id: WeaponId = this.current): Slot {
    return this.slots.get(id)!
  }
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v))
}
