import jsQR from 'jsqr'
import { beforeEach, describe, expect, it } from 'vitest'
import { encode } from 'uqr'
import { Life, RESPAWN_MS } from '../src/combat/life'
import { EYE_SIZE, FLAG_CODE, flagText, readFlag } from '../src/detect/flag'
import { VIEW_SIZE, type Look } from '../src/detect/look'
import { COUNTDOWN_MS, WIN_CAPS } from '../src/net/match'
import { readMessage } from '../src/net/messages'
import { MockNet, type MockTransport } from '../src/net/mock'
import { Session, type SessionEvent } from '../src/net/session'
import { Versus } from '../src/rules'
import { seeded } from './helpers'

const id = (n: number) => `spieler${n}-0000-4000-8000-00000000000${n}`
const LOOK: Look = { views: [new Array<number>(VIEW_SIZE).fill(20)], colors: ['#aa2020', '#203050'] }
let now = 0
let net: MockNet
let all: Session[]
let links: MockTransport[]
let log: SessionEvent[][]

function run(ms: number): void {
  for (const end = now + ms; now < end; ) {
    now += 100
    for (const s of all) s.tick()
    net.flush()
    all.forEach((s, i) => log[i].push(...s.takeEvents()))
  }
}
/** 0 und 2 gegen 1 und 3, Spieler 0 ist der Host */
function start(n = 4): void {
  all = []
  links = []
  log = []
  for (let i = 0; i < n; i++) {
    const t = i ? net.createGuest() : net.createHost()
    links.push(t)
    all.push(new Session(id(i), t, () => now))
    log.push([])
  }
  run(300)
  all[0].setMode('ctf')
  for (const s of all) all[0].setLook(s.me, LOOK)
  for (const s of all) s.setReady(true)
  net.flush()
  run(COUNTDOWN_MS + 300)
  expect(all.map((s) => s.phase)).toEqual(all.map(() => 'running'))
  expect(all.map((s) => s.self!.team)).toEqual([0, 1, 0, 1].slice(0, n))
}
const flags = (i: number) => log[i].filter((e) => e.type === 'flag').map((e) => (e.type === 'flag' ? `${e.what} ${e.team} ${e.who.slice(7, 8)}` : ''))
function kill(by: number, victim: number): void {
  all[by].strike(id(victim), 'sniper', 'head', 200)
  run(200)
}

beforeEach(() => {
  now = 1000
  net = new MockNet()
})

describe('Capture the Flag', () => {
  it('Flagge holen und zur eigenen bringen gibt einen Punkt, alle bekommen es mit', () => {
    start()
    expect(all[1].touchFlag(0)).toBe('done')
    run(200)
    for (const s of all) expect(s.flags).toEqual([id(1), null])
    expect(all[3].touchFlag(0)).toBe('taken')
    expect(all[1].touchFlag(1)).toBe('done')
    run(200)
    for (const s of all) {
      expect(s.caps).toEqual([0, 1])
      expect(s.flags).toEqual([null, null])
    }
    expect(all[0].players.map((p) => p.caps)).toEqual([0, 1, 0, 0])
    for (const i of [0, 1, 2, 3]) expect(flags(i)).toEqual(['taken 0 1', 'scored 0 1'])
  })

  it('eigene Flagge ohne die fremde bringt nichts', () => {
    start()
    expect(all[0].touchFlag(0)).toBe('nothing')
    expect(all[1].touchFlag(1)).toBe('nothing')
    all[2].touchFlag(1)
    run(200)
    // Mein Mitspieler hat sie, nicht ich
    expect(all[0].touchFlag(0)).toBe('nothing')
    run(200)
    expect(all[0].caps).toEqual([0, 0])
  })

  it('wird der Träger ausgeschaltet, ist die Flagge wieder zu Hause', () => {
    start()
    all[1].touchFlag(0)
    run(200)
    kill(0, 1)
    for (const s of all) expect(s.flags).toEqual([null, null])
    expect(flags(2)).toEqual(['taken 0 1', 'lost 0 1'])
    expect(all[1].touchFlag(0)).toBe('nothing')
    run(RESPAWN_MS + 200)
    expect(all[1].touchFlag(0)).toBe('done')
  })

  it('reißt die Verbindung ab, bleibt die Flagge nicht verschwunden', () => {
    start()
    all[3].touchFlag(0)
    run(200)
    net.down(links[3])
    net.flush()
    run(300)
    expect(all[0].flags).toEqual([null, null])
  })

  it(`wer zuerst ${WIN_CAPS} hat, gewinnt sofort, auch zu zweit`, () => {
    start(2)
    for (let i = 0; i < WIN_CAPS; i++) {
      all[1].touchFlag(0)
      run(200)
      all[1].touchFlag(1)
      run(200)
    }
    expect(all.map((s) => s.phase)).toEqual(['results', 'results'])
    expect(all[0].caps).toEqual([0, WIN_CAPS])
    expect(flags(0).filter((f) => f.startsWith('scored'))).toHaveLength(WIN_CAPS)
    for (const s of all) s.setReady(true)
    net.flush()
    run(COUNTDOWN_MS + 300)
    expect(all[1].caps).toEqual([0, 0])
    expect(all[1].flags).toEqual([null, null])
  })

  it('in anderen Modi passiert nichts', () => {
    start(2)
    all[0].setMode('teams')
    expect(all[0].mode).toBe('ctf')
    expect(readMessage({ t: 'flag', id: id(1), team: 2, round: 1 })).toBeNull()
    expect(readMessage({ t: 'flag', id: id(1), team: 1, round: 1 })).toEqual({ t: 'flag', id: id(1), team: 1, round: 1 })
  })

  it('Anzeige: wer die Flagge hat und wie es steht', () => {
    start()
    all[1].touchFlag(0)
    run(200)
    const texts = (i: number) => {
      const st = new Versus(all[i]).status(now)
      return st.kind === 'duel' ? [st.points, ...st.flags.map((f) => f.tone)] : []
    }
    expect(texts(1)).toEqual(['Flaggen: Wir 0 : 0 Team A', 'mine'])
    expect(texts(3)).toEqual(['Flaggen: Wir 0 : 0 Team A', 'good'])
    expect(texts(0)).toEqual(['Flaggen: Wir 0 : 0 Team B', 'bad'])
    expect(new Versus(all[0]).name(id(1))).toContain('hat die Flagge')
  })
})

