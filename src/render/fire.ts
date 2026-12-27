import * as THREE from 'three'

const NOISE = /* glsl */ `
  float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float noise(vec3 x) {
    vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.07 + 3.1; a *= 0.5; } return s; }`

/** Glühender Feuerball: Kugel mit wandernder Lava-Oberfläche und Flammenrand */
export class FireOrb {
  readonly group = new THREE.Group()
  private core: THREE.ShaderMaterial

  constructor() {
    this.core = new THREE.ShaderMaterial({
      uniforms: { t: { value: 0 }, heat: { value: 1 } },
      transparent: true,
      vertexShader: /* glsl */ `
        uniform float t; varying vec3 vP; varying float vRim;
        ${NOISE}
        void main() {
          vP = position;
          float d = fbm(position * 2.6 + vec3(0.0, -t * 1.6, t * 0.4));
          vec3 p = position * (0.86 + d * 0.42);
          p.y += max(0.0, position.y) * d * 0.5;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vRim = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz)));
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float t; uniform float heat; varying vec3 vP; varying float vRim;
        ${NOISE}
        void main() {
          float n = fbm(vP * 3.4 + vec3(0.0, -t * 2.2, 0.0));
          float k = smoothstep(0.22, 0.78, n * 0.75 + vRim * 0.42) * heat;
          vec3 c = mix(vec3(0.32, 0.03, 0.0), vec3(1.0, 0.28, 0.02), smoothstep(0.0, 0.42, k));
          c = mix(c, vec3(1.0, 0.68, 0.2), smoothstep(0.38, 0.75, k));
          c = mix(c, vec3(1.0, 0.96, 0.8), smoothstep(0.74, 1.0, k));
          gl_FragColor = vec4(c, smoothstep(0.02, 0.5, vRim + n * 0.35 - 0.12));
        }`,
    })
    const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 20), this.core)
    ball.renderOrder = 5
    this.group.add(ball)
    this.group.visible = false
  }

  update(dt: number, heat: number): void {
    this.core.uniforms.t.value += dt
    this.core.uniforms.heat.value = heat
    this.group.rotation.y += dt * 0.8
  }
}
