import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { FOV_LONG_DEG, type PersonBox, type Point } from '../combat/geometry'
import type { WeaponId } from '../combat/weapons'
import { FireOrb } from './fire'
import { createMaterials } from './materials'
import { createAtlas, Particles, Tex } from './particles'
import { ViewModel } from './viewmodel'

const FOV = 50
/** Tiefe, in der Effekte am Ziel gezeichnet werden */
const FX_DEPTH = 6
const REAL = 2 * Math.tan((FOV_LONG_DEG / 2) * (Math.PI / 180))
const ORB_HOME = new THREE.Vector3(0.075, -0.115, -0.5)

const FLASH: Record<string, { size: number; alpha: number; smoke: number; light: number }> = {
  pistol: { size: 0.11, alpha: 0.85, smoke: 2, light: 1 },
  rifle: { size: 0.14, alpha: 0.62, smoke: 1, light: 0.7 },
  shotgun: { size: 0.26, alpha: 0.85, smoke: 6, light: 1.5 },
  sniper: { size: 0.24, alpha: 0.85, smoke: 5, light: 1.4 },
}

interface Casing {
  mesh: THREE.Mesh
  v: THREE.Vector3
  spin: THREE.Vector3
  life: number
}

interface Tracer {
  mesh: THREE.Mesh
  from: THREE.Vector3
  to: THREE.Vector3
  age: number
}

interface Flight {
  from: THREE.Vector3
  depth: number
  t: number
  duration: number
  charge: number
}

/** Alles Gezeichnete über dem Kamerabild: Waffe, Feuer, Einschläge. */
export class Stage {
  /** Pixel pro Bildeinheit auf dem Schirm, inklusive Zoom */
  unitPx = 1000
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(FOV, 0.5, 0.01, 60)
  private view: ViewModel
  private glow: Particles
  private smoke: Particles
  private orb = new FireOrb()
  private flight: Flight | null = null
  private flyOrb = new FireOrb()
  private muzzleLight = new THREE.PointLight(0xffb066, 0, 2, 1.6)
  private fireLight = new THREE.PointLight(0xff7a2a, 0, 2.5, 1.4)
  private sun = new THREE.DirectionalLight(0xffffff, 2)
  private casings: Casing[] = []
  private tracers: Tracer[] = []
  private height = 800
  private width = 400
  private ratio = 1
  private light = 1
  private lightGoal = 1
  private fireOn = false
  private hidden = false
  private emberClock = 0
  private tmp = new THREE.Vector3()

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' })
    this.renderer.setClearColor(0, 0)
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.ratio = Math.min(window.devicePixelRatio || 1, 2)

    const pmrem = new THREE.PMREMGenerator(this.renderer)
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture
    pmrem.dispose()
    this.sun.position.set(-0.6, 1.4, 0.7)
    this.scene.add(this.sun, this.muzzleLight, this.fireLight)

    const mats = createMaterials()
    this.view = new ViewModel(mats)
    this.scene.add(this.view.group)

    const atlas = createAtlas()
    this.glow = new Particles(260, true, atlas)
    this.smoke = new Particles(120, false, atlas)
    this.scene.add(this.smoke.mesh, this.glow.mesh, this.orb.group, this.flyOrb.group)

