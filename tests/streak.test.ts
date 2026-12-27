import { describe, expect, it } from 'vitest'
import { MULTI_MS, Streak } from '../src/combat/streak'

describe('Ansagen', () => {
  it('meldet den ersten Abschuss nur, wenn vorher keiner gefallen ist', () => {
    expect(new Streak().kill(0, true)?.text).toBe('Erster Abschuss')
    expect(new Streak().kill(0, false)).toBeNull()
  })

  it('zählt schnelle Abschüsse hintereinander', () => {
    const s = new Streak()
    s.kill(1000)
    expect(s.kill(1000 + MULTI_MS)?.text).toBe('Doppelabschuss')
    expect(s.kill(1000 + MULTI_MS * 2)?.text).toBe('Dreifachabschuss')
    expect(s.kill(1000 + MULTI_MS * 3)).toEqual({ text: 'Vierfachabschuss', level: 4 })
    expect(s.kill(1000 + MULTI_MS * 4)?.text).toBe('Nicht zu stoppen')
  })

  it('reißt nach einer Pause ab, die Serie ohne Tod läuft weiter', () => {
    const s = new Streak()
    const gap = MULTI_MS + 1
    s.kill(0)
    expect(s.kill(gap)).toBeNull()
    expect(s.kill(gap * 2)?.text).toBe('3 ohne Tod')
    expect(s.kill(gap * 3)).toBeNull()
    expect(s.kill(gap * 4)?.text).toBe('5 ohne Tod')
  })

  it('fängt nach dem eigenen Tod von vorne an', () => {
    const s = new Streak()
    s.kill(0, true)
    s.died()
    expect(s.kill(1000, true)).toBeNull()
    s.reset()
    expect(s.kill(2000, true)?.text).toBe('Erster Abschuss')
  })
})
