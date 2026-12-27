import { describe, expect, it } from 'vitest'
import { Health } from '../src/combat/health'

describe('Leben', () => {
  it('geht nicht unter 0 und meldet den Abschuss genau einmal', () => {
    const h = new Health()
    expect(h.damage(75)).toBe(false)
    expect(h.damage(75)).toBe(true)
    expect(h.hp).toBe(0)
    expect(h.damage(10)).toBe(false)
  })

  it('Brand: 15 Schaden in 3 Sekunden', () => {
    const h = new Health()
    h.burn(15, 3, 1000, 0)
    expect(h.tick(500)).toHaveLength(0)
    expect(h.tick(1000)).toEqual([{ damage: 5, killed: false }])
    expect(h.tick(3000)).toHaveLength(2)
    expect(h.hp).toBe(85)
    expect(h.burning).toBe(false)
  })

  it('Brand kann ausschalten und endet dann', () => {
    const h = new Health()
    h.damage(97)
    h.burn(15, 3, 1000, 0)
    expect(h.tick(5000).filter((t) => t.killed)).toHaveLength(1)
    expect(h.burning).toBe(false)
  })
})
