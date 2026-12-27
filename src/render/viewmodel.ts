import * as THREE from 'three'
import { SWITCH_MS, type WeaponId } from '../combat/weapons'
import type { Materials } from './materials'
import { createModel, type WeaponModel } from './models'

export type GunId = Exclude<WeaponId, 'fireball'>

interface Pose {
  pos: [number, number, number]
  /** Neigung, Drehung, Rolle in Grad */
  rot: [number, number, number]
}

interface Feel {
  pose: Pose
  /** Rückstoß: nach hinten (m/s), hoch (Grad/s), zur Seite (Grad/s) */
  back: number
  up: number
  side: number
  stiffness: number
  damping: number
}

const FEEL: Record<GunId, Feel> = {
  pistol: { pose: { pos: [0.1, -0.098, -0.4], rot: [2.5, 9, 0] }, back: 1.5, up: 330, side: 60, stiffness: 300, damping: 21 },
  rifle: { pose: { pos: [0.115, -0.118, -0.38], rot: [3, 8, -2] }, back: 1.15, up: 74, side: 46, stiffness: 420, damping: 27 },
  shotgun: { pose: { pos: [0.115, -0.112, -0.38], rot: [3, 8, -2] }, back: 2.9, up: 380, side: 80, stiffness: 190, damping: 17 },
  sniper: { pose: { pos: [0.12, -0.142, -0.42], rot: [3.5, 8, -1] }, back: 3.1, up: 330, side: 50, stiffness: 160, damping: 16 },
}

class Spring {
  x = 0
  v = 0
  step(dt: number, k: number, c: number): void {
    this.v += (-k * this.x - c * this.v) * dt
    this.x += this.v * dt
  }
}

/** Die Waffe in der Hand: Haltung, Rückstoß, Verschluss, Nachladen, Ziehen. */
export class ViewModel {
  readonly group = new THREE.Group()
  current: GunId | null = null
  private models = {} as Record<GunId, WeaponModel>
  private back = new Spring()
  private up = new Spring()
  private side = new Spring()
  private sinceShot = 99
  private sinceSwitch = 99
  private time = 0
  private reload = 0

  constructor(m: Materials) {
    for (const id of Object.keys(FEEL) as GunId[]) {
      const model = createModel(id, m)
      model.root.visible = false
      this.models[id] = model
      this.group.add(model.root)
    }
  }

  get model(): WeaponModel | null {
    return this.current && this.models[this.current]
  }

  /** Einmal alle Modelle zeichnen lassen, damit beim ersten Wechsel nichts ruckelt */
  showAll(on: boolean): void {
    for (const [id, m] of Object.entries(this.models)) m.root.visible = on || id === this.current
  }

  select(id: WeaponId): void {
    this.current = id === 'fireball' ? null : id
    this.sinceSwitch = 0
    this.sinceShot = 99
    this.back.x = this.back.v = this.up.x = this.up.v = this.side.x = this.side.v = 0
    this.showAll(false)
  }

  shot(): void {
    if (!this.current) return
    const f = FEEL[this.current]
    this.back.v += f.back
    this.up.v += f.up
    this.side.v += f.side * (Math.random() * 2 - 1)
    this.sinceShot = 0
  }

  muzzleWorld(out: THREE.Vector3): THREE.Vector3 {
    const m = this.model
    return m ? m.root.localToWorld(out.copy(m.muzzle)) : out.set(0, -0.1, -0.5)
  }

  ejectWorld(out: THREE.Vector3): THREE.Vector3 | null {
    const m = this.model
    return m?.eject ? m.root.localToWorld(out.copy(m.eject)) : null
  }

