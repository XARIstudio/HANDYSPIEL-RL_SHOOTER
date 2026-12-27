import * as THREE from 'three'

/** Alle Oberflächen werden beim Start berechnet, es gibt keine Bilddateien. */

function canvas(size: number, h = size): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = size
  c.height = h
  return [c, c.getContext('2d')!]
}

function texture(c: HTMLCanvasElement, repeat: number, srgb = false): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.repeat.set(repeat, repeat)
  t.anisotropy = 4
  if (srgb) t.colorSpace = THREE.SRGBColorSpace
  return t
}

let seed = 42
function rnd(): number {
  seed = (seed * 16807) % 2147483647
  return seed / 2147483647
}

/** Gebürstetes Metall mit feinen Kratzern und Wischspuren (Rauheit) */
function metalRoughness(): THREE.CanvasTexture {
  const [c, g] = canvas(512)
  g.fillStyle = '#a0a0a0'
  g.fillRect(0, 0, 512, 512)
  for (let i = 0; i < 90; i++) {
    const x = rnd() * 512
    const y = rnd() * 512
    const r = 20 + rnd() * 80
    const v = rnd() > 0.5 ? 255 : 0
    const grad = g.createRadialGradient(x, y, 0, x, y, r)
    grad.addColorStop(0, `rgba(${v},${v},${v},0.10)`)
    grad.addColorStop(1, `rgba(${v},${v},${v},0)`)
    g.fillStyle = grad
    g.fillRect(x - r, y - r, r * 2, r * 2)
  }
  for (let i = 0; i < 2600; i++) {
    const v = Math.floor(90 + rnd() * 140)
    g.strokeStyle = `rgba(${v},${v},${v},0.16)`
    g.lineWidth = 0.6
    const x = rnd() * 512
    const y = rnd() * 512
    const l = 8 + rnd() * 50
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(x + l, y + (rnd() - 0.5) * 2)
    g.stroke()
  }
  for (let i = 0; i < 60; i++) {
    g.strokeStyle = `rgba(60,60,60,${0.2 + rnd() * 0.4})`
    g.lineWidth = 0.7
    const x = rnd() * 512
    const y = rnd() * 512
    const a = rnd() * Math.PI
    const l = 6 + rnd() * 26
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l)
    g.stroke()
  }
  return texture(c, 9)
}

/** Feine Körnung für Kunststoff */
function grain(): THREE.CanvasTexture {
  const [c, g] = canvas(256)
  const img = g.createImageData(256, 256)
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 110 + rnd() * 90
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v
    img.data[i + 3] = 255
  }
  g.putImageData(img, 0, 0)
  return texture(c, 22)
}

/** Raue Griffstruktur (kleine Noppen) */
function stipple(): THREE.CanvasTexture {
  const [c, g] = canvas(256)
  g.fillStyle = '#444'
  g.fillRect(0, 0, 256, 256)
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const px = x * 16 + (y % 2) * 8 + 4
      const py = y * 16 + 8
      const grad = g.createRadialGradient(px, py, 0, px, py, 7)
      grad.addColorStop(0, '#fff')
      grad.addColorStop(1, 'rgba(68,68,68,0)')
      g.fillStyle = grad
      g.fillRect(px - 8, py - 8, 16, 16)
    }
  }
  return texture(c, 34)
}

function wood(): THREE.CanvasTexture {
  const [c, g] = canvas(1024, 512)
  g.fillStyle = '#6b3f21'
  g.fillRect(0, 0, 1024, 512)
  for (let i = 0; i < 420; i++) {
    const y0 = rnd() * 512
    const dark = rnd() > 0.35
    g.strokeStyle = dark ? `rgba(38,18,8,${0.08 + rnd() * 0.3})` : `rgba(170,106,58,${0.05 + rnd() * 0.16})`
    g.lineWidth = 0.5 + rnd() * 2.6
    const f = 0.002 + rnd() * 0.004
    const a = 6 + rnd() * 16
    const ph = y0 * 0.02
    g.beginPath()
    for (let x = 0; x <= 1024; x += 16) g.lineTo(x, y0 + Math.sin(x * f + ph) * a + Math.sin(x * 0.013 + ph) * 2)
    g.stroke()
  }
  return texture(c, 4.5, true)
}

export interface Materials {
  black: THREE.Material
  gunmetal: THREE.Material
  steel: THREE.Material
  polymer: THREE.Material
  grip: THREE.Material
  olive: THREE.Material
  tan: THREE.Material
  wood: THREE.Material
  brass: THREE.Material
  red: THREE.Material
  hole: THREE.Material
  glass: THREE.Material
  dot: THREE.Material
  sight: THREE.Material
}

export type MatName = keyof Materials

export function createMaterials(): Materials {
  const rough = metalRoughness()
  const fine = grain()
  const nubs = stipple()
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p)
  return {
    black: std({ color: 0x3a3d42, metalness: 0.9, roughness: 0.56, roughnessMap: rough, bumpMap: fine, bumpScale: 0.12 }),
    gunmetal: std({ color: 0x4a4e54, metalness: 1, roughness: 0.58, roughnessMap: rough }),
    steel: std({ color: 0xb9bdc2, metalness: 1, roughness: 0.42, roughnessMap: rough }),
    polymer: std({ color: 0x1b1c1e, metalness: 0, roughness: 0.62, bumpMap: fine, bumpScale: 0.5 }),
    grip: std({ color: 0x161719, metalness: 0, roughness: 0.8, bumpMap: nubs, bumpScale: 1.6 }),
    olive: std({ color: 0x4b4e38, metalness: 0, roughness: 0.68, bumpMap: fine, bumpScale: 0.5 }),
    tan: std({ color: 0x847152, metalness: 0, roughness: 0.68, bumpMap: fine, bumpScale: 0.5 }),
    wood: std({ map: wood(), color: 0xffffff, metalness: 0, roughness: 0.42 }),
    brass: std({ color: 0xc99a4b, metalness: 1, roughness: 0.3 }),
    red: std({ color: 0x8f1a14, metalness: 0, roughness: 0.45 }),
    hole: new THREE.MeshBasicMaterial({ color: 0x040405 }),
    glass: std({ color: 0x223a55, metalness: 0.9, roughness: 0.06, transparent: true, opacity: 0.38 }),
    dot: new THREE.MeshBasicMaterial({ color: 0xff2a1c, toneMapped: false }),
    sight: std({ color: 0xe8efe2, emissive: 0x9fd48a, emissiveIntensity: 0.35, roughness: 0.5 }),
  }
}
