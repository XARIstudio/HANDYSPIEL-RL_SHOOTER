import * as THREE from 'three'
import blitzUrl from '../assets/fx/blitz.webp?url'
import explosionUrl from '../assets/fx/explosion.webp?url'
import flammeUrl from '../assets/fx/flamme.webp?url'
import rauchUrl from '../assets/fx/rauch.webp?url'

/** Kurze Filme aus der Strömungssimulation (blender/feuer.py): links Farbe, rechts Deckkraft. */
const SHEETS = {
  explosion: { url: explosionUrl, cols: 8, rows: 8, glow: 0.1, tint: [1, 0.86, 0.68] },
  flamme: { url: flammeUrl, cols: 8, rows: 4, glow: 0.8, tint: [1, 0.8, 0.52] },
  rauch: { url: rauchUrl, cols: 8, rows: 4, glow: 0, tint: [1, 1, 1] },
  blitz: { url: blitzUrl, cols: 4, rows: 2, glow: 1, tint: [1, 0.95, 0.85] },
} as const

export type SheetName = keyof typeof SHEETS

export interface Clip {
  sheet: SheetName
  at: THREE.Vector3
  size: number
  /** Sekunden für einen Durchlauf */
  life: number
  alpha?: number
  rot?: number
  tint?: [number, number, number]
  /** Wie viel größer am Ende (0.5 = um die Hälfte) */
  grow?: number
  v?: THREE.Vector3
  /** Festes Bild statt Film */
  still?: number
  /** Endlos, bis stop() */
  loop?: boolean
  /** Bleibt in der Welt stehen, wenn sich das Handy dreht */
  world?: boolean
  stretch?: number
}

export class Sprite {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  clip: Clip | null = null
  age = 0
  flip = 1
  constructor(geo: THREE.PlaneGeometry, mat: THREE.ShaderMaterial) {
    this.mesh = new THREE.Mesh(geo, mat)
    this.mesh.frustumCulled = false
    this.mesh.visible = false
  }
}

export class Flipbooks {
  readonly group = new THREE.Group()
  private pool: Sprite[] = []
  private textures = {} as Record<SheetName, THREE.Texture>

  async load(): Promise<void> {
    const loader = new THREE.TextureLoader()
    await Promise.all(
      (Object.keys(SHEETS) as SheetName[]).map(async (name) => {
        const t = await loader.loadAsync(SHEETS[name].url)
        t.colorSpace = THREE.NoColorSpace
        t.generateMipmaps = false
        t.minFilter = THREE.LinearFilter
        this.textures[name] = t
      }),
    )
    const geo = new THREE.PlaneGeometry(1, 1)
    for (let i = 0; i < 26; i++) {
      const s = new Sprite(geo, material(this.textures.rauch))
      this.pool.push(s)
      this.group.add(s.mesh)
    }
  }

  /** Alle Bilder schon auf den Grafikchip laden, sonst ruckelt die erste Explosion */
  warmUp(renderer: THREE.WebGLRenderer): void {
    for (const t of Object.values(this.textures)) renderer.initTexture(t)
  }

  play(clip: Clip): Sprite {
    const s = this.pool.find((p) => !p.clip) ?? this.oldest()
    const sheet = SHEETS[clip.sheet]
    s.clip = clip
    s.age = 0
    s.flip = Math.random() < 0.5 && !clip.loop ? -1 : 1
    const u = s.mesh.material.uniforms
    u.map.value = this.textures[clip.sheet]
    u.grid.value.set(sheet.cols, sheet.rows)
    u.glow.value = sheet.glow
    u.tint.value.setRGB(...(clip.tint ?? sheet.tint))
    s.mesh.renderOrder = clip.sheet === 'rauch' ? 9 : 12
    s.mesh.rotation.z = clip.rot ?? 0
    s.mesh.visible = true
    this.place(s, 0)
    return s
  }

  stop(s: Sprite): void {
    s.clip = null
    s.mesh.visible = false
  }

  clear(): void {
    for (const s of this.pool) this.stop(s)
  }

  update(dt: number, turn: THREE.Matrix4 | null): void {
    for (const s of this.pool) {
      if (!s.clip) continue
      s.age += dt
      if (!s.clip.loop && s.age >= s.clip.life) {
        this.stop(s)
        continue
      }
      if (s.clip.v) s.clip.at.addScaledVector(s.clip.v, dt)
      if (turn && s.clip.world) s.clip.at.applyMatrix4(turn)
      this.place(s, dt)
    }
  }

  private place(s: Sprite, _dt: number): void {
    const c = s.clip!
    const sheet = SHEETS[c.sheet]
    const n = sheet.cols * sheet.rows
    const t = s.age / c.life
    const u = s.mesh.material.uniforms
    const f = c.still ?? (c.loop ? (t * n) % n : Math.min(n - 1, t * n))
    u.frame.value = Math.floor(f)
    u.next.value = c.loop ? (Math.floor(f) + 1) % n : Math.min(n - 1, Math.floor(f) + 1)
    u.mixing.value = c.still === undefined ? f % 1 : 0
    u.alpha.value = (c.alpha ?? 1) * (c.still === undefined || c.loop ? 1 : 1 - t * t)
    const size = c.size * (1 + (c.grow ?? 0) * Math.sqrt(Math.min(1, t)))
    s.mesh.position.copy(c.at)
    s.mesh.scale.set(size * s.flip, size * (c.stretch ?? 1), 1)
  }

  private oldest(): Sprite {
    return this.pool.filter((p) => !p.clip?.loop).reduce((a, b) => (b.age > a.age ? b : a))
  }
}

function material(map: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { map: { value: map }, grid: { value: new THREE.Vector2(8, 4) }, frame: { value: 0 }, next: { value: 0 }, mixing: { value: 0 }, alpha: { value: 1 }, glow: { value: 0 }, tint: { value: new THREE.Color(1, 1, 1) } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    // Farbe ist schon mit der Deckkraft verrechnet, Feuer darf zusätzlich leuchten
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D map; uniform vec2 grid; uniform float frame, next, mixing, alpha, glow; uniform vec3 tint;
      varying vec2 vUv;
      vec2 cell(float f) { return vec2((mod(f, grid.x) + vUv.x) / grid.x * 0.5, 1.0 - (floor(f / grid.x) + 1.0 - vUv.y) / grid.y); }
      void main() {
        vec2 a = cell(frame), b = cell(next), side = vec2(0.5, 0.0);
        vec3 c = mix(texture2D(map, a).rgb, texture2D(map, b).rgb, mixing);
        float o = pow(mix(texture2D(map, a + side).r, texture2D(map, b + side).r, mixing), 2.2);
        gl_FragColor = vec4(c * tint * alpha * mix(pow(max(o, 1e-4), 0.545), 1.0, glow), o * alpha * (1.0 - glow * 0.4));
      }`,
  })
}