  /** reload: 0..1, 0 = lädt nicht */
  update(dt: number, reload: number, empty: boolean): void {
    this.time += dt
    this.sinceShot += dt
    this.sinceSwitch += dt
    this.reload = reload
    const id = this.current
    if (!id) return
    const f = FEEL[id]
    const m = this.models[id]
    const steps = Math.max(1, Math.ceil(dt / 0.004))
    for (let i = 0; i < steps; i++) {
      const h = Math.min(dt, 0.05) / steps
      this.back.step(h, f.stiffness, f.damping)
      this.up.step(h, f.stiffness, f.damping)
      this.side.step(h, f.stiffness, f.damping)
    }

    // Ziehen: von unten hochkommen
    const draw = 1 - ease(Math.min(1, this.sinceSwitch / (SWITCH_MS / 1000)))
    // Nachladen: Waffe kippt zur Seite und kommt zurück
    const tilt = plateau(this.reload, 0.12, 0.84)
    const sway = Math.sin(this.time * 1.5) * 0.0011
    const breathe = Math.sin(this.time * 2.1 + 1) * 0.0013

    const [px, py, pz] = f.pose.pos
    const [rx, ry, rz] = f.pose.rot
    m.root.position.set(px + sway - tilt * 0.02, py + breathe - draw * 0.2 - tilt * 0.004, pz + this.back.x + tilt * 0.01)
    m.root.rotation.set(rad(rx + this.up.x - draw * 38 + tilt * 13 + bump(this.reload, 0.78, 0.06) * 3), rad(ry + this.side.x + tilt * 10), rad(rz + this.side.x * 0.6 - tilt * 30), 'YXZ')

    this.moveParts(id, m, empty)
  }

  private moveParts(id: GunId, m: WeaponModel, empty: boolean): void {
    const s = this.sinceShot
    const r = this.reload
    let action = 0
    if (id === 'pistol' || id === 'rifle') {
      const len = id === 'pistol' ? 0.11 : 0.07
      action = s < len ? Math.sin((s / len) * Math.PI) : 0
      // Leer geschossen: Verschluss bleibt hinten, bis das neue Magazin drin ist
      if (empty) action = Math.max(action, s > len * 0.5 ? 1 : 0)
      if (r > 0) action = empty && r < 0.8 ? 1 : bump(r, 0.8, 0.07)
    }

    // Durchladen von Hand nach jedem Schuss
    const cycle = id === 'shotgun' ? bump(s, 0.42, 0.2) : id === 'sniper' ? bump(s, 0.72, 0.36) : 0
    if (m.pump) {
      const p = Math.max(cycle, bump(r, 0.9, 0.07))
      m.pump.position.x = -p * 0.075
      action = p
    }
    if (m.bolt) {
      const p = Math.max(cycle, bump(r, 0.88, 0.09))
      // Erst Griff hoch, dann zurück
      m.bolt.position.set(-Math.max(0, p - 0.35) * 0.11, 0.02, 0)
      m.bolt.rotation.x = -Math.min(1, p / 0.35) * 0.95
      m.bolt.children.forEach((c) => (c.position.y = -0.02))
    }
    if (m.action) m.action.position.x = -action * m.actionTravel

    if (m.magazine) {
      // Altes Magazin fällt, neues kommt von unten
      const out = r > 0.16 && r < 0.42 ? (r - 0.16) / 0.26 : r >= 0.42 && r < 0.64 ? 1 - ease((r - 0.42) / 0.22) : 0
      m.magazine.position.set(-out * 0.05, -out * out * 0.34, 0)
      m.magazine.visible = !(r > 0.36 && r < 0.44)
    }
  }
}


function rad(d: number): number {
  return (d * Math.PI) / 180
}
function ease(t: number): number {
  return 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3)
}
function smooth(t: number): number {
  const c = Math.min(1, Math.max(0, t))
  return c * c * (3 - 2 * c)
}
/** 0 -> 1 -> 0 mit Halten in der Mitte */
function plateau(t: number, a: number, b: number): number {
  if (t <= 0 || t >= 1) return 0
  return smooth(t / a) * (1 - smooth((t - b) / (1 - b)))
}
/** Kurzer Ausschlag um die Mitte c */
function bump(t: number, c: number, half: number): number {
  const d = Math.abs(t - c) / half
  return d >= 1 ? 0 : smooth(1 - d)
}
