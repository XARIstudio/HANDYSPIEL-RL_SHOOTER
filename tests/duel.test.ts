import { beforeEach, describe, expect, it } from 'vitest'
import { Life, RESPAWN_MS, SAFE_MS } from '../src/combat/life'
import { COUNTDOWN_MS, REJOIN_MS } from '../src/net/match'
import { readMessage } from '../src/net/messages'
import { MockNet, type MockTransport } from '../src/net/mock'
import { Session, type SessionEvent } from '../src/net/session'
import { cleanCode, newCode } from '../src/net/transport'

// So lang wie echte Kennungen (crypto.randomUUID)
const ANNA = 'anna0000-0000-4000-8000-000000000001'
const BEN = 'ben00000-0000-4000-8000-000000000002'
const CEM = 'cem00000-0000-4000-8000-000000000003'

let now = 0
let net: MockNet
let a: Session
let b: Session
let guest: MockTransport
let log: { a: SessionEvent[]; b: SessionEvent[] }

/** Zeit laufen lassen, beide Handys arbeiten alle 100 ms */
function run(ms: number, only?: Session): void {
  for (const end = now + ms; now < end; ) {
    now += 100
    for (const s of [a, b]) if (!only || s === only) s.tick()
    net.flush()
    log.a.push(...a.takeEvents())
    log.b.push(...b.takeEvents())
  }
}
const kinds = (l: SessionEvent[]) => l.map((e) => e.type)

beforeEach(() => {
  now = 1000
  net = new MockNet()
  log = { a: [], b: [] }
  a = new Session(ANNA, net.createHost(), () => now)
  guest = net.createGuest()
  b = new Session(BEN, guest, () => now)
  run(200)
})

function startRound(): void {
  a.setReady(true)
  b.setReady(true)
  net.flush()
  run(COUNTDOWN_MS + 200)
  expect([a.phase, b.phase]).toEqual(['running', 'running'])
}

describe('Lobby', () => {
  it('beide sehen einander, Countdown erst wenn beide bereit sind', () => {
    expect(a.players.map((p) => p.id)).toEqual([ANNA, BEN])
    expect(b.players.map((p) => p.id)).toEqual([ANNA, BEN])
    a.setReady(true)
    run(500)
    expect(b.phase).toBe('lobby')
    expect(b.rival?.ready).toBe(true)
    b.setReady(true)
    run(200)
    expect([a.phase, b.phase]).toEqual(['countdown', 'countdown'])
    expect(b.left()).toBeGreaterThan(COUNTDOWN_MS - 500)
  })

  it('ein Dritter wird abgewiesen', () => {
    const c = new Session(CEM, net.createGuest(), () => now)
    c.tick()
    net.flush()
    expect(c.takeEvents()).toContainEqual({ type: 'over', reason: 'full' })
    expect(a.players).toHaveLength(2)
  })

  it('Rundenlänge bestimmt der Host', () => {
    a.setMinutes(3)
    a.setMinutes(99)
    run(200)
    expect(b.minutes).toBe(3)
  })

  it('geht der Gast, ist der Platz wieder frei', () => {
    b.leave()
    net.flush()
    run(200, a)
    expect(a.rival).toBeUndefined()
    expect(a.lastRival?.id).toBe(BEN)
    expect(a.players).toHaveLength(1)
    const c = new Session(CEM, net.createGuest(), () => now)
    c.tick()
    net.flush()
    expect(a.players.map((p) => p.id)).toEqual([ANNA, CEM])
  })
})

describe('Runde', () => {
  it('Treffer ziehen beim anderen Leben ab, in beide Richtungen', () => {
    startRound()
    b.strike('pistol', 'body', 20)
    a.strike('rifle', 'head', 18)
    run(200)
    expect([a.life.hp, b.life.hp]).toEqual([80, 82])
  })

  it('vor dem Start zählt nichts', () => {
    b.strike('sniper', 'body', 75)
    run(200)
    expect(a.life.hp).toBe(100)
  })

  it('Abschuss: Punkte, Meldung, Wiedereinstieg, Schutz', () => {
    startRound()
    b.strike('sniper', 'head', 150)
    run(200)
    expect(a.life.alive).toBe(false)
    expect(a.armed).toBe(false)
    expect(b.rivalState()).toBe('down')
    expect(kinds(log.b).filter((k) => k === 'killed')).toHaveLength(1)
    for (const s of [a, b]) expect(s.players.map((p) => [p.kills, p.deaths])).toEqual([[0, 1], [1, 0]])
    run(RESPAWN_MS)
    expect(a.life.alive).toBe(true)
    expect(a.life.hp).toBe(100)
    expect(b.rivalState()).toBe('safe')
    b.strike('sniper', 'head', 150)
    run(200)
    expect(a.life.hp).toBe(100)
    run(SAFE_MS)
    b.strike('pistol', 'body', 20)
    run(200)
    expect(a.life.hp).toBe(80)
  })

  it('Host trifft Gast: Punkte landen beim Host', () => {
    startRound()
    a.strike('sniper', 'head', 150)
    run(200)
    expect(b.players.map((p) => [p.kills, p.deaths])).toEqual([[1, 0], [0, 1]])
    expect(kinds(log.a)).toContain('killed')
  })

  it('Feuerball: Vorwarnung, dann Brand, Abschuss zählt für den Werfer', () => {
    startRound()
    a.warn(600)
    a.strike('fireball', 'body', 88)
    run(200)
    expect(log.b).toContainEqual({ type: 'incoming', ms: 600 })
    expect(b.life.hp).toBe(12)
    run(3100)
    expect(b.life.alive).toBe(false)
    expect(a.self?.kills).toBe(1)
  })

  it('läuft nach der Zeit ab und zeigt das Ergebnis, Revanche beginnt bei null', () => {
    a.setMinutes(3)
    startRound()
    b.countShot(true)
    b.countShot(false)
    b.strike('sniper', 'head', 150)
    run(3 * 60_000)
    expect([a.phase, b.phase]).toEqual(['results', 'results'])
    expect(a.rival).toMatchObject({ kills: 1, shots: 2, hits: 1 })
    startRound()
    expect(b.round).toBe(2)
    expect(b.self).toMatchObject({ kills: 0, shots: 0 })
    expect(a.life.hp).toBe(100)
  })

  it('die Uhr des Gasts bleibt nah an der des Hosts', () => {
    startRound()
    for (let i = 0; i < 20; i++) {
      run(730)
      expect(Math.abs(a.left() - b.left())).toBeLessThan(250)
    }
  })
})

