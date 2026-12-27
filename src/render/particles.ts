import * as THREE from 'three'

export const enum Tex {
  Glow = 0,
  Smoke = 1,
  Spark = 2,
  Flash = 3,
}

export interface Spawn {
  tex: Tex
  x: number
  y: number
  z: number
  vx?: number
  vy?: number
  vz?: number
  /** m/s², positiv = nach oben */
  lift?: number
  /** Abbremsen pro Sekunde */
  drag?: number
  life: number
  delay?: number
  size: number
  grow?: number
  rot?: number
  spin?: number
  color: [number, number, number]
  /** Farbe am Ende */
  colorEnd?: [number, number, number]
  alpha: number
}

interface P extends Required<Spawn> {
  age: number
}

/** Alle Funken, Flammen und Rauchwolken einer Mischart in einem Zeichenaufruf. */
export class Particles {
  readonly mesh: THREE.Mesh
  private list: P[] = []
  private geo = new THREE.InstancedBufferGeometry()
  private pos: Float32Array
  private shape: Float32Array
  private col: Float32Array

  constructor(private max: number, additive: boolean, atlas: THREE.Texture) {
    this.pos = new Float32Array(max * 3)
    this.shape = new Float32Array(max * 3)
    this.col = new Float32Array(max * 4)
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3))
    this.geo.setIndex([0, 1, 2, 0, 2, 3])
    const attr = (name: string, a: Float32Array, n: number) => {
      const b = new THREE.InstancedBufferAttribute(a, n)
      b.setUsage(THREE.DynamicDrawUsage)
      this.geo.setAttribute(name, b)
    }
    attr('iPos', this.pos, 3)
    attr('iShape', this.shape, 3)
    attr('iCol', this.col, 4)
    this.geo.instanceCount = 0
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: atlas } },
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: /* glsl */ `
        attribute vec3 iPos; attribute vec3 iShape; attribute vec4 iCol;
        varying vec2 vUv; varying vec4 vCol;
        void main() {
          float c = cos(iShape.y), s = sin(iShape.y);
          vec2 q = mat2(c, s, -s, c) * position.xy * iShape.x;
          vec4 mv = viewMatrix * vec4(iPos, 1.0);
          mv.xy += q;
          gl_Position = projectionMatrix * mv;
          vec2 cell = vec2(mod(iShape.z, 2.0), floor(iShape.z / 2.0));
          vUv = (position.xy + 0.5 + cell) * 0.5;
          vCol = iCol;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D map; varying vec2 vUv; varying vec4 vCol;
        void main() {
          vec4 t = texture2D(map, vUv);
          gl_FragColor = vec4(vCol.rgb * t.rgb, vCol.a * t.a);
          if (gl_FragColor.a < 0.004) discard;
        }`,
    })
    this.mesh = new THREE.Mesh(this.geo, mat)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = additive ? 11 : 10
  }

  add(s: Spawn): void {
    if (this.list.length >= this.max) this.list.shift()
    this.list.push({ vx: 0, vy: 0, vz: 0, lift: 0, drag: 0, delay: 0, grow: 0, rot: Math.random() * 6.28, spin: 0, ...s, colorEnd: s.colorEnd ?? s.color, age: -(s.delay ?? 0) })
  }

  update(dt: number): void {
    let n = 0
    for (const p of this.list) {
      p.age += dt
      if (p.age >= p.life) continue
      this.list[n++] = p
    }
    this.list.length = n
    let i = 0
    for (const p of this.list) {
      if (p.age < 0) continue
      const damp = Math.exp(-p.drag * dt)
      p.vx *= damp
      p.vy = p.vy * damp + p.lift * dt
      p.vz *= damp
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.z += p.vz * dt
      p.rot += p.spin * dt
      const t = p.age / p.life
      this.pos.set([p.x, p.y, p.z], i * 3)
      this.shape.set([p.size * (1 + p.grow * t), p.rot, p.tex], i * 3)
      const fade = p.tex === Tex.Smoke ? Math.min(1, t * 6) * (1 - t) : 1 - t * t
      this.col.set([mix(p.color[0], p.colorEnd[0], t), mix(p.color[1], p.colorEnd[1], t), mix(p.color[2], p.colorEnd[2], t), p.alpha * fade], i * 4)
      i++
    }
    this.geo.instanceCount = i
    for (const a of ['iPos', 'iShape', 'iCol']) this.geo.attributes[a].needsUpdate = true
  }
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

/** 2×2-Atlas: Glühen, Rauch, Funke, Mündungsfeuer */
export function createAtlas(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 512
  const g = c.getContext('2d')!
  // Zeile 0 im Shader = untere Hälfte im Bild
  const cell = (i: number) => [(i % 2) * 256 + 128, i < 2 ? 384 : 128] as const

  const radial = (x: number, y: number, r: number, stops: [number, number][], rgb = '255,255,255') => {
    const grad = g.createRadialGradient(x, y, 0, x, y, r)
    for (const [o, a] of stops) grad.addColorStop(o, `rgba(${rgb},${a})`)
    g.fillStyle = grad
    g.fillRect(x - r, y - r, r * 2, r * 2)
  }

  const [gx, gy] = cell(Tex.Glow)
  radial(gx, gy, 126, [[0, 1], [0.18, 0.72], [0.45, 0.22], [1, 0]])

  const [sx, sy] = cell(Tex.Smoke)
  for (let i = 0; i < 46; i++) {
    const a = Math.random() * 6.28
    const d = Math.sqrt(Math.random()) * 70
    const v = Math.floor(165 + Math.random() * 90)
    radial(sx + Math.cos(a) * d, sy + Math.sin(a) * d, 24 + Math.random() * 30, [[0, 0.24], [0.6, 0.09], [1, 0]], `${v},${v},${v}`)
  }

  const [kx, ky] = cell(Tex.Spark)
  g.save()
  g.translate(kx, ky)
  g.scale(1, 0.07)
  radial(0, 0, 122, [[0, 1], [0.3, 0.8], [1, 0]])
  g.restore()

  const [fx, fy] = cell(Tex.Flash)
  g.save()
  g.beginPath()
  g.rect(fx - 128, fy - 128, 256, 256)
  g.clip()
  g.globalCompositeOperation = 'lighter'
  for (let i = 0; i < 13; i++) {
    const a = (i / 13) * 6.28 + Math.random() * 0.35
    const l = 52 + Math.random() * 70
    const w = 0.1 + Math.random() * 0.15
    const grad = g.createRadialGradient(fx, fy, 0, fx, fy, l)
    grad.addColorStop(0, 'rgba(255,255,255,0.85)')
    grad.addColorStop(0.5, 'rgba(255,220,160,0.4)')
    grad.addColorStop(1, 'rgba(255,150,60,0)')
    g.fillStyle = grad
    g.beginPath()
    g.moveTo(fx, fy)
    g.quadraticCurveTo(fx + Math.cos(a - w) * l * 0.6, fy + Math.sin(a - w) * l * 0.6, fx + Math.cos(a) * l, fy + Math.sin(a) * l)
    g.quadraticCurveTo(fx + Math.cos(a + w) * l * 0.6, fy + Math.sin(a + w) * l * 0.6, fx, fy)
    g.fill()
  }
  radial(fx, fy, 60, [[0, 1], [0.35, 0.75], [1, 0]])
  g.restore()

  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.NoColorSpace
  return t
}
