import * as THREE from 'three'
import { type PersonBox, type Point } from '../combat/geometry'
import { VIEW_AT_1M as REAL } from '../combat/hit'
import { isGun, type AttackId, type GunId, type WeaponId } from '../combat/weapons'
import { Bolts, IceCage, IceShard, PANE_DEPTH, Shields } from './attacks'
import { FireOrb } from './fire'
import { Flipbooks, type Sprite } from './flipbook'
import { loadGrenade, loadModels, type WeaponModel } from './models'
import { createAtlas, Particles, Tex } from './particles'
import { Surround } from './surround'
import { ViewModel } from './viewmodel'

const FOV = 50
/** Tiefe, in der Effekte am Ziel gezeichnet werden */
const FX_DEPTH = 6
const GRAVITY = 9.8
type Grenade = Awaited<ReturnType<typeof loadGrenade>>
const ORB_HOME = new THREE.Vector3(0.075, -0.115, -0.5)

const FLASH: Record<GunId, { size: number; alpha: number; smoke: number; light: number; star: boolean }> = {
  pistol: { size: 0.17, alpha: 0.95, smoke: 0.07, light: 1.2, star: false },
  rifle: { size: 0.24, alpha: 0.85, smoke: 0.06, light: 0.9, star: true },
  shotgun: { size: 0.38, alpha: 1, smoke: 0.22, light: 2.2, star: false },
  sniper: { size: 0.46, alpha: 1, smoke: 0.24, light: 2.2, star: true },
}

/** Hülsen als Umriss (Radius, Höhe) in mm und wie schnell sie fliegen */
const SHELLS: Record<GunId, { profile: [number, number][]; color: number; metal: number; speed: number }> = {
  pistol: { profile: [[0, 0], [4.9, 0], [4.9, 1.2], [4.3, 1.6], [4.9, 2.4], [4.8, 19], [4.3, 19], [4.2, 3]], color: 0xc99a4b, metal: 1, speed: 1 },
  rifle: { profile: [[0, 0], [4.8, 0], [4.8, 1.2], [4.2, 1.6], [4.8, 3], [4.6, 36], [3.3, 39], [3.2, 45], [2.8, 45], [2.8, 38]], color: 0xc4934a, metal: 1, speed: 1.25 },
  shotgun: { profile: [[0, 0], [11, 0], [11, 1.5], [10.2, 2], [10.2, 14], [10.1, 14.2], [10.1, 66], [8.8, 66], [8.8, 20]], color: 0x9c1a14, metal: 0.25, speed: 0.7 },
  sniper: { profile: [[0, 0], [7.4, 0], [7.4, 1.5], [6.6, 2], [7.4, 4], [6.9, 55], [4.7, 60], [4.7, 69], [4.2, 69], [4.2, 58]], color: 0xc4934a, metal: 1, speed: 0.7 },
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
  ice: boolean
}

/** Granate in echten Metern: rechts, oben, nach vorne (negativ) */
interface Thrown {
  at: THREE.Vector3
  v: THREE.Vector3
  spin: THREE.Vector3
  floor: number
  age: number
}

/** Alles Gezeichnete über dem Kamerabild: Waffe, Feuer, Einschläge. */
export class Stage {
  /** Pixel pro Bildeinheit auf dem Schirm, inklusive Zoom */
  unitPx = 1000
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(FOV, 0.5, 0.01, 60)
  private view: ViewModel
  private surround: Surround
  private glow: Particles
  private smoke: Particles
  private orb = new FireOrb()
  private flight: Flight | null = null
  private flyOrb = new FireOrb()
  private flames: Sprite[] = []
  private flameHeat = 0
  private flameGoal = 0
  private handFlame: Sprite | null = null
  private flyFlame: Sprite | null = null
  private bolts = new Bolts()
  private shields = new Shields()
  private iceHand = new IceShard()
  private iceFly = new IceShard()
  private cages = [new IceCage(), new IceCage()]
  private hand: AttackId | null = null
  private thrown: Thrown | null = null
  private grenadeHand: Grenade
  private grenadeFly: Grenade
  private handUp = 0
  private zapAt = 0
  private shells = {} as Record<GunId, { geo: THREE.BufferGeometry; mat: THREE.Material }>
  private turn = new THREE.Matrix4()
  private bang = 0
  private still = new THREE.Vector3()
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
  private tmp = new THREE.Vector3()

  /** progress: 0..1, Modelle und Effekte laden */
  static async create(canvas: HTMLCanvasElement, progress: (f: number) => void): Promise<Stage> {
    const books = new Flipbooks()
    const [models, grenade, other] = await Promise.all([loadModels(progress), loadGrenade(), loadGrenade(), books.load()])
    return new Stage(canvas, models, books, [grenade, other])
  }