    const shell = new THREE.CylinderGeometry(0.0034, 0.0036, 0.017, 12)
    for (let i = 0; i < 14; i++) {
      const mesh = new THREE.Mesh(shell, mats.brass)
      mesh.visible = false
      this.scene.add(mesh)
      this.casings.push({ mesh, v: new THREE.Vector3(), spin: new THREE.Vector3(), life: 0 })
    }
    const beam = new THREE.CylinderGeometry(1, 1, 1, 6).rotateX(Math.PI / 2)
    for (let i = 0; i < 8; i++) {
      const mesh = new THREE.Mesh(beam, new THREE.MeshBasicMaterial({ color: 0xffdca0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }))
      mesh.visible = false
      this.scene.add(mesh)
      this.tracers.push({ mesh, from: new THREE.Vector3(), to: new THREE.Vector3(), age: 9 })
    }
  }

  /** Shader vorab übersetzen, sonst ruckelt der erste Schuss */
  warmUp(): void {
    this.view.showAll(true)
    this.orb.group.visible = this.flyOrb.group.visible = true
    for (const c of [...this.casings, ...this.tracers]) c.mesh.visible = true
    this.glow.add({ tex: Tex.Glow, x: 0, y: 0, z: -3, life: 0.01, size: 0.01, color: [0, 0, 0], alpha: 0.01 })
    this.renderer.compile(this.scene, this.camera)
    this.renderer.render(this.scene, this.camera)
    for (const c of [...this.casings, ...this.tracers]) c.mesh.visible = false
    this.orb.group.visible = this.flyOrb.group.visible = false
    this.view.showAll(false)
  }

  resize(w: number, h: number): void {
    this.width = w
    this.height = h
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.renderer.setPixelRatio(this.ratio)
    this.renderer.setSize(w, h, false)
  }

  /** Auf schwachen Handys weniger Pixel zeichnen. false = schon am Minimum */
  lowerQuality(): boolean {
    if (this.ratio <= 1) return false
    this.ratio = Math.max(1, this.ratio - 0.35)
    this.resize(this.width, this.height)
    return true
  }

  get pixelRatio(): number {
    return this.ratio
  }

  /** Helligkeit der echten Umgebung, 0..1 */
  setAmbient(luma: number): void {
    this.lightGoal = 0.4 + Math.min(1, luma * 1.5) * 0.85
  }

  select(id: WeaponId): void {
    this.view.select(id)
    this.fireOn = id === 'fireball'
  }

  /** impacts: Bildpunkte der Kugeln, hit = trifft eine Person */
  shot(id: WeaponId, impacts: { p: Point; hit: boolean; distance: number }[], scoped: boolean): void {
    this.view.shot()
    const f = FLASH[id]
    if (!f) return
    const m = this.view.muzzleWorld(this.tmp).clone()
    if (!scoped) {
      const k = f.size * (0.85 + Math.random() * 0.4)
      this.glow.add({ tex: Tex.Flash, x: m.x, y: m.y, z: m.z, life: 0.055, size: k, grow: 0.3, color: [1, 0.86, 0.62], colorEnd: [1, 0.5, 0.18], alpha: f.alpha })
      this.glow.add({ tex: Tex.Glow, x: m.x, y: m.y, z: m.z, life: 0.07, size: k * 0.62, color: [1, 0.95, 0.8], colorEnd: [1, 0.6, 0.25], alpha: 1 })
      for (let i = 0; i < f.smoke; i++) {
        this.smoke.add({ tex: Tex.Smoke, x: m.x + spread(0.01), y: m.y + spread(0.01), z: m.z - 0.02, vx: spread(0.1), vy: 0.04 + Math.random() * 0.06, vz: -0.3 * Math.random(), drag: 3, lift: 0.05, life: 0.5 + Math.random() * 0.5, size: 0.04, grow: 3, spin: spread(2), color: [0.72, 0.72, 0.74], alpha: 0.26 })
      }
      for (let i = 0; i < 4 + f.smoke; i++) {
        this.glow.add({ tex: Tex.Glow, x: m.x, y: m.y, z: m.z, vx: spread(0.7), vy: spread(0.7), vz: -1 - Math.random() * 2, drag: 2, life: 0.08 + Math.random() * 0.12, size: 0.006, color: [1, 0.75, 0.35], alpha: 1 })
      }
      this.muzzleLight.position.copy(m)
      this.muzzleLight.position.y += 0.03
      this.muzzleLight.intensity = f.light
    }
    if (id === 'pistol' || id === 'rifle') this.eject(0)
    if (!scoped) for (const i of impacts.slice(0, id === 'shotgun' ? 4 : 1)) this.trace(m, this.world(i.p, FX_DEPTH))
    for (const i of impacts) this.impact(i.p, i.hit, i.distance, id === 'shotgun' ? 0.6 : id === 'sniper' ? 1.5 : 1)
  }

  /** Hülse fliegt raus (bei Repetierwaffen erst beim Durchladen) */
  eject(size: number): void {
    const at = this.view.ejectWorld(this.tmp)
    const c = this.casings.shift()
    if (!at || !c) return
    this.casings.push(c)
    c.mesh.visible = true
    c.mesh.position.copy(at)
    c.mesh.scale.setScalar(1 + size)
    c.mesh.rotation.set(1.4, Math.random(), Math.random())
    c.v.set(0.55 + Math.random() * 0.35, 0.6 + Math.random() * 0.35, 0.12 + spread(0.2))
    c.spin.set(spread(30), spread(30), spread(30))
    c.life = 0.9
  }

  charge(level: number, heat: number): void {
    this.orbLevel = level
    this.orbHeat = heat
  }
  private orbLevel = 0
  private orbHeat = 1

  throwFireball(distance: number, seconds: number, charge: number): void {
    this.flight = { from: this.orb.group.position.clone(), depth: Math.max(3, distance), t: 0, duration: seconds, charge }
  }

  cancelFireball(): void {
    this.flight = null
  }

  explode(distance: number, hit: boolean): void {
    this.flight = null
    this.flyOrb.group.visible = false
    const s = this.size(0.55, Math.max(2.2, distance))
    const at = this.world({ x: 0, y: 0 }, FX_DEPTH)
    const n = hit ? 1 : 0.75
    this.glow.add({ tex: Tex.Glow, x: at.x, y: at.y, z: at.z, life: 0.32, size: s * 4.2 * n, color: [1, 0.55, 0.2], colorEnd: [0.8, 0.15, 0.02], alpha: 0.7 })
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * 6.28
      const v = s * (1 + Math.random() * 3)
      this.glow.add({ tex: Tex.Smoke, x: at.x, y: at.y, z: at.z + 0.05, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 3.6, lift: s * 1.5, life: 0.35 + Math.random() * 0.45, size: s * (0.8 + Math.random() * 0.9), grow: 0.9, spin: spread(3), color: [1, 0.72, 0.3], colorEnd: [0.75, 0.12, 0.02], alpha: 0.9 })
    }
    for (let i = 0; i < 30; i++) {
      const a = Math.random() * 6.28
      const v = s * (2 + Math.random() * 7)
      this.glow.add({ tex: Tex.Glow, x: at.x, y: at.y, z: at.z + 0.1, vx: Math.cos(a) * v, vy: Math.sin(a) * v + s, drag: 1.6, lift: -s * 5, life: 0.5 + Math.random() * 0.8, size: s * 0.09, color: [1, 0.7, 0.3], colorEnd: [1, 0.2, 0.02], alpha: 1 })
    }
    for (let i = 0; i < 12; i++) {
      this.smoke.add({ tex: Tex.Smoke, x: at.x + spread(s), y: at.y + spread(s), z: at.z, vx: spread(s), vy: s * (0.4 + Math.random()), drag: 1, delay: 0.12 + Math.random() * 0.15, life: 1.1 + Math.random() * 0.8, size: s * 1.4, grow: 1.3, spin: spread(1), color: [0.16, 0.14, 0.13], colorEnd: [0.4, 0.4, 0.4], alpha: 0.5 })
    }
  }

  /** Kleine Flammen auf einer brennenden Person */
  burnOn(b: PersonBox, dt: number): void {
    this.emberClock += dt
    while (this.emberClock > 0.035) {
      this.emberClock -= 0.035
      const at = this.world({ x: b.x + b.w * (0.25 + Math.random() * 0.5), y: b.y + b.h * (0.15 + Math.random() * 0.5) }, FX_DEPTH)
      const s = (b.w * this.unitPx * this.perPx(FX_DEPTH)) / 2
      this.glow.add({ tex: Tex.Smoke, x: at.x, y: at.y, z: at.z, vy: s * (1 + Math.random()), life: 0.4 + Math.random() * 0.3, size: s * (0.4 + Math.random() * 0.4), grow: -0.5, spin: spread(3), color: [1, 0.6, 0.2], colorEnd: [0.8, 0.12, 0.02], alpha: 0.75 })
    }
  }

  update(dt: number, s: { reload: number; empty: boolean; hidden: boolean }): void {
    this.light += (this.lightGoal - this.light) * Math.min(1, dt * 2)
    this.scene.environmentIntensity = this.light * 0.85
    this.sun.intensity = this.light * 2
    this.muzzleLight.intensity *= Math.exp(-dt * 34)

    this.view.group.visible = !s.hidden
    this.hidden = s.hidden
    this.view.update(dt, s.reload, s.empty)
    this.updateOrbs(dt)
    this.glow.update(dt)
    this.smoke.update(dt)

    for (const c of this.casings) {
      if (!c.mesh.visible) continue
      c.life -= dt
      if (c.life <= 0) c.mesh.visible = false
      c.v.y -= 4.2 * dt
      c.mesh.position.addScaledVector(c.v, dt)
      c.mesh.rotation.x += c.spin.x * dt
      c.mesh.rotation.z += c.spin.z * dt
    }
    for (const t of this.tracers) {
      if (!t.mesh.visible) continue
      t.age += dt
      const k = t.age / 0.07
      if (k >= 1) {
        t.mesh.visible = false
        continue
      }
      const a = t.from.clone().lerp(t.to, k * 0.8)
      const b = t.from.clone().lerp(t.to, Math.min(1, k * 0.8 + 0.35))
      t.mesh.position.copy(a).lerp(b, 0.5)
      t.mesh.lookAt(b)
      t.mesh.scale.set(0.0028, 0.0028, a.distanceTo(b))
      ;(t.mesh.material as THREE.MeshBasicMaterial).opacity = 0.55 * (1 - k)
    }
    this.renderer.render(this.scene, this.camera)
  }

  private updateOrbs(dt: number): void {
    const o = this.orb.group
    const goal = this.fireOn && !this.hidden && this.orbHeat > 0.02 ? (0.02 + this.orbLevel * 0.017) * Math.min(1, this.orbHeat * 1.4) : 0
    const size = o.scale.x + (goal - o.scale.x) * Math.min(1, dt * 14)
    o.scale.setScalar(Math.max(0.0001, size))
    o.visible = size > 0.002
    if (o.visible) {
      const shake = this.orbLevel * 0.0022
      o.position.set(ORB_HOME.x + spread(shake), ORB_HOME.y + this.orbLevel * 0.018 + spread(shake) + Math.sin(performance.now() / 600) * 0.003, ORB_HOME.z)
      this.orb.update(dt, 0.74 + this.orbLevel * 0.22)
      this.flames(o.position, size, dt, 1 + this.orbLevel * 1.5)
    }
    this.fireLight.intensity = o.visible ? 0.3 + this.orbLevel * 0.6 : 0
    this.fireLight.position.copy(o.position)

    const f = this.flight
    const g = this.flyOrb.group
    g.visible = !!f
    if (!f) return
    f.t = Math.min(1, f.t + dt / f.duration)
    // Startet in der Hand, zieht dann genau aufs Fadenkreuz
    const z = f.from.z - (f.depth - 0.5) * f.t
    const away = Math.pow(1 - f.t, 2.2)
    const lift = Math.sin(f.t * Math.PI) * 0.03 * f.depth * 0.3
    g.position.set((f.from.x * away * -z) / 0.5, (f.from.y * away * -z) / 0.5 + lift, z)
    const r = (0.05 + f.charge * 0.03) * (1 + f.t * 2.2)
    g.scale.setScalar(r)
    this.flyOrb.update(dt, 0.95)
    this.flames(g.position, r, dt, 2.4)
    if (Math.random() < dt * 40) {
      this.smoke.add({ tex: Tex.Smoke, x: g.position.x, y: g.position.y, z: g.position.z + r, vy: 0.15, life: 0.7, size: r * 1.6, grow: 1.6, spin: spread(2), color: [0.22, 0.2, 0.19], alpha: 0.3 })
    }
  }

  private flames(at: THREE.Vector3, r: number, dt: number, rate: number): void {
    let n = dt * 46 * rate
    while (n > Math.random()) {
      n--
      this.glow.add({ tex: Tex.Smoke, x: at.x + spread(r * 1.1), y: at.y + spread(r * 0.7), z: at.z + r * 0.3, vx: spread(r), vy: r * (2.5 + Math.random() * 3), life: 0.22 + Math.random() * 0.28, size: r * (0.9 + Math.random() * 0.8), grow: -0.6, spin: spread(4), color: [1, 0.55, 0.16], colorEnd: [0.75, 0.1, 0.01], alpha: 0.6 })
      if (Math.random() < 0.28) this.glow.add({ tex: Tex.Glow, x: at.x + spread(r), y: at.y + r * 0.4, z: at.z + r * 0.4, vx: spread(r * 4), vy: r * (3 + Math.random() * 6), life: 0.4 + Math.random() * 0.5, size: r * 0.13, color: [1, 0.75, 0.35], colorEnd: [1, 0.25, 0.03], alpha: 1 })
    }
  }

  private trace(from: THREE.Vector3, to: THREE.Vector3): void {
    const t = this.tracers.shift()!
    this.tracers.push(t)
    t.from.copy(from)
    t.to.copy(to)
    t.age = 0
    t.mesh.visible = true
  }

  private impact(p: Point, hit: boolean, distance: number, power: number): void {
    const at = this.world(p, FX_DEPTH)
    const s = Math.max(this.size(0.12, distance), 7 * this.perPx(FX_DEPTH)) * power
    this.glow.add({ tex: Tex.Glow, x: at.x, y: at.y, z: at.z, life: 0.09, size: s * (hit ? 2.6 : 1.8), color: hit ? [1, 0.93, 0.8] : [1, 0.7, 0.35], alpha: 0.85 })
    const n = hit ? 9 : 6
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28
      const v = s * (4 + Math.random() * 12)
      this.glow.add({ tex: Tex.Spark, x: at.x, y: at.y, z: at.z, vx: Math.cos(a) * v, vy: Math.sin(a) * v, rot: a, drag: 7, life: 0.12 + Math.random() * 0.16, size: s * (0.7 + Math.random() * 0.8), grow: -0.5, color: [1, 0.85, 0.6], colorEnd: [1, 0.4, 0.1], alpha: 1 })
    }
    for (let i = 0; i < 3; i++) {
      const g = hit ? 0.85 : 0.52
      this.smoke.add({ tex: Tex.Smoke, x: at.x + spread(s * 0.3), y: at.y + spread(s * 0.3), z: at.z - 0.05, vx: spread(s * 2), vy: s * Math.random() * 1.6, drag: 2, life: 0.35 + Math.random() * 0.4, size: s * 1.1, grow: 1.6, spin: spread(2), color: [g, g * 0.97, g * 0.92], alpha: 0.42 })
    }
  }

  /** Meter in der Tiefe, in der sie auf dem Schirm richtig groß aussehen */
  private size(meters: number, distance: number): number {
    return (meters / (distance * REAL)) * this.unitPx * this.perPx(FX_DEPTH)
  }

  private perPx(depth: number): number {
    return (2 * Math.tan((FOV / 2) * (Math.PI / 180)) * depth) / this.height
  }

  private world(p: Point, depth: number): THREE.Vector3 {
    const k = this.perPx(depth) * this.unitPx
    return new THREE.Vector3(p.x * k, -p.y * k, -depth)
  }
}

function spread(v: number): number {
  return (Math.random() * 2 - 1) * v
}
