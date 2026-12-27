import * as THREE from 'three'

const W = 32
const H = 18
/** Kantenlänge des Spiegelbilds. three.js nimmt sonst mindestens 256, das ruckelt am Handy und bringt hier nichts. */
const CUBE = 64
/** So stark muss sich das Bild ändern (0..255), damit neu gerechnet wird */
const CHANGE = 5

/**
 * Die Waffe spiegelt die echte Umgebung: Aus dem Kamerabild wird eine grobe
 * Rundumsicht gebaut (hinten gespiegelt), dazu etwas Licht von oben.
 */
export class Surround {
  /** Helligkeit des Kamerabilds, 0..1 */
  luma = 0.45
  private canvas = document.createElement('canvas')
  private g: CanvasRenderingContext2D
  private map: THREE.CanvasTexture
  private pano = new THREE.WebGLRenderTarget(256, 128, { type: THREE.HalfFloatType, depthBuffer: false })
  private quad: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private scene = new THREE.Scene()
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private pmrem: THREE.PMREMGenerator
  private target: THREE.WebGLRenderTarget | null = null
  private shown = new Uint8ClampedArray(W * H * 4)

  constructor(private renderer: THREE.WebGLRenderer) {
    this.canvas.width = W
    this.canvas.height = H
    this.g = this.canvas.getContext('2d', { willReadFrequently: true })!
    // Bis die Kamera läuft: neutraler Raum, oben hell
    const sky = this.g.createLinearGradient(0, 0, 0, H)
    sky.addColorStop(0, '#b9bcc0')
    sky.addColorStop(0.55, '#7d7c79')
    sky.addColorStop(1, '#45413c')
    this.g.fillStyle = sky
    this.g.fillRect(0, 0, W, H)
    this.map = new THREE.CanvasTexture(this.canvas)
    this.map.colorSpace = THREE.NoColorSpace
    this.map.generateMipmaps = false
    this.map.minFilter = THREE.LinearFilter
    this.pano.texture.mapping = THREE.EquirectangularReflectionMapping
    this.pmrem = new THREE.PMREMGenerator(renderer)
    const inside = this.pmrem as unknown as { _cubeSize: number; _setSize?: () => void }
    if (inside._setSize) inside._setSize = () => (inside._cubeSize = CUBE)
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: this.map } },
      depthTest: false,
      depthWrite: false,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform sampler2D map; varying vec2 vUv;
        const float PI = 3.14159265;
        float box(vec3 d, vec3 at, float from, float to) { return smoothstep(from, to, dot(d, normalize(at))); }
        void main() {
          float phi = (vUv.x - 0.5) * 2.0 * PI, lat = (vUv.y - 0.5) * PI;
          vec3 d = vec3(cos(lat) * cos(phi), sin(lat), cos(lat) * sin(phi));
          float side = asin(clamp(sin(atan(d.x, -d.z)), -1.0, 1.0));
          vec3 c = pow(texture2D(map, vec2(0.5 + side / PI, 0.5 + lat / PI * 0.94)).rgb, vec3(2.2));
          vec3 mean = pow(texture2D(map, vec2(0.5)).rgb * 0.4 + texture2D(map, vec2(0.2, 0.7)).rgb * 0.3 + texture2D(map, vec2(0.8, 0.7)).rgb * 0.3, vec3(2.2));
          // Lampen und Himmel sind in echt viel heller, als ein Bild es zeigen kann
          c *= 1.0 + 5.0 * smoothstep(0.55, 1.0, max(c.r, max(c.g, c.b)));
          c *= mix(0.5, 1.7, smoothstep(-0.7, 0.8, d.y));
          vec3 lamp = mix(vec3(dot(mean, vec3(0.33))), mean, 0.6) + 0.1;
          c += lamp * (box(d, vec3(-0.55, 0.8, 0.5), 0.86, 0.97) * 9.0 + box(d, vec3(0.9, 0.35, 0.25), 0.93, 0.985) * 5.0 + box(d, vec3(0.1, 1.0, -0.4), 0.80, 0.98) * 3.0);
          gl_FragColor = vec4(c, 1.0);
        }`,
    })
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat)
    this.quad.frustumCulled = false
    this.scene.add(this.quad)
    this.render()
  }

  get texture(): THREE.Texture {
    return this.target!.texture
  }

  /** Kamerabild aufnehmen, weich überblendet, damit nichts springt */
  update(video: HTMLVideoElement): void {
    let change = 0
    try {
      this.g.globalAlpha = 0.4
      this.g.drawImage(video, 0, 0, W, H)
      const d = this.g.getImageData(0, 0, W, H).data
      let sum = 0
      for (let i = 0; i < d.length; i += 4) {
        sum += d[i] * 0.3 + d[i + 1] * 0.6 + d[i + 2] * 0.1
        change += Math.abs(d[i] - this.shown[i]) + Math.abs(d[i + 1] - this.shown[i + 1]) + Math.abs(d[i + 2] - this.shown[i + 2])
      }
      this.luma = sum / (W * H) / 255
      if (change / (W * H * 3) < CHANGE) return
      this.shown.set(d)
    } catch {
      return // nur Optik
    }
    this.map.needsUpdate = true
    this.render()
  }

  private render(): void {
    this.renderer.setRenderTarget(this.pano)
    this.renderer.render(this.scene, this.camera)
    this.renderer.setRenderTarget(null)
    this.target = this.pmrem.fromEquirectangular(this.pano.texture, this.target as THREE.WebGLCubeRenderTarget | null)
  }
}
