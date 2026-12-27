import * as THREE from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Motion } from '../src/motion'

const rad = Math.PI / 180
let send: (e: unknown) => void

/** Was der Sensor meldet, wenn die Rückkamera so schaut (hoch, links, gerollt in Grad) und das Handy quer liegt */
function look(up: number, left: number, roll: number): void {
  const camera = new THREE.Quaternion().setFromEuler(new THREE.Euler(up * rad, left * rad, roll * rad, 'YXZ'))
  const mount = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -90 * rad))
  const e = new THREE.Euler().setFromQuaternion(camera.multiply(mount.invert()), 'YXZ')
  send({ alpha: e.y / rad, beta: e.x / rad, gamma: -e.z / rad })
}

describe('Bewegungssensor', () => {
  let m: Motion
  beforeEach(async () => {
    vi.stubGlobal('screen', { orientation: { angle: 90 } })
    vi.stubGlobal('DeviceOrientationEvent', class {})
    vi.stubGlobal('window', { addEventListener: (_: string, f: typeof send) => (send = f) })
    m = new Motion()
    await m.start()
    look(3, 40, 0)
    m.step()
  })

  it('erkennt Drehen nach links, oben und Kippen', () => {
    look(3, 42, 0)
    expect(m.step().y / rad).toBeCloseTo(2, 1)
    look(5, 42, 0)
    expect(m.step().x / rad).toBeCloseTo(2, 3)
    look(5, 42, 4)
    expect(m.step().z / rad).toBeCloseTo(4, 2)
  })

  it('meldet ohne neue Werte nichts und ignoriert Sprünge', () => {
    expect(m.step().length()).toBe(0)
    look(3, 140, 0)
    expect(m.step().length()).toBe(0)
    look(3, 141, 0)
    expect(m.step().y / rad).toBeCloseTo(1, 1)
  })
})
