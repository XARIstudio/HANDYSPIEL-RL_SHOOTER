import { describe, expect, it } from 'vitest'
import { Arsenal, type ArsenalEvent } from '../src/combat/arsenal'
import { RETURN_MS, SWITCH_MS, WEAPONS } from '../src/combat/weapons'

/** Lässt die Zeit in Bildschritten laufen und sammelt Ereignisse */
function run(a: Arsenal, from: number, to: number, step = 16): ArsenalEvent[] {
  const out: ArsenalEvent[] = []
  for (let t = from; t <= to; t += step) {
    a.tick(t)
    out.push(...a.takeEvents())
  }
  return out
}
const count = (e: ArsenalEvent[], type: ArsenalEvent['type']) => e.filter((x) => x.type === type).length

describe('Pistole', () => {
  it('ein Schuss pro Druck, höchstens 4 pro Sekunde', () => {
    const a = new Arsenal()
    a.press(1000)
    expect(count(run(a, 1000, 2000), 'shot')).toBe(1)
    a.release(2000)
    let shots = 0
    for (let t = 2000; t < 3000; t += 50) {
      a.press(t)
      a.release(t + 25)
      shots += count(a.takeEvents(), 'shot')
    }
    expect(shots).toBe(4)
  })

  it('leeres Magazin lädt von selbst nach', () => {
    const a = new Arsenal()
    let t = 1000
    for (let i = 0; i < 12; i++, t += 300) {
      a.press(t)
      a.release(t + 20)
    }
    expect(a.ammo()).toBe(0)
    a.takeEvents()
    const e = run(a, t, t + 1600)
    expect(count(e, 'reloadStart')).toBe(1)
    expect(count(e, 'reloadEnd')).toBe(1)
    expect(a.ammo()).toBe(12)
  })
})

describe('Sturmgewehr', () => {
  it.each([16, 33])('Dauerfeuer mit 9 Schuss pro Sekunde bei %i ms pro Bild', (step) => {
    const a = new Arsenal()
    a.select('rifle', 0)
    a.press(1000)
    const e = [...a.takeEvents(), ...run(a, 1000, 2990, step)]
    expect(count(e, 'shot')).toBeGreaterThanOrEqual(17)
    expect(count(e, 'shot')).toBeLessThanOrEqual(19)
  })

  it('Streuung wächst beim Halten und beruhigt sich', () => {
    const a = new Arsenal()
    a.select('rifle', 0)
    a.press(1000)
    run(a, 1000, 2500)
    expect(a.spreadDeg).toBeGreaterThan(1.5)
    expect(a.spreadDeg).toBeLessThanOrEqual(WEAPONS.rifle.spreadDeg + WEAPONS.rifle.spreadMaxDeg)
    a.release(2500)
    run(a, 2500, 3200)
    expect(a.spreadDeg).toBeCloseTo(WEAPONS.rifle.spreadDeg)
  })
})

describe('Nachladen und Wechseln', () => {
  it('beim Nachladen wird nicht geschossen, Wechsel bricht ab', () => {
    const a = new Arsenal()
    a.press(1000)
    a.release(1010)
    a.takeEvents()
    a.reload(1300)
    a.press(1400)
    expect(count(run(a, 1400, 1800), 'shot')).toBe(0)
    a.select('rifle', 1800)
    expect(count(a.takeEvents(), 'reloadCancel')).toBe(1)
    expect(a.ammo('pistol')).toBe(11)
  })

  it('volles Magazin lädt nicht nach', () => {
    const a = new Arsenal()
    a.reload(1000)
    expect(a.reloading).toBe(false)
  })

  it('nach dem Wechsel erst ziehen, dann schießen', () => {
    const a = new Arsenal()
    a.select('sniper', 1000)
    a.press(1001)
    expect(count(run(a, 1001, 1000 + SWITCH_MS - 10), 'shot')).toBe(0)
    expect(count(run(a, 1000 + SWITCH_MS, 1000 + SWITCH_MS + 40), 'shot')).toBe(1)
  })
})

describe('Scharfschütze', () => {
  it('ist nur im Zoom genau', () => {
    const a = new Arsenal()
    a.select('sniper', 0)
    expect(a.spreadDeg).toBe(WEAPONS.sniper.spreadDeg)
    a.toggleZoom()
    expect(a.spreadDeg).toBeLessThan(0.1)
    a.select('pistol', 10)
    a.toggleZoom()
    expect(a.zoomed).toBe(false)
  })
})

describe('Feuerball', () => {
  it('halten lädt auf, loslassen wirft, danach 6 s Pause', () => {
    const a = new Arsenal()
    a.select('fireball', 0)
    a.press(1000)
    run(a, 1000, 1450)
    a.release(1450)
    expect(a.takeEvents()).toMatchObject([{ type: 'throw', weapon: 'fireball', charge: 0.5 }])
    run(a, 1450, 2000)
    // Lädt noch: bleibt bei der Waffe
    a.select('fireball', 5000)
    expect(a.current).toBe('pistol')
    expect(a.takeEvents()).toMatchObject([{ type: 'dry' }])
    a.select('fireball', 7460)
    a.press(7900)
    expect(count(a.takeEvents(), 'chargeStart')).toBe(1)
  })

  it('zu kurz gehalten kostet nichts', () => {
    const a = new Arsenal()
    a.select('fireball', 0)
    a.press(1000)
    run(a, 1000, 1100)
    a.release(1100)
    expect(a.takeEvents()).toMatchObject([{ type: 'chargeCancel' }])
    expect(a.cooldown('fireball', 1100)).toBe(0)
  })
})

describe('Attacken', () => {
  it('Blitz und Eis gehen sofort beim Drücken, danach kommt die letzte Waffe zurück', () => {
    for (const id of ['lightning', 'ice'] as const) {
      const a = new Arsenal()
      a.select('shotgun', 0)
      a.select(id, 1000)
      a.press(1500)
      expect(a.takeEvents().at(-1)).toMatchObject({ type: 'throw', weapon: id })
      a.release(1550)
      run(a, 1550, 1500 + RETURN_MS + 20)
      expect(a.current).toBe('shotgun')
      expect(a.cooldown(id, 2000)).toBeGreaterThan(0.9)
    }
  })

  it('wer selbst eine Waffe wählt, wird nicht zurückgeschaltet', () => {
    const a = new Arsenal()
    a.select('ice', 0)
    a.press(500)
    a.release(520)
    a.select('sniper', 600)
    run(a, 600, 3000)
    expect(a.current).toBe('sniper')
  })

  it('Schild geht nebenbei, die Waffe bleibt in der Hand', () => {
    const a = new Arsenal()
    a.select('shield', 1000)
    a.select('shield', 1100)
    expect(a.current).toBe('pistol')
    expect(count(a.takeEvents(), 'shield')).toBe(1)
    a.select('shield', 1000 + WEAPONS.shield.intervalMs)
    expect(count(a.takeEvents(), 'shield')).toBe(1)
  })

  it('eingefroren: kein Schuss, kein Nachladen, aber der Schild geht', () => {
    const a = new Arsenal()
    a.press(0)
    a.release(10)
    a.takeEvents()
    a.freeze(3000)
    a.press(1000)
    a.reload(1000)
    a.select('shield', 1000)
    const e = [...a.takeEvents(), ...run(a, 1000, 2900)]
    expect(count(e, 'shot')).toBe(0)
    expect(count(e, 'reloadStart')).toBe(0)
    expect(count(e, 'shield')).toBe(1)
    a.release(2950)
    a.press(3100)
    expect(count(a.takeEvents(), 'shot')).toBe(1)
  })
})