  private constructor(
    canvas: HTMLCanvasElement,
    models: Record<GunId, WeaponModel>,
    private books: Flipbooks,
    grenades: [Grenade, Grenade],
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' })
    this.renderer.setClearColor(0, 0)
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.ratio = Math.min(window.devicePixelRatio || 1, 2)

    this.surround = new Surround(this.renderer)
    this.scene.environment = this.surround.texture
    this.sun.position.set(-0.6, 1.4, 0.7)
    this.scene.add(this.sun, this.muzzleLight, this.fireLight)

    this.view = new ViewModel(models)
    this.scene.add(this.view.group)

    const atlas = createAtlas()
    this.glow = new Particles(260, true, atlas)
    this.smoke = new Particles(120, false, atlas)
    this.scene.add(this.smoke.mesh, this.glow.mesh, this.orb.group, this.flyOrb.group, books.group, this.bolts.group, this.shields.group, this.iceHand.group, this.iceFly.group)
    ;[this.grenadeHand, this.grenadeFly] = grenades
    for (const g of grenades) g.root.visible = false
    if (this.grenadeFly.lever) this.grenadeFly.lever.visible = false
    if (this.grenadeFly.pin) this.grenadeFly.pin.visible = false
    this.scene.add(this.grenadeHand.root, this.grenadeFly.root, ...this.cages.map((c) => c.group))

    for (const [id, s] of Object.entries(SHELLS) as [GunId, (typeof SHELLS)[GunId]][]) {
      const geo = new THREE.LatheGeometry(s.profile.map(([r, y]) => new THREE.Vector2(r / 1000, (y - s.profile[4][1] / 2) / 1000)), 16)
      // Schrotpatrone: Boden aus Messing, Hülse aus rotem Kunststoff
      const y = geo.attributes.position
      const tone = new THREE.Color()
      const colors = new Float32Array(y.count * 3)
      for (let i = 0; i < y.count; i++) tone.set(id === 'shotgun' && y.getY(i) * 1000 + s.profile[4][1] / 2 < 14.1 ? 0xc99a4b : s.color).toArray(colors, i * 3)
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
      this.shells[id] = { geo, mat: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: s.metal, roughness: s.metal > 0.5 ? 0.28 : 0.42, side: THREE.DoubleSide }) }
    }
    for (let i = 0; i < 12; i++) {
      const mesh = new THREE.Mesh(this.shells.pistol.geo, this.shells.pistol.mat)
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
    const extra = [this.iceHand.group, this.grenadeHand.root, this.grenadeFly.root, ...this.cages.map((c) => c.group)]
    for (const g of extra) g.visible = true
    this.bolts.showAll(true)
    this.shields.showAll(true)
    for (const c of [...this.casings, ...this.tracers]) c.mesh.visible = true
    this.casings[1].mesh.material = this.shells.shotgun.mat
    this.books.warmUp(this.renderer)
    this.books.play({ sheet: 'rauch', at: new THREE.Vector3(0, 0, -3), size: 0.01, life: 1, alpha: 0.01 })
    this.glow.add({ tex: Tex.Glow, x: 0, y: 0, z: -3, life: 0.01, size: 0.01, color: [0, 0, 0], alpha: 0.01 })
    this.renderer.compile(this.scene, this.camera)
    this.renderer.render(this.scene, this.camera)
    for (const c of [...this.casings, ...this.tracers]) c.mesh.visible = false
    this.orb.group.visible = this.flyOrb.group.visible = false
    for (const g of extra) g.visible = false
    this.bolts.showAll(false)
    this.shields.showAll(false)
    this.books.clear()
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

  /** Kamerabild ansehen: Helligkeit und Spiegelungen auf der Waffe */
  see(video: HTMLVideoElement): void {
    this.surround.update(video)
    this.lightGoal = 0.62 + Math.min(1, this.surround.luma * 1.4) * 0.6
  }

  /** Wackeln des Kamerabilds durch Rückstoß und Explosionen */
  get shake(): Readonly<{ x: number; y: number; r: number }> {
    return this.view.shake
  }

  select(id: WeaponId): void {
    this.view.select(id)
    this.fireOn = id === 'fireball'
    this.hand = isGun(id) ? null : id
    this.handUp = 0
  }

  /** impacts: Bildpunkte der Kugeln, hit = trifft eine Person */
  shot(id: WeaponId, impacts: { p: Point; hit: boolean; distance: number }[], scoped: boolean): void {
    if (!isGun(id)) return
    const f = FLASH[id]
    const m = this.view.muzzleWorld(this.tmp).clone()
    this.view.shot(scoped)
    if (!scoped) {
      const size = f.size * (0.8 + Math.random() * 0.4)
      const still = Math.floor(Math.random() * 4) + (f.star ? 4 : 0)
      const at = new THREE.Vector3(m.x, m.y, m.z - 0.012)
      this.books.play({ sheet: 'blitz', at, size, still, life: 0.062, alpha: f.alpha, grow: 0.25, rot: f.star ? spread(0.2) : Math.random() * 6.28 })
      this.glow.add({ tex: Tex.Glow, x: m.x, y: m.y, z: m.z, life: 0.08, size: size * 1.5, color: [1, 0.72, 0.38], colorEnd: [1, 0.4, 0.12], alpha: 0.38 })
      // Pulverdampf zieht nach vorne weg und bleibt dann stehen
      this.books.play({ sheet: 'rauch', at: at.clone(), size: 0.1 + f.smoke, life: 0.9 + f.smoke * 3, alpha: 0.2 + f.smoke, grow: 1.1, rot: Math.random() * 6.28, tint: this.ambientTint(0.95), v: new THREE.Vector3(spread(0.03), 0.05, -0.35), world: true })
      const sparks = id === 'shotgun' ? 16 : id === 'sniper' ? 10 : 5
      for (let i = 0; i < sparks; i++) {
        this.glow.add({ tex: Tex.Glow, x: m.x, y: m.y, z: m.z, vx: spread(0.6), vy: spread(0.6) + 0.1, vz: -1.2 - Math.random() * 3, drag: 2.4, lift: -0.8, life: 0.08 + Math.random() * 0.2, size: 0.0045, color: [1, 0.78, 0.4], colorEnd: [1, 0.3, 0.05], alpha: 1 })
      }
      this.muzzleLight.position.copy(m)
      this.muzzleLight.position.y += 0.04
      this.muzzleLight.intensity = f.light
    }
    if (id === 'pistol' || id === 'rifle') this.eject(id)
    if (!scoped) for (const i of impacts.slice(0, id === 'shotgun' ? 4 : 1)) this.trace(m, this.world(i.p, FX_DEPTH))
    for (const i of impacts) this.impact(i.p, i.hit, i.distance, id === 'shotgun' ? 0.6 : id === 'sniper' ? 1.6 : 1)
  }

  /** Hülse fliegt raus (bei Repetierwaffen erst beim Durchladen) */
  private eject(id: GunId): void {
    const at = this.view.ejectWorld(this.tmp)
    const c = this.casings.shift()
    if (!at || !c) return
    this.casings.push(c)
    const k = SHELLS[id].speed
    c.mesh.geometry = this.shells[id].geo
    c.mesh.material = this.shells[id].mat
    c.mesh.visible = !this.hidden
    c.mesh.position.copy(at)
    c.mesh.rotation.set(-1.5 + spread(0.2), spread(0.2), spread(0.3))
    c.v.set(0.75 + Math.random() * 0.4, 0.75 + Math.random() * 0.4, 0.22 + spread(0.25)).multiplyScalar(k)
    c.spin.set(spread(26), spread(10), -12 - Math.random() * 18).multiplyScalar(k)
    c.life = 0.9
  }

  charge(level: number, heat: number): void {
    this.orbLevel = level
    this.orbHeat = heat
  }
  private orbLevel = 0
  private orbHeat = 1

  throwFireball(distance: number, seconds: number, charge: number): void {
    this.flight = { from: this.orb.group.position.clone(), depth: Math.max(3, distance), t: 0, duration: seconds, charge, ice: false }
  }

  throwIce(distance: number, seconds: number): void {
    this.handUp = -0.6
    this.flight = { from: ORB_HOME.clone(), depth: Math.max(3, distance), t: 0, duration: seconds, charge: 1, ice: true }
  }

  /** Alles, was noch fliegt, verschwindet */
  cancelThrows(): void {
    this.flight = null
    this.thrown = null
    this.grenadeFly.root.visible = false
  }

  /** Granate landet ungefähr in distance Metern unter dem Fadenkreuz */
  throwGrenade(distance: number): void {
    this.handUp = -0.6
    const at = new THREE.Vector3(0.12, -0.16, -0.6)
    const floor = -1.35
    const t = 0.55 + distance * 0.042
    // Kommt etwas früher auf und rutscht den Rest
    const reach = distance * 0.9
    this.thrown = {
      at,
      floor,
      age: 0,
      v: new THREE.Vector3(-at.x / t, (floor - at.y + 0.5 * GRAVITY * t * t) / t, (-reach - at.z) / t),
      spin: new THREE.Vector3(-9 - Math.random() * 5, spread(3), spread(4)),
    }
    this.view.jolt(0.35)
  }

  /** Wo die Granate gerade liegt: Bildpunkt und Entfernung. Dreht man sich weg, wandert sie aus dem Bild. */
  get grenade(): { p: Point; distance: number } | null {
    const g = this.thrown
    if (!g) return null
    // Hinter einem: weit neben dem Bild
    if (g.at.z > -0.4) return { p: { x: 9, y: 0 }, distance: 1 }
    return { p: { x: g.at.x / (-g.at.z * REAL), y: -g.at.y / (-g.at.z * REAL) }, distance: -g.at.z }
  }

  /** Blitz aus der Hand zur ersten Person und weiter zur nächsten. Ohne Ziel verpufft er. */
  lightning(targets: { p: Point; distance: number }[]): void {
    this.handUp = -0.5
    this.view.jolt(0.9)
    let from = ORB_HOME.clone().add(new THREE.Vector3(0, 0.03, 0))
    const list = targets.length ? targets : [{ p: { x: spread(0.03), y: spread(0.03) }, distance: 12 }]
    list.forEach((t, i) => {
      const to = this.world(t.p, FX_DEPTH)
      const w = Math.max(this.size(0.55, t.distance), 26 * this.perPx(FX_DEPTH))
      const delay = i * 0.07
      this.bolts.strike({ a: from, b: to, width: w, life: 0.5, delay, world: i > 0 })
      this.bolts.strike({ a: from, b: to, width: w * 0.55, life: 0.34, delay, rough: 0.2, world: i > 0 })
      // Seitenäste, die ins Leere gehen
      for (let k = 0; k < (i ? 1 : 3); k++) {
        const start = from.clone().lerp(to, 0.25 + Math.random() * 0.5)
        const end = start.clone().add(new THREE.Vector3(spread(w * 1.7), spread(w * 1.5), 0))
        this.bolts.strike({ a: start, b: end, width: w * 0.35, life: 0.24, delay: delay + 0.02, rough: 0.22, world: true })
      }
      this.glow.add({ tex: Tex.Glow, x: to.x, y: to.y, z: to.z, delay, life: 0.4, size: w * 3, color: [0.42, 0.56, 1], colorEnd: [0.12, 0.18, 0.6], alpha: targets.length ? 0.55 : 0.25, world: true })
      if (targets.length) {
        for (let k = 0; k < 16; k++) {
          const a = Math.random() * 6.28
          const v = w * (2 + Math.random() * 6)
          this.glow.add({ tex: k % 2 ? Tex.Spark : Tex.Glow, x: to.x, y: to.y, z: to.z + 0.1, vx: Math.cos(a) * v, vy: Math.sin(a) * v, rot: a, drag: 3, lift: -w * 7, delay, life: 0.2 + Math.random() * 0.45, size: w * (k % 2 ? 0.5 : 0.07), color: [0.8, 0.88, 1], colorEnd: [0.2, 0.32, 1], alpha: 1, world: true })
        }
        this.books.play({ sheet: 'rauch', at: to.clone(), size: w * 2.6, life: 1, alpha: 0.4, grow: 0.7, rot: Math.random() * 6, tint: this.ambientTint(0.75), world: true, v: new THREE.Vector3(0, w * 0.7, 0) })
      }
      from = to
    })
    this.muzzleLight.position.set(0.05, -0.05, -0.5)
    this.muzzleLight.color.set(0x8fb0ff)
    this.muzzleLight.intensity = 1.6
  }

  /** Eis zerspringt */
  shatter(distance: number, hit: boolean): void {
    this.flight = null
    const s = this.size(0.4, Math.max(2, distance))
    const at = this.world({ x: 0, y: 0 }, FX_DEPTH)
    this.glow.add({ tex: Tex.Glow, x: at.x, y: at.y, z: at.z, life: 0.35, size: s * 4, color: [0.55, 0.8, 1], colorEnd: [0.2, 0.4, 0.7], alpha: 0.4, world: true })
    for (let i = 0; i < 3; i++) {
      this.books.play({ sheet: 'rauch', at: at.clone().add(new THREE.Vector3(spread(s * 0.6), spread(s * 0.5), -0.02 * i)), size: s * (hit ? 4.2 : 3), life: 1.1 + i * 0.25, alpha: 0.6, grow: 0.7, rot: Math.random() * 6, tint: this.coldTint(), world: true, v: new THREE.Vector3(spread(s * 0.5), -s * 0.35, 0) })
    }
    for (let i = 0; i < 34; i++) {
      const a = Math.random() * 6.28
      const v = s * (1.5 + Math.random() * 6)
      const g = 0.72 + Math.random() * 0.28
      this.smoke.add({ tex: Tex.Chip, x: at.x, y: at.y, z: at.z + 0.1, vx: Math.cos(a) * v, vy: Math.sin(a) * v + s * 1.5, drag: 1.4, lift: -s * 11, life: 0.45 + Math.random() * 0.6, size: s * (0.05 + Math.random() * 0.16), spin: spread(18), color: [g * 0.8, g * 0.93, g], alpha: 0.85, world: true })
    }
  }

  /** Kristalle an einer eingefrorenen Person, jedes Bild aufrufen */
  iceOn(i: number, b: PersonBox): void {
    const c = this.cages[i]
    if (!c) return
    c.goal = 1
    c.place(this.world({ x: b.x, y: b.y }, FX_DEPTH), b.w * this.unitPx * this.perPx(FX_DEPTH), b.h * this.unitPx * this.perPx(FX_DEPTH))
    if (Math.random() < 0.09) {
      const w = b.w * this.unitPx * this.perPx(FX_DEPTH)
      const at = this.world({ x: b.x + b.w * Math.random(), y: b.y + b.h * (0.3 + Math.random() * 0.6) }, FX_DEPTH)
      this.books.play({ sheet: 'rauch', at, size: w * 1.3, life: 1.3, alpha: 0.28, grow: 0.6, rot: Math.random() * 6, tint: this.coldTint(), world: true, v: new THREE.Vector3(0, -w * 0.25, 0) })
    }
  }

  /** Schild vor einer Person, jedes Bild aufrufen */
  shieldOn(i: number, b: PersonBox): void {
    const k = this.unitPx * this.perPx(FX_DEPTH)
    this.shields.before(i, this.world({ x: b.x + b.w / 2, y: b.y + b.h * 0.48 }, FX_DEPTH).setZ(-FX_DEPTH + 0.2), Math.max(b.w * 1.55, b.h * 0.5) * k, b.h * 0.74 * k)
  }

  shieldUp(): void {
    this.shields.fresh()
  }

  /** Eigener Schild fängt etwas ab */
  shieldHit(broken: boolean): void {
    this.shields.hit()
    this.view.jolt(broken ? 1.8 : 0.9)
    if (!broken) return
    for (let i = 0; i < 40; i++) {
      const g = 0.75 + Math.random() * 0.25
      const x = spread(0.55)
      const y = spread(0.4)
      this.smoke.add({ tex: Tex.Chip, x, y, z: -PANE_DEPTH + 0.05, vx: x * 1.6 + spread(0.4), vy: y + 0.5 + Math.random() * 0.4, vz: 0.3 + Math.random() * 0.5, lift: -4.5, drag: 0.4, life: 0.6 + Math.random() * 0.4, size: 0.015 + Math.random() * 0.055, spin: spread(12), color: [g * 0.9, g * 0.97, g], alpha: 0.6 })
    }
  }

  /** Wo und wie weit weg es knallt */
  explode(distance: number, hit: boolean, p: Point = { x: 0, y: 0 }): void {
    this.flight = null
    this.thrown = null
    this.grenadeFly.root.visible = false
    const s = this.size(0.55, Math.max(2.2, distance)) * (hit ? 1 : 0.85)
    const at = this.world(p, FX_DEPTH)
    const near = Math.min(1, 4 / Math.max(2, distance))
    this.view.jolt(1 + near * 2.4)
    this.bang = 0.5 + near
    // Weicher Lichtschein statt grellem Blitz
    this.glow.add({ tex: Tex.Glow, x: at.x, y: at.y, z: at.z - 0.1, life: 0.55, size: s * 8, color: [1, 0.5, 0.18], colorEnd: [0.7, 0.14, 0.02], alpha: 0.5 })
    this.books.play({ sheet: 'explosion', at: at.clone(), size: s * 6.2, life: 1.9, rot: spread(0.5), world: true, v: new THREE.Vector3(0, s * 0.35, 0) })
    // Staub am Rand, wird von der Druckwelle weggeschoben
    for (const dir of [-1, 1]) {
      this.books.play({ sheet: 'rauch', at: at.clone().add(new THREE.Vector3(dir * s * 0.8, -s * 0.9, -0.05)), size: s * 3.4, life: 1.5, alpha: 0.5, grow: 0.8, rot: Math.random() * 6, tint: this.ambientTint(0.62), world: true, v: new THREE.Vector3(dir * s * 1.6, s * 0.1, 0) })
    }
    for (let i = 0; i < 46; i++) {
      const a = Math.random() * 6.28
      const v = s * (2 + Math.random() * 9)
      this.glow.add({ tex: i % 3 ? Tex.Glow : Tex.Spark, x: at.x, y: at.y, z: at.z + 0.1, vx: Math.cos(a) * v, vy: Math.sin(a) * v + s * 1.5, rot: a, drag: 1.7, lift: -s * 5, life: 0.5 + Math.random() * 1.1, size: s * (i % 3 ? 0.075 : 0.5), color: [1, 0.72, 0.32], colorEnd: [1, 0.2, 0.02], alpha: 1, world: true })
    }
    // Brocken
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * 3.14
      const v = s * (3 + Math.random() * 5)
      this.smoke.add({ tex: Tex.Chip, x: at.x, y: at.y, z: at.z + 0.1, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 0.7, lift: -s * 9, life: 0.8 + Math.random() * 0.4, size: s * (0.06 + Math.random() * 0.1), spin: spread(14), color: [0.1, 0.09, 0.08], alpha: 1, world: true })
    }
  }

  /** Flammen auf einer brennenden Person, jedes Bild aufrufen */
  burnOn(b: PersonBox): void {
    this.flameGoal = 1
    if (!this.flames.length) {
      for (let i = 0; i < 3; i++) this.flames.push(this.books.play({ sheet: 'flamme', at: new THREE.Vector3(), size: 0.01, life: 1.05 + i * 0.13, loop: true, alpha: 0 }))
      this.flames.forEach((f, i) => (f.age = i * 0.37))
    }
    const spots = [[0.5, 0.3, 1.25], [0.3, 0.5, 0.95], [0.7, 0.62, 0.9]]
    const w = b.w * this.unitPx * this.perPx(FX_DEPTH)
    this.flames.forEach((f, i) => {
      const [x, y, k] = spots[i]
      const at = this.world({ x: b.x + b.w * x, y: b.y + b.h * y }, FX_DEPTH)
      f.clip!.size = w * k
      f.clip!.stretch = 1.35
      f.clip!.at.set(at.x, at.y + w * k * 0.35, at.z + i * 0.01)
    })
    if (Math.random() < 0.3) {
      const at = this.world({ x: b.x + b.w * Math.random(), y: b.y + b.h * (0.2 + Math.random() * 0.4) }, FX_DEPTH)
      this.glow.add({ tex: Tex.Glow, x: at.x, y: at.y, z: at.z + 0.1, vx: spread(w * 0.4), vy: w * (1 + Math.random() * 1.5), life: 0.6 + Math.random() * 0.6, size: w * 0.035, color: [1, 0.7, 0.3], colorEnd: [1, 0.2, 0.02], alpha: 1, world: true })
    }
  }

  /** Ausgeschaltet: Die Person zerfällt kurz in Glut und Staub. Kein Blut. */
  down(b: PersonBox): void {
    const w = b.w * this.unitPx * this.perPx(FX_DEPTH)
    const h = b.h * this.unitPx * this.perPx(FX_DEPTH)
    const at = this.world({ x: b.x + b.w / 2, y: b.y + b.h * 0.42 }, FX_DEPTH)
    this.books.play({ sheet: 'rauch', at: at.clone(), size: Math.max(w * 2.4, h * 0.9), life: 1.3, alpha: 0.6, grow: 0.5, rot: Math.random() * 6, tint: this.ambientTint(0.9), world: true, v: new THREE.Vector3(0, h * 0.06, 0) })
    for (let i = 0; i < 54; i++) {
      const x = at.x + spread(w * 0.42)
      const y = at.y + spread(h * 0.42)
      this.glow.add({ tex: Tex.Glow, x, y, z: at.z + 0.1, vx: spread(w * 0.7), vy: h * (0.1 + Math.random() * 0.5), drag: 0.9, lift: h * 0.12, delay: Math.random() * 0.22, life: 0.5 + Math.random() * 1, size: w * (0.03 + Math.random() * 0.05), color: [1, 0.82, 0.5], colorEnd: [1, 0.25, 0.04], alpha: 1, world: true })
    }
  }

  /** turn: Drehung des Handys seit dem letzten Bild (hoch, links, rollen) */
  update(dt: number, s: { reload: number; empty: boolean; hidden: boolean; shield?: number; turn?: THREE.Vector3 }): void {
    const turn = s.turn ?? this.still
    this.light += (this.lightGoal - this.light) * Math.min(1, dt * 2)
    this.scene.environmentIntensity = this.light
    this.sun.intensity = this.light * 1.3
    this.muzzleLight.intensity *= Math.exp(-dt * 34)
    this.bang *= Math.exp(-dt * 5)

    this.view.group.visible = !s.hidden
    this.hidden = s.hidden
    if (this.view.update(dt, s.reload, s.empty, turn) && this.view.current) this.eject(this.view.current)
    this.updateOrbs(dt)
    this.updateHand(dt)
    this.updateGrenade(dt, turn)
    this.shields.update(dt, s.shield ?? 0, this.surround.luma * 1.4)
    for (const c of this.cages) c.update(dt)
    // Was in der Welt steht, wandert gegen die Drehung des Handys
    let world: THREE.Matrix4 | null = null
    if (turn.lengthSq() > 1e-9) {
      const k = (this.unitPx * this.perPx(1)) / REAL
      world = this.turn.makeRotationFromEuler(new THREE.Euler(-turn.x * k, -turn.y * k, -turn.z))
    }
    this.flameHeat += (this.flameGoal - this.flameHeat) * Math.min(1, dt * 5)
    this.flameGoal = 0
    for (const f of this.flames) f.clip!.alpha = this.flameHeat * 0.9
    if (this.flames.length && this.flameHeat < 0.02) {
      this.flames.forEach((f) => this.books.stop(f))
      this.flames = []
    }
    this.bolts.update(dt, world)
    this.books.update(dt, world)
    this.glow.update(dt, world)
    this.smoke.update(dt, world)

    for (const c of this.casings) {
      if (!c.mesh.visible) continue
      c.life -= dt
      if (c.life <= 0) c.mesh.visible = false
      c.v.y -= 5.5 * dt
      c.mesh.position.addScaledVector(c.v, dt)
      c.mesh.rotation.x += c.spin.x * dt
      c.mesh.rotation.y += c.spin.y * dt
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
      this.embers(o.position, size, dt, 0.5 + this.orbLevel * 2)
    }
    this.handFlame = this.flame(this.handFlame, o.visible, o.position, size * 5.6, 0.5 + this.orbLevel * 0.45)
    const flicker = 0.85 + Math.sin(performance.now() / 47) * 0.08 + Math.sin(performance.now() / 83) * 0.07
    this.fireLight.intensity = ((o.visible ? 0.3 + this.orbLevel * 0.8 : 0) + this.bang * 1.6) * flicker
    this.fireLight.position.copy(o.position)
    if (this.bang > 0.1) this.fireLight.position.set(0, 0.05, -1)

    this.iceFly.group.visible = false
    if (this.flight?.ice) this.flyIce(this.flight, dt)
    const f = this.flight?.ice ? null : this.flight
    const g = this.flyOrb.group
    g.visible = !!f
    if (!f) {
      this.flyFlame = this.flame(this.flyFlame, false, g.position, 0, 0)
      return
    }
    f.t = Math.min(1, f.t + dt / f.duration)
    // Startet in der Hand, zieht dann genau aufs Fadenkreuz
    const z = f.from.z - (f.depth - 0.5) * f.t
    const away = Math.pow(1 - f.t, 2.2)
    const lift = Math.sin(f.t * Math.PI) * 0.03 * f.depth * 0.3
    g.position.set((f.from.x * away * -z) / 0.5, (f.from.y * away * -z) / 0.5 + lift, z)
    const r = (0.05 + f.charge * 0.03) * (1 + f.t * 2.2)
    g.scale.setScalar(r)
    this.flyOrb.update(dt, 0.95)
    this.flyFlame = this.flame(this.flyFlame, true, g.position, r * 6, 1)
    this.embers(g.position, r, dt, 3)
    if (Math.random() < dt * 16) {
      this.books.play({ sheet: 'rauch', at: g.position.clone().add(new THREE.Vector3(0, 0, r)), size: r * 3.4, life: 0.9, alpha: 0.35, grow: 0.8, rot: Math.random() * 6, tint: [0.2, 0.19, 0.18], world: true })
    }
  }

  private flyIce(f: Flight, dt: number): void {
    const g = this.iceFly.group
    f.t = Math.min(1, f.t + dt / f.duration)
    const z = f.from.z - (f.depth - 0.5) * f.t
    const away = Math.pow(1 - f.t, 2)
    g.position.set((f.from.x * away * -z) / 0.5, (f.from.y * away * -z) / 0.5, z)
    g.visible = true
    g.scale.setScalar(0.2 + f.t * 0.25)
    // Spitze voraus, dreht sich um die eigene Achse
    g.rotation.set(-1.35, f.t * 9, 0, 'XYZ')
    for (let i = 0; i < 2; i++) {
      this.glow.add({ tex: Tex.Glow, x: g.position.x + spread(0.05), y: g.position.y + spread(0.05), z: z + 0.1, vy: -0.1, life: 0.3 + Math.random() * 0.3, size: 0.02 + f.t * 0.05, color: [0.7, 0.88, 1], colorEnd: [0.2, 0.4, 0.8], alpha: 0.7, world: true })
    }
    if (Math.random() < dt * 30) this.books.play({ sheet: 'rauch', at: g.position.clone(), size: 0.16 + f.t * 0.5, life: 0.6, alpha: 0.32, grow: 0.8, rot: Math.random() * 6, tint: this.coldTint(), world: true })
  }

  /** Was man bei Blitz, Eis und Granate in der Hand hat */
  private updateHand(dt: number): void {
    this.handUp = Math.min(1, this.handUp + dt * 4.2)
    const k = this.hidden ? 0 : Math.max(0, this.handUp)
    const up = 1 - Math.pow(1 - k, 3)
    const t = performance.now() / 1000
    const x = ORB_HOME.x + Math.sin(t * 1.3) * 0.0015
    const y = ORB_HOME.y - (1 - up) * 0.16 + Math.sin(t * 2) * 0.002

    const ice = this.iceHand.group
    ice.visible = this.hand === 'ice' && k > 0
    if (ice.visible) {
      ice.position.set(x + 0.01, y + 0.012, ORB_HOME.z)
      ice.scale.setScalar(0.125)
      ice.rotation.set(-0.75, 0.5 + Math.sin(t * 0.7) * 0.3, 0.12)
      if (Math.random() < dt * 5) this.books.play({ sheet: 'rauch', at: new THREE.Vector3(x + spread(0.02), y, ORB_HOME.z + 0.03), size: 0.09, life: 1.1, alpha: 0.26, grow: 0.8, rot: Math.random() * 6, tint: this.coldTint(), v: new THREE.Vector3(spread(0.01), -0.035, 0) })
    }

    const g = this.grenadeHand
    g.root.visible = this.hand === 'grenade' && k > 0
    if (g.root.visible) {
      // Aufziehen: Arm geht zurück, Splint ist raus
      const c = this.orbLevel
      if (g.pin) g.pin.visible = !this.pinOut
      g.root.position.set(x + 0.018 + c * 0.03, y - 0.004 + c * 0.028, ORB_HOME.z + 0.1 + c * 0.07)
      g.root.rotation.set(0.22 + c * 0.35, -0.85 + Math.sin(t * 0.8) * 0.04, -0.2 - c * 0.3)
      g.root.scale.setScalar(1)
    }

    if (this.hand === 'lightning' && k > 0) {
      const at = new THREE.Vector3(x, y + 0.02, ORB_HOME.z)
      this.fireLight.color.set(0x7c9cff)
      this.fireLight.position.copy(at)
      this.fireLight.intensity = 0.35 * up * (0.8 + Math.random() * 0.4)
      this.zapAt -= dt
      if (this.zapAt <= 0) {
        this.zapAt = 0.05 + Math.random() * 0.07
        const end = () => at.clone().add(new THREE.Vector3(spread(0.045), spread(0.035), spread(0.02)))
        this.bolts.strike({ a: end(), b: end(), width: 0.014, life: 0.16, rough: 0.28 })
      }
      this.glow.add({ tex: Tex.Glow, x: at.x, y: at.y, z: at.z, life: 0.05, size: 0.1 + Math.random() * 0.02, color: [0.32, 0.45, 1], alpha: 0.35 * up })
      this.glow.add({ tex: Tex.Glow, x: at.x, y: at.y, z: at.z, life: 0.05, size: 0.03, color: [0.8, 0.88, 1], alpha: 0.6 * up })
    } else if (this.hand !== 'lightning') this.fireLight.color.set(0xff7a2a)
    if (this.hand !== 'lightning') this.muzzleLight.color.set(0xffb066)
  }

  /** Splint gezogen? */
  pinOut = false

  private updateGrenade(dt: number, turn: THREE.Vector3): void {
    const g = this.thrown
    const root = this.grenadeFly.root
    root.visible = false
    if (!g) return
    g.age += dt
    if (turn.lengthSq() > 1e-9) {
      this.turn.makeRotationFromEuler(new THREE.Euler(-turn.x, -turn.y, -turn.z))
      g.at.applyMatrix4(this.turn)
      g.v.applyMatrix4(this.turn)
    }
    g.v.y -= GRAVITY * dt
    g.at.addScaledVector(g.v, dt)
    if (g.at.y < g.floor && g.v.y < 0) {
      g.at.y = g.floor
      if (g.v.y < -0.9) {
        this.onClink?.()
        g.v.y *= -0.34
        g.v.x *= 0.45
        g.v.z *= 0.45
        g.spin.multiplyScalar(0.6)
      } else g.v.y = 0
      g.v.x *= Math.exp(-dt * 3.2)
      g.v.z *= Math.exp(-dt * 3.2)
      g.spin.multiplyScalar(Math.exp(-dt * 2.4))
    }
    if (g.at.z > -0.4) return
    const k = (this.unitPx * this.perPx(1)) / REAL
    root.visible = !this.hidden
    root.position.set(g.at.x * k, g.at.y * k, g.at.z)
    // Etwas größer als echt, sonst sieht man sie auf dem Handy nicht
    root.scale.setScalar(k * (1 + Math.min(2.2, -g.at.z * 0.24)))
    root.rotation.x += g.spin.x * dt
    root.rotation.y += g.spin.y * dt
    root.rotation.z += g.spin.z * dt
    // Qualmt nur im Flug, am Boden soll man sie sehen
    if (g.v.lengthSq() > 4 && Math.random() < dt * 22) this.books.play({ sheet: 'rauch', at: root.position.clone(), size: 0.1 * k * (1 - g.at.z * 0.12), life: 0.7, alpha: 0.3, grow: 1, rot: Math.random() * 6, tint: this.ambientTint(0.9), world: true, v: new THREE.Vector3(0, 0.12, 0) })
  }

  /** Granate schlägt auf */
  onClink: (() => void) | null = null

  private coldTint(): [number, number, number] {
    const [r, g, b] = this.ambientTint(1.1)
    return [r * 0.82, g * 0.95, Math.min(1, b * 1.12)]
  }

  /** Lodernde Flamme um einen Feuerball */
  private flame(s: Sprite | null, on: boolean, at: THREE.Vector3, size: number, alpha: number): Sprite | null {
    if (!on) {
      if (s) this.books.stop(s)
      return null
    }
    s ??= this.books.play({ sheet: 'flamme', at: new THREE.Vector3(), size, life: 0.95, loop: true })
    const c = s.clip!
    c.size = size
    c.alpha = alpha
    c.stretch = 1.2
    // Der Brennpunkt liegt im Film unterhalb der Mitte
    c.at.set(at.x, at.y + size * 0.3, at.z)
    return s
  }

  private embers(at: THREE.Vector3, r: number, dt: number, rate: number): void {
    let n = dt * 14 * rate
    while (n > Math.random()) {
      n--
      this.glow.add({ tex: Tex.Glow, x: at.x + spread(r), y: at.y + r * 0.4, z: at.z + r * 0.4, vx: spread(r * 4), vy: r * (3 + Math.random() * 7), life: 0.4 + Math.random() * 0.6, size: r * (0.07 + Math.random() * 0.08), color: [1, 0.75, 0.35], colorEnd: [1, 0.25, 0.03], alpha: 1, world: true })
    }
  }

  /** Rauch und Staub so hell wie die Umgebung */
  private ambientTint(k: number): [number, number, number] {
    const v = k * Math.min(1, 0.35 + this.surround.luma * 1.1)
    return [v, v * 0.985, v * 0.96]
  }

  private trace(from: THREE.Vector3, to: THREE.Vector3): void {
    const t = this.tracers.shift()!
    this.tracers.push(t)
    t.from.copy(from)
    t.to.copy(to)
    t.age = 0
    t.mesh.visible = true
  }

  /** Person: heller Staub, Stofffetzen, wenig Funken. Wand: Funken und dunkler Staub. */
  private impact(p: Point, hit: boolean, distance: number, power: number): void {
    const at = this.world(p, FX_DEPTH)
    const s = Math.max(this.size(0.12, distance), 7 * this.perPx(FX_DEPTH)) * power
    this.glow.add({ tex: Tex.Glow, x: at.x, y: at.y, z: at.z, life: 0.09, size: s * (hit ? 3 : 2.2), color: hit ? [1, 0.93, 0.8] : [1, 0.7, 0.35], alpha: 0.8 })
    this.books.play({ sheet: 'rauch', at: at.clone(), size: s * (hit ? 7 : 5.5), life: hit ? 0.62 : 0.8, alpha: hit ? 0.72 : 0.6, grow: 0.5, rot: Math.random() * 6, tint: this.ambientTint(hit ? 1.05 : 0.66), world: true, v: new THREE.Vector3(spread(s), s * 0.8, 0) })
    const n = hit ? 7 : 11
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28
      const v = s * (5 + Math.random() * 14)
      this.glow.add({ tex: Tex.Spark, x: at.x, y: at.y, z: at.z, vx: Math.cos(a) * v, vy: Math.sin(a) * v, rot: a, drag: 7, life: 0.1 + Math.random() * 0.18, size: s * (0.7 + Math.random() * 0.9), grow: -0.5, color: [1, 0.85, 0.6], colorEnd: [1, 0.4, 0.1], alpha: 1, world: true })
    }
    for (let i = 0; i < (hit ? 9 : 5); i++) {
      const a = Math.random() * 6.28
      const v = s * (2 + Math.random() * 8)
      const g = hit ? 0.55 + Math.random() * 0.4 : 0.2
      this.smoke.add({ tex: Tex.Chip, x: at.x, y: at.y, z: at.z + 0.05, vx: Math.cos(a) * v, vy: Math.sin(a) * v + s * 4, drag: 2.2, lift: -s * 22, life: 0.35 + Math.random() * 0.35, size: s * (0.14 + Math.random() * 0.2), spin: spread(16), color: [g, g * 0.97, g * 0.92], alpha: 0.95, world: true })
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
