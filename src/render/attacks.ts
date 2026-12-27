import * as THREE from 'three'

/** Bausteine für die Attacken: Blitze, Eis, Schild. Koordinaten wie die Kamera: Blick nach -z. */

const spread = (v: number) => (Math.random() * 2 - 1) * v

// ---------- Blitz ----------

const BOLT_POINTS = 65

/** Gezackte Linie zwischen zwei Punkten: immer wieder die Mitte verschieben */
function jag(a: THREE.Vector3, b: THREE.Vector3, rough: number, out: THREE.Vector3[]): void {
  const last = BOLT_POINTS - 1
  out[0].copy(a)
  out[last].copy(b)
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  for (let step = last, amp = len * rough; step > 1; step /= 2, amp *= 0.56) {
    for (let i = step / 2; i < last; i += step) {
      out[i].lerpVectors(out[i - step / 2], out[i + step / 2], 0.5)
      // Auf dem Schirm überall gleich zackig, auch dicht vor der Kamera
      const k = out[i].z / b.z
      out[i].x += spread(amp) * k
      out[i].y += spread(amp) * k
    }
  }
}

interface Strike {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  a: THREE.Vector3
  b: THREE.Vector3
  width: number
  rough: number
  age: number
  life: number
  delay: number
  jump: number
  world: boolean
  on: boolean
}

export class Bolts {
  readonly group = new THREE.Group()
  private pool: Strike[] = []
  private pts = Array.from({ length: BOLT_POINTS }, () => new THREE.Vector3())

