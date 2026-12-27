import * as THREE from 'three'
import { isGun, SWITCH_MS, type GunId, type WeaponId } from '../combat/weapons'
import type { WeaponModel } from './models'

interface Feel {
  /** rechts, oben, Tiefe (Meter) */
  pos: [number, number, number]
  /** Neigung, Drehung, Rolle in Grad */
  rot: [number, number, number]
  /** Um diesen Punkt kippt die Waffe beim Schuss: Hand oder Schulter (oben, nach hinten) */
  pivot: [number, number]
  /** Rückstoß: nach hinten (m), hoch (Grad), zur Seite (Grad) */
  back: number
  up: number
  side: number
  /** So schnell kommt sie zurück (1/s) */
  settle: number
  /** Wackeln des Kamerabilds, 1 = 1 % der Bildhöhe */
  shake: number
}

const FEEL: Record<GunId, Feel> = {
  pistol: { pos: [0.088, -0.083, -0.29], rot: [2.5, 7.5, 0], pivot: [-0.05, 0.05], back: 0.034, up: 10, side: 2, settle: 9.5, shake: 0.7 },
  rifle: { pos: [0.092, -0.106, -0.3], rot: [2.6, 6.5, -1.5], pivot: [-0.02, 0.26], back: 0.021, up: 1.5, side: 0.75, settle: 11, shake: 0.42 },
  shotgun: { pos: [0.095, -0.1, -0.3], rot: [2.8, 6.5, -1.5], pivot: [-0.03, 0.3], back: 0.085, up: 8.5, side: 1.6, settle: 5.6, shake: 1.9 },
  sniper: { pos: [0.1, -0.128, -0.32], rot: [3, 6.5, -1], pivot: [-0.03, 0.3], back: 0.095, up: 6.5, side: 1.2, settle: 4.6, shake: 2.2 },
}

/** Schlagartig raus, langsam zurück. So fühlt sich Rückstoß echt an, eine Feder wäre zu weich. */
class Kick {
  x = 0
  private goal = 0
  add(v: number): void {
    this.goal += v
  }
  step(dt: number, attack: number, settle: number): number {
    this.x += (this.goal - this.x) * (1 - Math.exp(-dt * attack))
    this.goal *= Math.exp(-dt * settle)
    return this.x
  }
  clear(): void {
    this.x = this.goal = 0
  }
}

/** Durchladen von Hand nach dem Schuss, Zeiten in Sekunden. Die Geräusche in audio.ts richten sich danach. */
export const CYCLE = {
  shotgun: { back: [0.28, 0.39], fwd: [0.47, 0.57] },
  sniper: { up: [0.46, 0.55], back: [0.55, 0.68], fwd: [0.84, 0.96], down: [0.96, 1.05] },
} as const

/** Nachladen: Anteile der gesamten Dauer, ebenfalls passend zu audio.ts */
export const RELOAD = { out: 0.16, in: 0.6, rack: 0.78, rackEnd: 0.88, shells: (i: number) => 0.14 + i * 0.105 } as const

/** Die Waffe in der Hand: Haltung, Rückstoß, Verschluss, Nachladen, Ziehen, träges Nachziehen. */
export class ViewModel {
  readonly group = new THREE.Group()
  current: GunId | null = null
  /** Bild wackelt mit: x, y in Anteilen der Bildhöhe, r in Grad */
  readonly shake = { x: 0, y: 0, r: 0 }
  private back = new Kick()
  private up = new Kick()
  private side = new Kick()
  private roll = new Kick()
  private camUp = new Kick()
  private camSide = new Kick()
  private rattle = 0
  private sinceShot = 99
  private sinceSwitch = 99
  private time = 0
  private lag = new THREE.Vector3()
  private rate = new THREE.Vector3()
  private at = new THREE.Vector3()
  private pivot = new THREE.Vector3()

