import { describe, expect, it } from 'vitest'
import { CropPlanner } from '../src/detect/crop'
import { toCrop, type MockPerson } from '../src/detect/mock'
import { Tracker } from '../src/detect/tracker'
import { personAtDistance } from './helpers'

const H = 9 / 16
const see = (t: Tracker, p: MockPerson[], time: number, size = 1) => t.update({ time, crop: { size }, boxes: toCrop(p, { size }) }, 1, H)

describe('Tracker', () => {
  it('rechnet Boxen aus jedem Ausschnitt ins gleiche Koordinatensystem', () => {
    for (const size of [1, 0.5, 0.3]) {
      const t = new Tracker()
      see(t, [personAtDistance(10, 0.02)], 0, size)
      const [b] = t.people(0)
      expect(b.x + b.w / 2).toBeCloseTo(0.02, 5)
      expect(b.h).toBeCloseTo(personAtDistance(10).h, 5)
      expect(b.clipTop || b.clipBottom).toBe(false)
    }
  })

  it('behält die ID und rechnet Bewegung zwischen Erkennungen weiter', () => {
    const t = new Tracker()
    for (let i = 0; i <= 8; i++) see(t, [personAtDistance(5, i * 0.01)], i * 80)
    const [b] = t.people(8 * 80 + 40)
    expect(b.id).toBe(1)
    expect(b.x + b.w / 2).toBeGreaterThan(0.082)
    expect(b.x + b.w / 2).toBeLessThan(0.09)
  })

  it('vergisst Personen, die weg sind', () => {
    const t = new Tracker()
    see(t, [personAtDistance(5)], 0)
    expect(t.people(300)).toHaveLength(1)
    expect(t.people(500)).toHaveLength(0)
  })

  it('hält Personen länger, wenn die Erkennung langsam ist', () => {
    const t = new Tracker()
    for (let i = 0; i <= 12; i++) see(t, [personAtDistance(5)], i * 400)
    expect(t.people(12 * 400 + 700)).toHaveLength(1)
    expect(t.people(12 * 400 + 1200)).toHaveLength(0)
  })

  it('ein enger Suchausschnitt schrumpft eine bekannte Person nicht', () => {
    const t = new Tracker()
    see(t, [personAtDistance(5)], 0, 1)
    see(t, [personAtDistance(5)], 80, 0.2)
    const [b] = t.people(80)
    expect(b.id).toBe(1)
    expect(b.h).toBeCloseTo(personAtDistance(5).h, 5)
    expect(b.clipTop || b.clipBottom).toBe(false)
  })

  it('markiert abgeschnittene Personen', () => {
    const t = new Tracker()
    see(t, [personAtDistance(3)], 0, 0.3)
    expect(t.people(0)[0]).toMatchObject({ clipTop: true, clipBottom: true })
  })

  it('unsichere Erkennung legt keine neue Person an', () => {
    const t = new Tracker()
    t.update({ time: 0, crop: { size: 1 }, boxes: [{ x: 0.4, y: 0.3, w: 0.1, h: 0.4, score: 0.3 }] }, 1, H)
    expect(t.people(0)).toHaveLength(0)
  })
})

describe('Bildausschnitt', () => {
  it('sucht in mehreren Größen, solange niemand da ist', () => {
    const c = new CropPlanner()
    expect(new Set([1, 2, 3].map(() => c.next([], 1).size)).size).toBe(3)
  })

  it.each([2, 5, 10, 15])('Person in %i m füllt das Modellbild gut aus', (d) => {
    const c = new CropPlanner()
    const p = personAtDistance(d)
    const size = c.next([p], 1).size
    expect(p.h / size).toBeLessThanOrEqual(0.9)
    // mindestens 100 von 320 Pixeln Körperhöhe
    expect((p.h / size) * 320).toBeGreaterThan(100)
  })
})
