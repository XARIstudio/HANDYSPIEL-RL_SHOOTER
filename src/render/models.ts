import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { GunId } from '../combat/weapons'
import grenadeUrl from '../assets/models/grenade.glb?url'
import pistolUrl from '../assets/models/pistol.glb?url'
import rifleUrl from '../assets/models/rifle.glb?url'
import shotgunUrl from '../assets/models/shotgun.glb?url'
import sniperUrl from '../assets/models/sniper.glb?url'

/** Die Modelle baut blender/build.py. Dort stehen auch die Maße, die hier wieder auftauchen. */

export interface WeaponModel {
  root: THREE.Group
  /** Mündung in Modellkoordinaten */
  muzzle: THREE.Vector3
  /** Hülsenauswurf */
  eject: THREE.Vector3
  /** Schlitten oder Verschluss und sein Weg nach hinten */
  action: THREE.Object3D | null
  actionTravel: number
  magazine: THREE.Object3D | null
  /** Vorderschaft der Schrotflinte */
  pump: THREE.Object3D | null
  /** Kammergriff des Scharfschützengewehrs, dreht um die Achse des Verschlusses */
  bolt: THREE.Object3D | null
}

/** Punkte im Modell: vorne, oben, rechts (Meter) */
const SPEC: Record<GunId, { url: string; muzzle: [number, number]; eject: [number, number, number]; travel: number; boltY?: number }> = {
  pistol: { url: pistolUrl, muzzle: [0.123, 0.0205], eject: [0.02, 0.034, 0.012], travel: 0.034 },
  rifle: { url: rifleUrl, muzzle: [0.52, 0.0235], eject: [0.06, 0.024, 0.02], travel: 0.04 },
  shotgun: { url: shotgunUrl, muzzle: [0.552, 0.026], eject: [0.046, 0.024, 0.024], travel: 0.06 },
  sniper: { url: sniperUrl, muzzle: [0.727, 0.018], eject: [0.05, 0.03, 0.02], travel: 0, boltY: 0.02 },
}

export async function loadModels(progress: (f: number) => void): Promise<Record<GunId, WeaponModel>> {
  const loader = new GLTFLoader()
  const ids = Object.keys(SPEC) as GunId[]
  let done = 0
  const list = await Promise.all(
    ids.map(async (id) => {
      const s = SPEC[id]
      const { scene } = await loader.loadAsync(s.url)
      progress(++done / ids.length)
      scene.traverse((o) => o instanceof THREE.Mesh && (o.material = finish(o.material)))
      // Modelle sind entlang +x gebaut, die Kamera schaut nach -z
      const inner = new THREE.Group()
      inner.rotation.y = Math.PI / 2
      inner.add(scene)
      const root = new THREE.Group()
      root.add(inner)
      const part = (name: string) => scene.getObjectByName(name) ?? null
      let bolt = part('bolt')
      if (bolt && s.boltY) {
        const hinge = new THREE.Group()
        hinge.position.y = s.boltY
        bolt.parent!.add(hinge)
        bolt.position.y -= s.boltY
        hinge.add(bolt)
        bolt = hinge
      }
      const model: WeaponModel = {
        root,
        muzzle: new THREE.Vector3(0, s.muzzle[1], -s.muzzle[0]),
        eject: new THREE.Vector3(s.eject[2], s.eject[1], -s.eject[0]),
        action: part('action'),
        actionTravel: s.travel,
        magazine: part('magazine'),
        pump: part('pump'),
        bolt,
      }
      return [id, model] as const
    }),
  )
  return Object.fromEntries(list) as Record<GunId, WeaponModel>
}

/** Handgranate: Bügel und Splint sind eigene Teile */
export async function loadGrenade(): Promise<{ root: THREE.Group; lever: THREE.Object3D | null; pin: THREE.Object3D | null }> {
  const { scene } = await new GLTFLoader().loadAsync(grenadeUrl)
  scene.traverse((o) => o instanceof THREE.Mesh && (o.material = finish(o.material)))
  const root = new THREE.Group()
  root.add(scene)
  return { root, lever: scene.getObjectByName('lever') ?? null, pin: scene.getObjectByName('pin') ?? null }
}

const glass = new THREE.MeshStandardMaterial({ color: 0x223a55, metalness: 0.9, roughness: 0.06, transparent: true, opacity: 0.32 })
const dot = new THREE.MeshBasicMaterial({ color: 0xff2a1c, toneMapped: false })

function finish(m: THREE.MeshStandardMaterial): THREE.Material {
  if (m.name.startsWith('glass')) return glass
  if (m.name.startsWith('dot')) return dot
  if (m.name.startsWith('tritium')) m.emissive.set(0x6a9a58)
  // Die Schatten in den Ecken stecken im Rotkanal desselben Bildes
  if (m.roughnessMap) m.aoMap = m.roughnessMap
  for (const t of [m.map, m.roughnessMap, m.normalMap]) if (t) t.anisotropy = 8
  return m
}