describe('Schild und Eis', () => {
  const hit = (n: number, weapon: 'pistol' | 'ice' | 'fireball', damage: number) => ({ id: `h${n}`, by: id(1), weapon, damage })

  it('Schild fängt 60 Schaden ab, der Rest kommt durch', () => {
    const l = new Life()
    l.raiseShield(1000)
    expect(l.hit(hit(1, 'pistol', 45), 1100)).toEqual([{ type: 'blocked', broken: false }])
    expect(l.hp).toBe(100)
    expect(l.hit(hit(2, 'pistol', 25), 1200)).toMatchObject([{ type: 'blocked', broken: true }, { type: 'hurt', damage: 10 }])
    expect(l.hp).toBe(90)
    expect(l.shielded(1300)).toBe(false)
  })

  it('Schild läuft nach 4 s ab', () => {
    const l = new Life()
    l.raiseShield(1000)
    expect(l.tick(4900)).toEqual([])
    expect(l.tick(5001)).toEqual([{ type: 'shieldEnd' }])
    expect(l.hit(hit(1, 'pistol', 25), 5100)).toMatchObject([{ type: 'hurt' }])
  })

  it('Feuer und Eis prallen am Schild ab', () => {
    const l = new Life()
    l.raiseShield(1000)
    l.hit(hit(1, 'ice', 10), 1100)
    l.hit(hit(2, 'fireball', 45), 1100)
    expect(l.frozen(1200)).toBe(false)
    l.tick(4500)
    expect(l.hp).toBe(100)
  })

  it('Eis friert ein und taut wieder auf, die anderen sehen es', () => {
    start(2)
    all[0].strike(id(1), 'ice', 'body', 10)
    run(200)
    expect(log[1]).toContainEqual({ type: 'frozen', ms: 2500 })
    expect(all[0].frozen(id(1))).toBe(true)
    run(2700)
    expect(all[0].frozen(id(1))).toBe(false)
    all[1].raiseShield()
    run(100)
    expect(all[0].shielded(id(1))).toBe(true)
    run(4200)
    expect(all[0].shielded(id(1))).toBe(false)
  })
})

describe('Flaggen-Code lesen', () => {
  /** So sähe die Kamera den Code: gedreht, schräg, unscharf, dunkel und verrauscht */
  function photo(team: number, o: { px: number; turn: number; tilt?: number; dark?: number }): Uint8ClampedArray {
    const { data, size } = encode(flagText(team), FLAG_CODE)
    const noise = seeded(3)
    const out = new Uint8ClampedArray(EYE_SIZE * EYE_SIZE * 4)
    const c = EYE_SIZE / 2
    const at = (x: number, y: number) => {
      const X = x - c
      const Y = y - c
      const w = 1 + ((o.tilt ?? 0) * X) / c
      const u = (Math.cos(o.turn) * X + Math.sin(o.turn) * Y) / w / o.px + size / 2
      const v = (Math.cos(o.turn) * Y - Math.sin(o.turn) * X) / w / o.px + size / 2
      if (u < 0 || v < 0 || u >= size || v >= size) return 130
      return data[Math.floor(v)][Math.floor(u)] ? 45 : 225
    }
    for (let y = 0; y < EYE_SIZE; y++) {
      for (let x = 0; x < EYE_SIZE; x++) {
        let v = 0
        for (const [dx, dy] of [[-0.8, -0.8], [0.8, -0.8], [0, 0], [-0.8, 0.8], [0.8, 0.8]]) v += at(x + dx, y + dy) / 5
        v = v * (o.dark ?? 1) + (noise() - 0.5) * 14
        out.set([v, v, v, 255], (y * EYE_SIZE + x) * 4)
      }
    }
    return out
  }

  it.each([
    [0, { px: 12, turn: 0.1 }],
    [1, { px: 12, turn: 0.1, tilt: 0.25 }],
    [0, { px: 5, turn: 0.3 }],
    [1, { px: 4, turn: -0.2 }],
    [0, { px: 8, turn: 1.6, tilt: 0.18, dark: 0.45 }],
  ])('Team %i, %o', (team, o) => {
    const r = jsQR(photo(team, o), EYE_SIZE, EYE_SIZE, { inversionAttempts: 'dontInvert' })
    expect(readFlag(r?.data ?? '')).toBe(team)
  })

  it('fremde Codes sind keine Flagge', () => {
    expect(readFlag('https://example.com')).toBeNull()
    expect(readFlag('RLS-FLAGGE-C')).toBeNull()
    expect(readFlag('RLS-FLAGGE-')).toBeNull()
  })
})