  constructor(private models: Record<GunId, WeaponModel>) {
    for (const m of Object.values(models)) {
      m.root.visible = false
      m.root.rotation.order = 'YXZ'
      this.group.add(m.root)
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
    this.current = isGun(id) ? id : null
    this.sinceSwitch = 0
    this.sinceShot = 99
    for (const k of [this.back, this.up, this.side, this.roll]) k.clear()
    this.showAll(false)
  }

  shot(scoped: boolean): void {
    if (!this.current) return
    const f = FEEL[this.current]
    const r = () => Math.random() * 2 - 1
    this.back.add(f.back * (0.92 + Math.random() * 0.16))
    this.up.add(f.up * (0.88 + Math.random() * 0.24))
    // Waffen ziehen leicht nach rechts oben weg
    this.side.add(-f.side * (0.25 + r()))
    this.roll.add(f.side * r() * 1.3)
    this.jolt(f.shake * (scoped ? 2.2 : 1))
    this.rattle = 1
    this.sinceShot = 0
  }

  /** Bild erschüttern, 1 = 1 % der Bildhöhe */
  jolt(strength: number): void {
    this.camUp.add(strength / 100)
    this.camSide.add((strength / 100) * (Math.random() * 1.2 - 0.6))
  }

  muzzleWorld(out: THREE.Vector3): THREE.Vector3 {
    const m = this.model
    return m ? m.root.localToWorld(out.copy(m.muzzle)) : out.set(0, -0.1, -0.5)
  }

  ejectWorld(out: THREE.Vector3): THREE.Vector3 | null {
    const m = this.model
    return m ? m.root.localToWorld(out.copy(m.eject)) : null
  }

  /**
   * reload: 0..1, 0 = lädt nicht. turn: Drehung des Handys seit dem letzten Bild.
   * Liefert true, wenn beim Durchladen gerade die Hülse herausfliegt.
   */
  update(dt: number, reload: number, empty: boolean, turn: THREE.Vector3): boolean {
    this.time += dt
    const before = this.sinceShot
    this.sinceShot += dt
    this.sinceSwitch += dt
    this.shake.y = this.camUp.step(dt, 95, 15)
    this.shake.x = this.camSide.step(dt, 95, 13)
    this.shake.r = this.shake.x * 28
    const id = this.current
    if (!id) return false
    const f = FEEL[id]
    const m = this.models[id]

    const back = this.back.step(dt, 85, f.settle * 1.25)
    const up = this.up.step(dt, 62, f.settle)
    const side = this.side.step(dt, 60, f.settle)
    const roll = this.roll.step(dt, 70, f.settle * 1.2)
    // Metall zittert nach dem Schuss kurz nach
    this.rattle *= Math.exp(-dt * 16)
    const buzz = Math.sin(this.time * 118) * this.rattle * f.back * 14

    // Träge Masse: Die Waffe hinkt der Bewegung hinterher und schwingt nach
    this.rate.lerp(this.at.copy(turn).divideScalar(Math.max(dt, 0.008)), 1 - Math.exp(-dt * 16))
    this.lag.lerp(this.at.copy(this.rate).clampLength(0, 3), 1 - Math.exp(-dt * 9))

    // Ziehen: von unten hochkommen
    const draw = 1 - ease(this.sinceSwitch / (SWITCH_MS / 1000))
    const shells = id === 'shotgun'
    // Nachladen: Waffe kippt zur Seite, damit man Magazin oder Ladeklappe sieht
    const tilt = plateau(reload, 0.1, 0.88)
    let nudge = 0 // Stoß, wenn etwas einrastet
    if (reload > 0) {
      if (shells) for (let i = 0; i < 6; i++) nudge += bump(reload, RELOAD.shells(i) + 0.03, 0.022) * 0.7
      else nudge = bump(reload, RELOAD.in + 0.035, 0.035) + bump(reload, RELOAD.rackEnd, 0.04) * 0.8 - bump(reload, RELOAD.rack + 0.03, 0.05) * 0.6
    }
    const c = this.cycle(id)
    const sway = Math.sin(this.time * 1.3) * 0.0012
    const breathe = Math.sin(this.time * 2.0 + 1) * 0.0014

    const [px, py, pz] = f.pos
    const [rx, ry, rz] = f.rot
    m.root.rotation.set(
      rad(rx + up + buzz - draw * 42 + tilt * (shells ? 16 : 12) + nudge * 2.2 + c.work * 2.6 + breathe * 160) - this.lag.x * 0.045,
      rad(ry + side + tilt * (shells ? 16 : 11) + c.work * 1.8 + sway * 120) - this.lag.y * 0.055,
      rad(rz + roll + buzz * 0.6 - tilt * (shells ? -34 : 32) - c.work * 5 - draw * 12) - this.lag.z * 0.06 - this.lag.y * 0.02,
    )
    // Um Hand oder Schulter kippen statt um den Lauf
    this.pivot.set(0, f.pivot[0], f.pivot[1])
    this.at.copy(this.pivot).applyEuler(m.root.rotation).negate().add(this.pivot)
    m.root.position.set(px + sway - tilt * 0.012 + this.lag.y * 0.006, py + breathe - draw * 0.17 + tilt * 0.014 + nudge * 0.0045 - this.lag.x * 0.005, pz + back + tilt * 0.012 + c.work * 0.012).add(this.at)

    this.moveParts(id, m, empty, reload, c)
    const out = id === 'shotgun' ? CYCLE.shotgun.back[1] : id === 'sniper' ? CYCLE.sniper.back[1] : -1
    return before < out && this.sinceShot >= out
  }

  /** Durchladen: slide = Verschluss hinten, lift = Kammergriff oben, work = Kraft der Hand */
  private cycle(id: GunId): { slide: number; lift: number; work: number } {
    const s = this.sinceShot
    if (id === 'shotgun') {
      const k = CYCLE.shotgun
      const slide = seg(s, ...k.back) - seg(s, ...k.fwd)
      return { slide, lift: 0, work: bump(s, 0.36, 0.13) - bump(s, 0.57, 0.1) * 0.7 }
    }
    if (id === 'sniper') {
      const k = CYCLE.sniper
      return { slide: seg(s, ...k.back) - seg(s, ...k.fwd), lift: seg(s, ...k.up) - seg(s, ...k.down), work: bump(s, 0.62, 0.2) - bump(s, 0.98, 0.14) * 0.6 }
    }
    return { slide: 0, lift: 0, work: 0 }
  }

  private moveParts(id: GunId, m: WeaponModel, empty: boolean, r: number, c: { slide: number; lift: number }): void {
    const s = this.sinceShot
    // Durchladen am Ende des Nachladens
    const rack = r > 0 ? seg(r, RELOAD.rack, RELOAD.rack + 0.05) - seg(r, RELOAD.rackEnd - 0.03, RELOAD.rackEnd) : 0
    let action = 0
    if (id === 'pistol' || id === 'rifle') {
      // Schlitten knallt zurück und läuft etwas langsamer vor
      const [out, home] = id === 'pistol' ? [0.022, 0.085] : [0.016, 0.06]
      action = s < out ? s / out : 1 - seg(s, out, home)
      // Leer geschossen: Verschluss bleibt hinten, bis das neue Magazin drin ist
      if (empty && s > out) action = 1
      if (r > 0) action = empty ? 1 - seg(r, RELOAD.rackEnd - 0.03, RELOAD.rackEnd) : rack
    }
    if (m.pump) {
      action = Math.max(c.slide, rack)
      m.pump.position.x = -action * 0.075
    }
    if (m.bolt) {
      const lift = r > 0 ? seg(r, RELOAD.rack - 0.05, RELOAD.rack) - seg(r, RELOAD.rackEnd, RELOAD.rackEnd + 0.04) : c.lift
      m.bolt.rotation.x = -lift * 1.05
      m.bolt.position.x = -Math.max(c.slide, rack) * 0.078
    }
    if (m.action) m.action.position.x = -action * m.actionTravel

    if (m.magazine) {
      // Altes Magazin fällt, neues kommt von unten und rastet ein
      const gone = 0.4
      const out = r > RELOAD.out && r < gone ? Math.pow((r - RELOAD.out) / (gone - RELOAD.out), 1.8) : r >= gone && r < RELOAD.in + 0.03 ? 1 - ease((r - gone) / (RELOAD.in + 0.03 - gone)) : 0
      m.magazine.position.set(-out * 0.03, -out * 0.3, 0)
      m.magazine.rotation.z = -out * 0.25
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
/** 0 vor a, 1 nach b */
function seg(t: number, a: number, b: number): number {
  return smooth((t - a) / (b - a))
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