  constructor(count = 14) {
    const index: number[] = []
    for (let i = 0; i < BOLT_POINTS - 1; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2)
    for (let n = 0; n < count; n++) {
      const geo = new THREE.BufferGeometry()
      const side = new Float32Array(BOLT_POINTS * 2)
      for (let i = 0; i < side.length; i++) side[i] = i % 2 ? 1 : -1
      const pos = new THREE.BufferAttribute(new Float32Array(BOLT_POINTS * 6), 3)
      pos.setUsage(THREE.DynamicDrawUsage)
      geo.setAttribute('position', pos)
      geo.setAttribute('side', new THREE.BufferAttribute(side, 1))
      geo.setIndex(index)
      const mat = new THREE.ShaderMaterial({
        uniforms: { power: { value: 1 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: 'attribute float side; varying float vS; void main() { vS = side; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: /* glsl */ `
          uniform float power; varying float vS;
          void main() {
            float d = abs(vS);
            float core = smoothstep(0.17, 0.03, d);
            float glow = pow(1.0 - d, 2.6);
            vec3 c = vec3(0.30, 0.46, 1.0) * glow * 0.75 + vec3(0.86, 0.92, 1.0) * core;
            float a = max(max(c.r, c.g), max(c.b, 0.001));
            gl_FragColor = vec4(c / a, min(1.0, a) * power);
          }`,
      })
      const mesh = new THREE.Mesh(geo, mat)
      mesh.frustumCulled = false
      mesh.renderOrder = 13
      mesh.visible = false
      this.group.add(mesh)
      this.pool.push({ mesh, a: new THREE.Vector3(), b: new THREE.Vector3(), width: 0, rough: 0, age: 0, life: 0, delay: 0, jump: 0, world: false, on: false })
    }
  }

  /** width = Breite des Scheins am Ende b, wird zur Kamera hin passend breiter */
  strike(o: { a: THREE.Vector3; b: THREE.Vector3; width: number; life: number; rough?: number; delay?: number; world?: boolean }): void {
    const s = this.pool.find((x) => !x.on) ?? this.pool[0]
    s.a.copy(o.a)
    s.b.copy(o.b)
    Object.assign(s, { width: o.width, life: o.life, rough: o.rough ?? 0.13, delay: o.delay ?? 0, world: o.world ?? false, age: 0, jump: 0, on: true })
  }

  showAll(on: boolean): void {
    for (const s of this.pool) s.mesh.visible = on
  }

  update(dt: number, turn: THREE.Matrix4 | null): void {
    for (const s of this.pool) {
      if (!s.on) continue
      if (s.delay > 0) {
        s.delay -= dt
        s.mesh.visible = false
        continue
      }
      s.age += dt
      if (s.age >= s.life) {
        s.on = s.mesh.visible = false
        continue
      }
      if (turn && s.world) {
        s.b.applyMatrix4(turn)
        s.a.applyMatrix4(turn)
      } else if (turn) s.b.applyMatrix4(turn)
      s.mesh.visible = true
      // Springt ein paar Mal um und glimmt dann aus. Weich, kein Stroboskop.
      s.jump -= dt
      if (s.jump <= 0) {
        s.jump = 0.055 + Math.random() * 0.03
        this.draw(s)
      }
      const t = s.age / s.life
      s.mesh.material.uniforms.power.value = Math.min(1, s.age * 40) * Math.pow(1 - t, 0.8)
    }
  }

  private draw(s: Strike): void {
    jag(s.a, s.b, s.rough, this.pts)
    const pos = s.mesh.geometry.attributes.position as THREE.BufferAttribute
    const arr = pos.array as Float32Array
    const last = BOLT_POINTS - 1
    for (let i = 0; i <= last; i++) {
      const p = this.pts[i]
      const q = this.pts[Math.min(last, i + 3)]
      const o = this.pts[Math.max(0, i - 3)]
      // Quer zur Linie, wie sie auf dem Schirm liegt
      const dx = q.x / -q.z - o.x / -o.z
      const dy = q.y / -q.z - o.y / -o.z
      const n = Math.hypot(dx, dy) || 1
      const w = s.width * (p.z / s.b.z) * (1.5 - 0.5 * (p.z / s.b.z)) * (0.8 + Math.random() * 0.4) * 0.5
      arr.set([p.x - (dy / n) * w, p.y + (dx / n) * w, p.z, p.x + (dy / n) * w, p.y - (dx / n) * w, p.z], i * 6)
    }
    pos.needsUpdate = true
  }
}

// ---------- Eis ----------

export const ICE = new THREE.MeshStandardMaterial({ color: 0x93cdf0, emissive: 0x0f3550, metalness: 0.05, roughness: 0.1, transparent: true, opacity: 0.78, flatShading: true, envMapIntensity: 1.7 })

/** Sechskantiger Splitter, Spitze nach +y, Länge 1 */
export function shardGeometry(seed: number): THREE.BufferGeometry {
  let s = seed * 7919 + 13
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647)
  const n = 6
  const rings = [[-0.5, 0.05], [-0.36, 0.13], [0.12, 0.15], [0.34, 0.085], [0.5, 0]]
  const skew = [r() * 0.1 - 0.05, r() * 0.1 - 0.05]
  const verts: THREE.Vector3[][] = rings.map(([y, rad]) =>
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2 + r() * 0.35
      const k = rad * (0.78 + r() * 0.44)
      return new THREE.Vector3(Math.cos(a) * k + skew[0] * (y + 0.5), y + (rad ? r() * 0.06 - 0.03 : 0), Math.sin(a) * k + skew[1] * (y + 0.5))
    }),
  )
  const out: number[] = []
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => out.push(...a, ...b, ...c)
  for (let k = 0; k < rings.length - 1; k++) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      tri(verts[k][i], verts[k + 1][i], verts[k][j])
      tri(verts[k][j], verts[k + 1][i], verts[k + 1][j])
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3))
  g.computeVertexNormals()
  return g
}

/** Ein großer Splitter mit ein paar kleinen dran, für Hand und Flug */
export class IceShard {
  readonly group = new THREE.Group()

  constructor() {
    const main = new THREE.Mesh(shardGeometry(1), ICE)
    this.group.add(main)
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(shardGeometry(i + 2), ICE)
      m.scale.setScalar(0.34 + i * 0.05)
      m.position.set(Math.cos(i * 1.7) * 0.09, -0.3 + i * 0.05, Math.sin(i * 1.7) * 0.09)
      m.rotation.set(Math.sin(i * 1.7) * 0.55, 0, -Math.cos(i * 1.7) * 0.55)
      this.group.add(m)
    }
    this.group.visible = false
  }
}

/** Eiskristalle, die an einer Person hochwachsen */
export class IceCage {
  readonly group = new THREE.Group()
  private spikes: { mesh: THREE.Mesh; x: number; y: number; size: number }[] = []
  private level = 0
  /** Diesen Wert jedes Bild setzen, solange sie eingefroren ist */
  goal = 0

  constructor() {
    const spots = [[-0.42, 0.98, 0.34, 0.5], [-0.2, 1, 0.46, 0.22], [0.06, 1.01, 0.4, -0.04], [0.28, 0.99, 0.5, -0.3], [0.46, 0.97, 0.3, -0.62], [-0.52, 0.72, 0.2, 1.0], [0.5, 0.7, 0.22, -1.0], [-0.08, 0.9, 0.4, 0.12], [0.16, 0.84, 0.32, -0.2], [-0.3, 0.8, 0.28, 0.4], [0.36, 0.82, 0.3, -0.42]]
    spots.forEach(([x, y, size, lean], i) => {
      const mesh = new THREE.Mesh(shardGeometry(i + 11), ICE)
      mesh.rotation.set(0.15, i, lean)
      mesh.renderOrder = 6
      this.group.add(mesh)
      this.spikes.push({ mesh, x, y, size })
    })
    this.group.visible = false
  }

  /** at = obere linke Ecke der Person, w und h in Szenenmaß */
  place(at: THREE.Vector3, w: number, h: number): void {
    this.spikes.forEach((s, i) => {
      s.mesh.position.set(at.x + w * (0.5 + s.x), at.y - h * s.y + h * s.size * 0.32 * this.level, at.z + 0.02 * (i % 3))
      const k = Math.min(1, Math.max(0.001, this.level * 1.6 - i * 0.05))
      s.mesh.scale.set(h * s.size * 0.8 * k, h * s.size * k, h * s.size * 0.8 * k)
    })
  }

  update(dt: number): boolean {
    this.level += (this.goal - this.level) * Math.min(1, dt * (this.goal ? 9 : 14))
    this.goal = 0
    this.group.visible = this.level > 0.03
    return this.group.visible
  }
}

// ---------- Schild ----------

/** Durchsichtige Scheibe mit Gummirand, Griffspuren und Spiegelungen */
function paneTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = 768
  const g = c.getContext('2d')!
  const shape = (inset: number, r: number) => {
    g.beginPath()
    g.roundRect(inset, inset, c.width - inset * 2, c.height - inset * 2, r)
  }
  shape(6, 90)
  g.fillStyle = 'rgba(190, 214, 222, 0.10)'
  g.fill()
  g.save()
  g.clip()
  // Spiegelungen: schräge weiche Bahnen
  for (const [x, w, a] of [[90, 130, 0.13], [250, 40, 0.09], [700, 210, 0.1], [930, 30, 0.12]]) {
    const l = g.createLinearGradient(x, 0, x + w, w * 0.45)
    l.addColorStop(0, 'rgba(255,255,255,0)')
    l.addColorStop(0.5, `rgba(255,255,255,${a})`)
    l.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = l
    g.save()
    g.transform(1, 0, -0.42, 1, 160, 0)
    g.fillRect(x, 0, w, c.height)
    g.restore()
  }
  // Kratzer
  for (let i = 0; i < 90; i++) {
    const x = Math.random() * c.width
    const y = Math.random() * c.height
    const a = Math.random() * 0.9 - 0.2
    const l = 15 + Math.random() * 90
    g.strokeStyle = `rgba(255,255,255,${0.04 + Math.random() * 0.12})`
    g.lineWidth = 0.6 + Math.random()
    g.beginPath()
    g.moveTo(x, y)
    g.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + spread(6), y + Math.sin(a) * l * 0.5, x + Math.cos(a) * l, y + Math.sin(a) * l)
    g.stroke()
  }
  g.restore()
  // Heller Schliff innen, Gummi außen
  shape(30, 72)
  g.strokeStyle = 'rgba(225, 240, 245, 0.34)'
  g.lineWidth = 5
  g.stroke()
  shape(16, 84)
  g.strokeStyle = 'rgba(17, 18, 19, 0.96)'
  g.lineWidth = 21
  g.stroke()
  shape(10, 88)
  g.strokeStyle = 'rgba(120, 124, 126, 0.35)'
  g.lineWidth = 2
  g.stroke()
  // Nieten
  for (const x of [90, 300, 512, 724, 934]) {
    for (const y of [17, c.height - 17]) {
      const m = g.createRadialGradient(x - 2, y - 2, 0, x, y, 8)
      m.addColorStop(0, '#c9cccd')
      m.addColorStop(1, '#4a4d4f')
      g.fillStyle = m
      g.beginPath()
      g.arc(x, y, 7, 0, 7)
      g.fill()
    }
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

/** Einschlag in der Scheibe: weißer Kern, Sprünge nach außen */
function crackTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = c.getContext('2d')!
  g.translate(128, 128)
  const m = g.createRadialGradient(0, 0, 2, 0, 0, 40)
  m.addColorStop(0, 'rgba(255,255,255,0.95)')
  m.addColorStop(0.3, 'rgba(235,242,245,0.55)')
  m.addColorStop(1, 'rgba(235,242,245,0)')
  g.fillStyle = m
  g.fillRect(-128, -128, 256, 256)
  const ends: [number, number][] = []
  for (let i = 0; i < 13; i++) {
    let a = (i / 13) * 6.283 + spread(0.2)
    const len = 50 + Math.random() * 72
    let x = 0
    let y = 0
    g.beginPath()
    g.moveTo(0, 0)
    for (let d = 0; d < len; d += 11) {
      a += spread(0.22)
      x += Math.cos(a) * 11
      y += Math.sin(a) * 11
      g.lineTo(x, y)
      if (d > 25 && d < 37) ends.push([x, y])
    }
    g.strokeStyle = `rgba(245,250,252,${0.45 + Math.random() * 0.4})`
    g.lineWidth = 0.8 + Math.random() * 1.2
    g.stroke()
  }
  g.beginPath()
  ends.forEach(([x, y], i) => (i % 4 ? g.lineTo(x, y) : g.moveTo(x, y)))
  g.strokeStyle = 'rgba(245,250,252,0.5)'
  g.lineWidth = 0.9
  g.stroke()
  return new THREE.CanvasTexture(c)
}

export const PANE_DEPTH = 1.3
const PANE_W = 1.24
const PANE_H = 0.9

/** Eigener Schild vor der Waffe und Schilde vor anderen Personen */
export class Shields {
  readonly group = new THREE.Group()
  private own = new THREE.Group()
  private pane: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>
  private cracks: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = []
  private others: { mesh: THREE.Mesh; level: number; goal: number }[] = []
  private up = 0
  private knock = 0
  private next = 0

  constructor() {
    const map = paneTexture()
    // Leicht gewölbt, die Ränder biegen sich zu einem hin
    const geo = new THREE.PlaneGeometry(PANE_W, PANE_H, 20, 1)
    const p = geo.attributes.position
    for (let i = 0; i < p.count; i++) p.setZ(i, p.getX(i) ** 2 * 0.42)
    this.pane = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false }))
    this.pane.renderOrder = 3
    this.own.add(this.pane)
    const crack = crackTexture()
    for (let i = 0; i < 7; i++) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.26), new THREE.MeshBasicMaterial({ map: crack, transparent: true, depthWrite: false, toneMapped: false }))
      m.renderOrder = 4
      m.visible = false
      this.cracks.push(m)
      this.own.add(m)
    }
    for (let i = 0; i < 3; i++) {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false }))
      mesh.renderOrder = 7
      mesh.visible = false
      this.others.push({ mesh, level: 0, goal: 0 })
      this.group.add(mesh)
    }
    this.own.visible = false
    this.group.add(this.own)
  }

  showAll(on: boolean): void {
    this.own.visible = on
    for (const m of [...this.cracks, ...this.others.map((o) => o.mesh)]) m.visible = on
  }

  /** Neuer Schild ohne Sprünge */
  fresh(): void {
    for (const c of this.cracks) c.visible = false
  }

  /** Treffer auf dem eigenen Schild */
  hit(): void {
    const c = this.cracks[this.next++ % this.cracks.length]
    const x = spread(PANE_W * 0.36)
    c.position.set(x, spread(PANE_H * 0.32), x * x * 0.42 + 0.004)
    c.rotation.z = Math.random() * 6.28
    c.scale.setScalar(0.7 + Math.random() * 0.7)
    c.visible = true
    this.knock = 1
  }

  /** Vor einer Person, jedes Bild aufrufen. at = Mitte */
  before(i: number, at: THREE.Vector3, w: number, h: number): void {
    const o = this.others[i]
    if (!o) return
    o.goal = 1
    o.mesh.position.copy(at)
    o.mesh.scale.set(w, h, 1)
  }

  /** level: Rest des eigenen Schilds, 0 = weg */
  update(dt: number, level: number, light: number): void {
    this.up += ((level > 0 ? 1 : 0) - this.up) * Math.min(1, dt * (level > 0 ? 13 : 9))
    this.knock *= Math.exp(-dt * 13)
    this.own.visible = this.up > 0.02
    if (this.own.visible) {
      const down = 1 - this.up
      this.own.position.set(-0.05, 0.0 - down * 1.1, -PANE_DEPTH + this.knock * 0.07)
      this.own.rotation.set(-down * 0.7 + this.knock * 0.05, 0.06, spread(this.knock * 0.012) + 0.012)
      const v = Math.min(1, 0.45 + light * 0.6)
      this.pane.material.color.setScalar(v)
      // Kurz vor Schluss flackert er, damit man es merkt
      this.pane.material.opacity = level > 0 && level < 0.25 ? 0.65 + Math.sin(performance.now() / 70) * 0.25 : 1
    }
    for (const o of this.others) {
      o.level += (o.goal - o.level) * Math.min(1, dt * 12)
      o.goal = 0
      o.mesh.visible = o.level > 0.03
      ;(o.mesh.material as THREE.MeshBasicMaterial).opacity = o.level
    }
  }
}
