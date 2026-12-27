import { describe, expect, it } from 'vitest'
import { decide, Identifier, twins, type Suspect } from '../src/combat/identify'
import { BINS, buildLook, compareLooks, histogram, matchLook, patches, readLook, similarity, type Look } from '../src/detect/look'
import { personAtDistance, seeded } from './helpers'

const COLORS = { rot: [176, 32, 36], blau: [36, 70, 160], gruen: [40, 120, 60], weiss: [222, 222, 220], schwarz: [28, 28, 32], gelb: [220, 190, 50], navy: [28, 36, 64], jeans: [70, 90, 122] }
type Name = keyof typeof COLORS
const random = seeded(5)
const noise = () => random() + random() - 1

/** Stoff mit Falten und Rauschen. light = Helligkeit, warm = Farbstich. */
function cloth(name: Name, light = 1, warm = 0): number[] {
  const px: number[] = []
  for (let i = 0; i < 144; i++) {
    const shade = light * (1 + noise() * 0.25)
    COLORS[name].forEach((c, k) => px.push(Math.round(Math.min(255, Math.max(0, c * shade * (1 + (k === 0 ? warm : k === 2 ? -warm : 0)) + noise() * 7)))))
    px.push(255)
  }
  return px
}
const view = (top: Name, legs: Name | null, light = 1, warm = 0) => [...histogram(cloth(top, light, warm)), ...(legs ? histogram(cloth(legs, light, warm)) : new Array<number>(BINS).fill(0))]
const look = (top: Name, legs: Name): Look => buildLook(Array.from({ length: 14 }, () => ({ view: view(top, legs, 1 + noise() * 0.1), rgb: [COLORS[top], COLORS[legs]] })))!
const suspect = (id: string, l: Look, team: number | null = null, up = true): Suspect => ({ id, team, look: l, up })

describe('Aussehen', () => {
  it('dieselbe Kleidung bleibt bei anderem Licht ähnlich, andere nicht', () => {
    const red = look('rot', 'jeans')
    for (const [light, warm] of [[0.7, 0], [1.25, 0], [1, 0.1], [0.8, -0.08]]) {
      const v = view('rot', 'jeans', light, warm)
      expect(matchLook(v, red)).toBeGreaterThan(0.78)
      for (const other of ['blau', 'gruen', 'weiss', 'schwarz', 'gelb'] as const) expect(matchLook(v, look(other, 'jeans'))).toBeLessThan(matchLook(v, red) - 0.15)
    }
  })

  it('ohne sichtbare Beine zählt nur das Oberteil', () => {
    expect(similarity(view('rot', null), view('rot', 'schwarz'))).toBeGreaterThan(0.9)
  })

  it('verschiedene Vorder- und Rückseite werden beide gemerkt', () => {
    const both = buildLook([...Array.from({ length: 8 }, () => ({ view: view('rot', 'jeans'), rgb: [COLORS.rot, COLORS.jeans] as [number[], number[]] })), ...Array.from({ length: 6 }, () => ({ view: view('weiss', 'jeans'), rgb: [COLORS.weiss, COLORS.jeans] as [number[], number[]] }))])!
    expect(both.views).toHaveLength(2)
    expect(matchLook(view('rot', 'jeans'), both)).toBeGreaterThan(0.9)
    expect(matchLook(view('weiss', 'jeans'), both)).toBeGreaterThan(0.9)
  })

  it('übersteht den Weg durchs Netz, Kaputtes nicht', () => {
    const l = look('rot', 'jeans')
    expect(readLook(JSON.parse(JSON.stringify(l)))).toEqual(l)
    expect(JSON.stringify(l).length).toBeLessThan(2000)
    for (const bad of [null, {}, { views: [], colors: l.colors }, { views: [[1, 2]], colors: l.colors }, { views: l.views, colors: ['red', 'url(x)'] }, { views: [l.views[0].map(() => 999)], colors: l.colors }]) expect(readLook(bad)).toBeNull()
  })

  it('misst am Körper, nicht am Kopf oder daneben', () => {
    const p = personAtDistance(4)
    const { torso, legs } = patches(p)
    expect(torso.y).toBeGreaterThan(p.y + p.h * 0.18)
    expect(torso.x).toBeGreaterThan(p.x)
    expect(legs!.y + legs!.h).toBeLessThanOrEqual(p.y + p.h)
    expect(patches({ ...p, h: p.h * 0.45 }).legs).toBeNull()
    expect(patches({ ...p, clipTop: true }).legs).toBeNull()
  })
})

describe('Wer ist das?', () => {
  const all = [suspect('r', look('rot', 'jeans')), suspect('b', look('blau', 'jeans')), suspect('w', look('weiss', 'schwarz'))]

  it('erkennt jeden Spieler wieder', () => {
    const id = new Identifier()
    for (let i = 0; i < 4; i++) {
      id.observe(1, view('rot', 'jeans', 0.85), all, null, i * 110)
      id.observe(2, view('blau', 'jeans', 1.15), all, null, i * 110)
      id.observe(3, view('weiss', 'schwarz', 0.9), all, null, i * 110)
    }
    expect([1, 2, 3].map((t) => id.who(t))).toEqual(['r', 'b', 'w'])
    expect(id.who(99)).toBeNull()
  })

  it('Unbeteiligte und Doppelgänger gelten als unsicher', () => {
    const id = new Identifier()
    id.observe(1, view('gelb', 'gruen'), all, null, 0)
    expect(id.who(1)).toBeNull()
    const same = [suspect('x', look('rot', 'jeans')), suspect('y', look('rot', 'jeans'))]
    for (let i = 0; i < 5; i++) id.observe(2, view('rot', 'jeans'), same, null, i * 110)
    expect(id.who(2)).toBeNull()
  })

  it('ein einzelnes schlechtes Bild wirft die Entscheidung nicht um', () => {
    const id = new Identifier()
    for (let i = 0; i < 5; i++) id.observe(1, view('rot', 'jeans'), all, null, i * 110)
    id.observe(1, view('blau', 'jeans'), all, null, 600)
    expect(id.who(1)).not.toBe('b')
  })

  it('Teams: gleiche Farbe im Team reicht, bei gleicher Farbe über Teams nicht', () => {
    const team = [suspect('r1', look('rot', 'jeans'), 1), suspect('r2', look('rot', 'jeans'), 1), suspect('b1', look('blau', 'jeans'), 0)]
    const scores = new Map([['r1', 0.9], ['r2', 0.91], ['b1', 0.4]])
    const first = decide(scores, team, 0, null)
    expect(['r1', 'r2']).toContain(first)
    // bleibt bei der Person, auch wenn die andere knapp vorn liegt
    expect(decide(scores, team, 0, 'r1')).toBe('r1')
    // ist sie raus, zählt die andere
    expect(decide(scores, [{ ...team[0], up: false }, team[1], team[2]], 0, 'r1')).toBe('r2')
    expect(decide(new Map([['r1', 0.9], ['b1', 0.88]]), team, 0, null)).toBeNull()
  })

  it('warnt vor Doppelgängern', () => {
    const list = [{ id: 'a', team: 0, look: look('rot', 'jeans') }, { id: 'b', team: 0, look: look('rot', 'jeans') }, { id: 'c', team: 1, look: look('blau', 'jeans') }]
    expect(twins(list, compareLooks)).toEqual([{ a: 'a', b: 'b', serious: false }])
    expect(twins(list.map((p) => ({ ...p, team: null })), compareLooks)[0].serious).toBe(true)
  })
})
