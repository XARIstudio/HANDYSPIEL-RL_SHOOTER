import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import type { MatName, Materials } from './materials'

/**
 * Baukasten für die Waffen. Maße in Metern: x = vorne (Mündung), y = oben,
 * z = rechts. Alles mit demselben Material wird zu einem Netz verschmolzen,
 * damit das Handy wenig zu zeichnen hat.
 */
export class Part {
  private geos = new Map<MatName, THREE.BufferGeometry[]>()

  private push(mat: MatName, g: THREE.BufferGeometry): this {
    const flat = g.index ? g.toNonIndexed() : g
    for (const name of Object.keys(flat.attributes)) if (!['position', 'normal', 'uv'].includes(name)) flat.deleteAttribute(name)
    if (!this.geos.has(mat)) this.geos.set(mat, [])
    this.geos.get(mat)!.push(flat)
    return this
  }

  /** Quader mit gerundeten Kanten, Mittelpunkt bei x/y/z */
  box(mat: MatName, x: number, y: number, z: number, lx: number, ly: number, lz: number, r = 0.0012, rotZ = 0): this {
    const rad = Math.min(r, lx / 2.01, ly / 2.01, lz / 2.01)
    const g = new RoundedBoxGeometry(lx, ly, lz, 2, rad)
    scaleUv(g, Math.max(lx, ly))
    g.rotateZ(rotZ)
    return this.push(mat, g.translate(x, y, z))
  }

  /** Seitenprofil (x/y-Punkte), in der Breite ausgezogen, mit Fase */
  profile(mat: MatName, points: [number, number][], width: number, bevel = 0.0018, z = 0, holes: [number, number][][] = [], smooth = false): this {
    const shape = toShape(points, smooth)
    for (const h of holes) shape.holes.push(toShape(h, true))
    const depth = Math.max(0.0005, width - bevel * 2)
    const g = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: bevel > 0,
      bevelSize: bevel,
      bevelThickness: bevel,
      bevelOffset: -bevel,
      bevelSegments: 3,
      curveSegments: 10,
    })
    return this.push(mat, g.translate(0, 0, z - depth / 2))
  }

  /** Zylinder entlang der Laufachse, r2 = Radius vorne */
  tube(mat: MatName, x1: number, x2: number, y: number, r: number, r2 = r, z = 0, seg = 24): this {
    const g = new THREE.CylinderGeometry(r2, r, x2 - x1, seg)
    scaleUv(g, x2 - x1)
    g.rotateZ(-Math.PI / 2)
    return this.push(mat, g.translate((x1 + x2) / 2, y, z))
  }

  /** Drehkörper entlang der Laufachse: Punkte [x, Radius] */
  lathe(mat: MatName, pts: [number, number][], y: number, z = 0, seg = 28): this {
    const g = new THREE.LatheGeometry(pts.map(([x, r]) => new THREE.Vector2(r, x)), seg)
    scaleUv(g, 0.2)
    g.rotateZ(-Math.PI / 2)
    return this.push(mat, g.translate(0, y, z))
  }

  /** Zylinder quer zur Waffe (Bolzen, Schrauben, Knöpfe) */
  pin(mat: MatName, x: number, y: number, z1: number, z2: number, r: number, seg = 14): this {
    const g = new THREE.CylinderGeometry(r, r, z2 - z1, seg)
    scaleUv(g, 0.02)
    g.rotateX(Math.PI / 2)
    return this.push(mat, g.translate(x, y, (z1 + z2) / 2))
  }

  /** Senkrechter Zylinder */
  post(mat: MatName, x: number, y1: number, y2: number, z: number, r: number, r2 = r, seg = 16): this {
    const g = new THREE.CylinderGeometry(r2, r, y2 - y1, seg)
    scaleUv(g, 0.03)
    return this.push(mat, g.translate(x, (y1 + y2) / 2, z))
  }

  /** Rohr durch Raumpunkte */
  bent(mat: MatName, pts: [number, number, number][], r: number): this {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)))
    return this.push(mat, new THREE.TubeGeometry(curve, 16, r, 10))
  }

  /** Zahnschiene für Zieloptik */
  rail(mat: MatName, x1: number, x2: number, y: number, width = 0.021): this {
    this.box(mat, (x1 + x2) / 2, y + 0.0015, 0, x2 - x1, 0.003, width * 0.76, 0.0004)
    const step = 0.01
    for (let x = x1 + step / 2; x < x2; x += step) this.box(mat, x, y + 0.0048, 0, 0.0056, 0.0042, width, 0.0009)
    return this
  }

  geometry(mat: MatName, g: THREE.BufferGeometry): this {
    return this.push(mat, g)
  }

  build(mats: Materials): THREE.Group {
    const group = new THREE.Group()
    for (const [name, list] of this.geos) {
      const mesh = new THREE.Mesh(mergeGeometries(list), mats[name])
      mesh.renderOrder = name === 'glass' ? 2 : 0
      group.add(mesh)
      for (const g of list) g.dispose()
    }
    return group
  }
}

function toShape(points: [number, number][], smooth: boolean): THREE.Shape {
  const v = points.map(([x, y]) => new THREE.Vector2(x, y))
  if (!smooth) return new THREE.Shape(v)
  const s = new THREE.Shape()
  const n = v.length
  // Abgerundet: Kurven durch die Mittelpunkte der Kanten
  const mid = (i: number) => v[i % n].clone().add(v[(i + 1) % n]).multiplyScalar(0.5)
  const m0 = mid(0)
  s.moveTo(m0.x, m0.y)
  for (let i = 1; i <= n; i++) {
    const m = mid(i)
    s.quadraticCurveTo(v[i % n].x, v[i % n].y, m.x, m.y)
  }
  return s
}

function scaleUv(g: THREE.BufferGeometry, s: number): void {
  const uv = g.attributes.uv as THREE.BufferAttribute
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * s, uv.getY(i) * s)
}
