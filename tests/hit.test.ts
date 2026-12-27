import { describe, expect, it } from 'vitest'
import { degToUnits, estimateDistance } from '../src/combat/geometry'
import { falloffFactor, resolveFireball, resolveShot, zoneAt } from '../src/combat/hit'
import { WEAPONS } from '../src/combat/weapons'
import { aimedAt, personAtDistance, seeded } from './helpers'

const { pistol, rifle, shotgun, sniper, fireball } = WEAPONS

describe('Entfernung', () => {
  it.each([2, 5, 10, 20])('schätzt %i m aus der Körperhöhe', (d) => {
    expect(estimateDistance(personAtDistance(d))).toBeCloseTo(d, 5)
  })

  it('schätzt bei abgeschnittenen Beinen über die Breite', () => {
    const p = personAtDistance(2)
    const cut = { ...p, h: p.h * 0.5, clipBottom: true }
    expect(estimateDistance(cut)).toBeGreaterThan(1.7)
    expect(estimateDistance(cut)).toBeLessThan(2.8)
  })
})

describe('Trefferzonen', () => {
  const p = { id: 1, x: -0.1, y: -0.3, w: 0.2, h: 0.6, score: 1, clipTop: false, clipBottom: false }

  it('Kopf = obere 15 %, mittlere Hälfte', () => {
    expect(zoneAt(p, { x: 0, y: -0.25 })).toBe('head')
    expect(zoneAt(p, { x: 0.049, y: -0.25 })).toBe('head')
    expect(zoneAt(p, { x: 0.06, y: -0.25 })).toBe('body')
    expect(zoneAt(p, { x: 0, y: -0.2 })).toBe('body')
  })

  it('außerhalb ist kein Treffer', () => {
    expect(zoneAt(p, { x: 0.11, y: 0 })).toBeNull()
    expect(zoneAt(p, { x: 0, y: 0.31 })).toBeNull()
    expect(zoneAt(p, { x: 0, y: -0.31 })).toBeNull()
  })

  it('kein Kopftreffer, wenn der Kopf nicht im Bild ist', () => {
    expect(zoneAt({ ...p, clipTop: true }, { x: 0, y: -0.28 })).toBe('body')
  })
})

describe('Schüsse', () => {
  it('Körper- und Kopftreffer mit der Pistole', () => {
    const body = resolveShot([aimedAt(5, 0.4)], pistol, pistol.spreadDeg, seeded())
    expect(body.hits).toMatchObject([{ zone: 'body', damage: 20 }])
    const head = resolveShot([aimedAt(5, 0.07)], pistol, 0, seeded())
    expect(head.hits).toMatchObject([{ zone: 'head', damage: 40 }])
  })

  it('daneben und ohne Personen: nur Einschläge', () => {
    expect(resolveShot([personAtDistance(5, 0.3)], pistol, pistol.spreadDeg, seeded()).hits).toHaveLength(0)
    const none = resolveShot([], shotgun, shotgun.spreadDeg, seeded())
    expect(none.hits).toHaveLength(0)
    expect(none.misses).toHaveLength(8)
  })

  it.each([2, 5, 10])('Pistole trifft in %i m bei Zielen auf die Brust immer', (d) => {
    const rng = seeded(7)
    for (let i = 0; i < 200; i++) {
      expect(resolveShot([aimedAt(d, 0.35)], pistol, pistol.spreadDeg, rng).hits).toHaveLength(1)
    }
  })

  it('Schrotflinte: nah stark, fern schwach', () => {
    const avg = (d: number) => {
      const rng = seeded(3)
      let sum = 0
      for (let i = 0; i < 300; i++) sum += resolveShot([aimedAt(d, 0.45)], shotgun, shotgun.spreadDeg, rng).hits.reduce((n, h) => n + h.damage, 0)
      return sum / 300
    }
    expect(avg(2)).toBeGreaterThan(70)
    expect(avg(5)).toBeLessThan(avg(2))
    expect(avg(10)).toBeLessThan(30)
  })

  it('Schadensabfall bleibt in den Grenzen', () => {
    expect(falloffFactor(shotgun, 1)).toBe(1)
    expect(falloffFactor(shotgun, 8.5)).toBeCloseTo(0.625)
    expect(falloffFactor(shotgun, 99)).toBe(0.25)
    expect(falloffFactor(sniper, 99)).toBe(1)
  })

  it('Scharfschütze: im Zoom tödlich am Kopf, ohne Zoom in 10 m unsicher', () => {
    expect(resolveShot([aimedAt(10, 0.07)], sniper, sniper.zoomSpreadDeg, seeded()).hits[0].damage).toBe(150)
    const rng = seeded(5)
    let hit = 0
    for (let i = 0; i < 300; i++) hit += resolveShot([aimedAt(10, 0.4)], sniper, sniper.spreadDeg, rng).hits.length
    expect(hit / 300).toBeLessThan(0.6)
  })

  it('die nähere Person fängt den Schuss ab', () => {
    const r = resolveShot([personAtDistance(8, 0, 0, 1), personAtDistance(3, 0, 0, 2)], rifle, 0, seeded())
    expect(r.hits[0].targetId).toBe(2)
  })
})

describe('Feuerball', () => {
  it('zählt nur, wer bei Ankunft im Ziel steht', () => {
    expect(resolveFireball([personAtDistance(5)], fireball, 1)).toMatchObject({ damage: 45, zone: 'body' })
    expect(resolveFireball([personAtDistance(5, 0.25)], fireball, 1)).toBeNull()
  })

  it('kein Kopfbonus, weniger Schaden bei kurzem Aufladen, etwas Streuradius', () => {
    expect(resolveFireball([aimedAt(5, 0.07)], fireball, 1)?.damage).toBe(45)
    expect(resolveFireball([personAtDistance(5)], fireball, 0)?.damage).toBe(23)
    const p = personAtDistance(5)
    expect(resolveFireball([{ ...p, x: degToUnits(1) }], fireball, 1)).not.toBeNull()
  })
})