describe('Verbindung weg', () => {
  it('Runde pausiert, danach geht es mit gleichem Stand weiter', () => {
    startRound()
    b.strike('sniper', 'head', 150)
    run(RESPAWN_MS + 500)
    const before = a.left()
    net.cut()
    run(8000)
    expect([a.paused, b.paused]).toEqual([true, true])
    expect([a.armed, b.armed]).toEqual([false, false])
    expect(Math.abs(a.left() - before)).toBeLessThan(200)
    net.online = true
    run(3500)
    expect([a.paused, b.paused]).toEqual([false, false])
    expect(b.self?.kills).toBe(1)
    expect(b.armed).toBe(true)
  })

  it('stille Leitung wird erkannt, auch ohne Abbruchmeldung', () => {
    startRound()
    run(5000, a) // Gast ist eingefroren, z. B. App im Hintergrund
    expect(a.paused).toBe(true)
  })

  it('Seite neu geladen: gleicher Spieler, Stand bleibt, Treffer zählen weiter', () => {
    startRound()
    b.strike('pistol', 'body', 20)
    run(200)
    net.down(guest)
    b = new Session(BEN, net.createGuest(), () => now)
    run(500)
    expect(b.phase).toBe('running')
    b.strike('pistol', 'body', 20)
    run(200)
    expect(a.life.hp).toBe(60)
  })

  it('Handy des Hosts war kurz eingefroren: Uhr springt nicht, Leitung bleibt', () => {
    startRound()
    const before = a.left()
    now += 8000
    a.tick()
    expect(before - a.left()).toBeLessThanOrEqual(1000)
    expect(a.paused).toBe(false)
  })

  it('nach 15 Sekunden endet die Runde', () => {
    startRound()
    net.cut()
    run(REJOIN_MS + 2600)
    expect(a.phase).toBe('results')
    expect(log.b).toContainEqual({ type: 'over', reason: 'lost' })
  })

  it('Host verlässt den Raum', () => {
    a.leave()
    run(200, b)
    expect(log.b).toContainEqual({ type: 'over', reason: 'hostLeft' })
  })
})

describe('Bausteine', () => {
  it('doppelte Treffermeldung zählt einmal', () => {
    const l = new Life()
    const h = { id: 'x1', by: 'b', weapon: 'pistol', damage: 20 } as const
    l.hit(h, 0)
    l.hit(h, 10)
    expect(l.hp).toBe(80)
  })

  it('kaputte oder fremde Nachrichten werden verworfen oder begrenzt', () => {
    for (const bad of [null, 5, 'x', {}, { t: 'hit' }, { t: 'hit', to: 'a', id: '1', by: 'b', weapon: 'constructor', damage: 5 }, { t: 'beat', id: 'a', hp: NaN }, { t: 'snap', s: { players: [null] } }]) expect(readMessage(bad)).toBeNull()
    expect(readMessage({ t: 'hit', to: 'a', id: '1', by: 'b', weapon: 'pistol', damage: 9999 })).toMatchObject({ damage: 200 })
    expect(readMessage({ t: 'hit', to: 'a', id: '1', by: 'b', weapon: 'pistol', damage: -50 })).toMatchObject({ damage: 0 })
  })

  it('niemand kann im Namen des anderen melden', () => {
    startRound()
    guest.send('host', { t: 'death', to: BEN, id: 'f1', by: BEN, victim: ANNA, weapon: 'pistol', round: 1 })
    net.flush()
    expect(b.self?.kills).toBe(0)
  })

  it('Raumcodes', () => {
    for (let i = 0; i < 50; i++) expect(cleanCode(newCode())).toHaveLength(5)
    expect(cleanCode(' ab-c2d ')).toBe('ABC2D')
    expect(cleanCode('ABCD')).toBeNull()
    expect(cleanCode('ABCD0')).toBeNull()
    expect(cleanCode(null)).toBeNull()
  })
})
