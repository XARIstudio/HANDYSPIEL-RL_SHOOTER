import { beforeEach, describe, expect, it } from 'vitest'
import { RESPAWN_MS } from '../src/combat/life'
import { VIEW_SIZE, type Look } from '../src/detect/look'
import { AWAY_MS, cleanName, COUNTDOWN_MS, MAX_PLAYERS, missing, place, ranking, REJOIN_MS } from '../src/net/match'
import { MockNet, type MockTransport } from '../src/net/mock'
import { Session, type SessionEvent } from '../src/net/session'
import { ANYONE, Versus } from '../src/rules'

const id = (n: number) => `spieler${n}-0000-4000-8000-00000000000${n}`
const LOOK: Look = { views: [new Array<number>(VIEW_SIZE).fill(20)], colors: ['#aa2020', '#203050'] }

let now = 0
let net: MockNet
let all: Session[]
let links: MockTransport[]
let log: Map<Session, SessionEvent[]>

function add(n: number): Session {
  const t = n === 0 ? net.createHost() : net.createGuest()
  const s = new Session(id(n), t, () => now)
  all.push(s)
  links.push(t)
  log.set(s, [])
  return s
}
function run(ms: number, active = all): void {
  for (const end = now + ms; now < end; ) {
    now += 100
    for (const s of active) s.tick()
    net.flush()
    for (const s of all) log.get(s)!.push(...s.takeEvents())
  }
}
function gather(n: number): void {
  for (let i = 0; i < n; i++) add(i)
  run(300)
}
function start(scan = true): void {
  if (scan) for (const s of all) all[0].setLook(s.me, LOOK)
  for (const s of all) s.setReady(true)
  net.flush()
  run(COUNTDOWN_MS + 200)
}
const events = (s: Session, type: SessionEvent['type']) => log.get(s)!.filter((e) => e.type === type)

beforeEach(() => {
  now = 1000
  net = new MockNet()
  all = []
  links = []
  log = new Map()
})

describe('Lobby mit mehreren', () => {
  it('sechs passen rein, der siebte nicht', () => {
    gather(MAX_PLAYERS)
    for (const s of all) expect(s.players).toHaveLength(6)
    expect(new Set(all[0].players.map((p) => p.name)).size).toBe(6)
    const extra = add(6)
    run(300)
    expect(events(extra, 'over')).toEqual([{ type: 'over', reason: 'full' }])
  })

  it('ab drei Leuten geht es erst los, wenn alle gescannt sind', () => {
    gather(3)
    for (const s of all) s.setReady(true)
    run(300)
    expect(all[0].phase).toBe('lobby')
    expect(missing(all[0].players, 'ffa')).toBe('looks')
    all[0].setLook(id(1), LOOK)
    all[1].setLook(id(0), LOOK)
    all[1].setLook(id(2), LOOK)
    run(300)
    for (const s of all) {
      expect(s.phase).toBe('countdown')
      expect([...s.looks.keys()].sort()).toEqual([id(0), id(1), id(2)])
    }
  })

  it('wer später kommt, bekommt die bisherigen Scans', () => {
    gather(2)
    all[0].setLook(id(1), LOOK)
    const c = add(2)
    run(300)
    expect(c.looks.get(id(1))).toEqual(LOOK)
  })

  it('während der Runde kommt niemand neu dazu', () => {
    gather(3)
    start()
    const c = add(3)
    run(300)
    expect(events(c, 'over')).toEqual([{ type: 'over', reason: 'busy' }])
    expect(all[0].phase).toBe('running')
  })

  it('Namen gehen an alle, Müll wird gekürzt', () => {
    gather(3)
    all[1].rename('  Blitz \n Fuchs  ')
    run(200)
    for (const s of all) expect(s.nameOf(id(1))).toBe('Blitz Fuchs')
    expect(cleanName('x'.repeat(50))).toHaveLength(12)
    expect(cleanName(' \u0000 \n ')).toBe('')
  })

  it('Teams: jeder stellt nur sich um, der Host alle, keins darf leer sein', () => {
    gather(3)
    all[0].setMode('teams')
    run(200)
    expect(all[2].mode).toBe('teams')
    expect(all[0].players.map((p) => p.team)).toEqual([0, 1, 0])
    all[1].setTeam(id(2), 1)
    run(200)
    expect(all[0].players[2].team).toBe(0)
    all[1].setTeam(id(1), 0)
    run(200)
    expect(missing(all[0].players, 'teams')).toBe('teams')
    all[0].setTeam(id(2), 1)
    run(200)
    expect(all[1].players.map((p) => p.team)).toEqual([0, 0, 1])
  })
})

describe('Runde mit mehreren', () => {
  it('Treffer landen nur bei der gemeinten Person, alle sehen den Abschuss', () => {
    gather(4)
    start()
    all[1].strike(id(2), 'sniper', 'head', 150)
    run(200)
    expect(all.map((s) => s.life.alive)).toEqual([true, true, false, true])
    expect(all.map((s) => s.life.hp)).toEqual([100, 100, 0, 100])
    expect(events(all[1], 'killed')).toHaveLength(1)
    for (const s of [all[0], all[3]]) expect(events(s, 'feed')).toEqual([{ type: 'feed', by: id(1), victim: id(2) }])
    for (const s of all) {
      expect(s.players.map((p) => [p.kills, p.deaths])).toEqual([[0, 0], [1, 0], [0, 1], [0, 0]])
      if (s !== all[2]) expect(s.state(id(2))).toBe('down')
    }
  })

  it('das eigene Team ist geschützt, Teampunkte stimmen', () => {
    gather(4)
    all[0].setMode('teams')
    run(200)
    start()
    expect(all[0].players.map((p) => p.team)).toEqual([0, 1, 0, 1])
    all[0].strike(id(2), 'sniper', 'head', 150)
    // Auch eine gefälschte Meldung aus dem eigenen Team zählt nicht
    links[3].send('host', { t: 'hit', to: id(1), id: 'f1', by: id(3), weapon: 'sniper', zone: 'head', damage: 150 })
    run(200)
    expect(all.map((s) => s.life.hp)).toEqual([100, 100, 100, 100])
    all[2].strike(id(3), 'sniper', 'head', 150)
    run(200)
    all[0].strike(id(1), 'sniper', 'head', 150)
    run(200)
    for (const s of all) expect(s.teams).toEqual([2, 0])
  })

  it('fällt einer aus, spielen die anderen weiter, nach dem Zurückkommen zählt der alte Stand', () => {
    gather(3)
    start()
    all[2].strike(id(1), 'sniper', 'head', 150)
    run(RESPAWN_MS + 200)
    const before = all[0].left()
    net.down(links[2])
    run(500, [all[0], all[1]])
    expect(all[0].paused).toBe(false)
    expect(all[1].state(id(2))).toBe('down')
    run(REJOIN_MS + 1000, [all[0], all[1]])
    expect(before - all[0].left()).toBeGreaterThan(REJOIN_MS)
    expect(all[0].players).toHaveLength(3)
    run(3000)
    expect(all[2].phase).toBe('running')
    expect(all[2].self?.kills).toBe(1)
    expect(all[2].armed).toBe(true)
  })

  it('bleibt einer lange weg, wird der Platz frei und die Runde läuft weiter', () => {
    gather(3)
    start()
    net.down(links[2])
    run(AWAY_MS + 1000, [all[0], all[1]])
    expect(all[0].phase).toBe('running')
    expect(all[0].players).toHaveLength(2)
    expect(all[0].standings).toHaveLength(3)
    // Weiter mit Erkennung, obwohl nur noch zwei da sind
    expect(new Versus(all[0]).suspects?.map((s) => s.id)).toEqual([id(1)])
  })

  it('geht einer, läuft es weiter, ist kein Gegner mehr da, ist Schluss', () => {
    gather(3)
    all[0].setMode('teams')
    run(200)
    start()
    expect(all[0].players.map((p) => p.team)).toEqual([0, 1, 0])
    all[2].leave()
    run(200, [all[0], all[1]])
    expect(all[0].phase).toBe('running')
    all[1].leave()
    run(200, [all[0]])
    expect(all[0].phase).toBe('results')
    expect(all[0].standings).toHaveLength(3)
  })

  it('Rangliste: Gleichstand teilt sich den Platz', () => {
    gather(4)
    start()
    all[3].strike(id(1), 'sniper', 'head', 150)
    run(200)
    const list = all[0].players
    expect(ranking(list).map((p) => p.id)).toEqual([id(3), id(0), id(2), id(1)])
    expect(list.map((p) => place(p, list))).toEqual([2, 4, 2, 1])
  })
})

describe('Regeln', () => {
  it('zu zweit zählt jede Person, ohne Scan', () => {
    gather(2)
    start(false)
    const r = new Versus(all[0])
    expect(r.suspects).toBeNull()
    expect(r.state(ANYONE)).toBe('up')
    r.strike(ANYONE, { targetId: 1, zone: 'body', damage: 20, pellets: 1, point: { x: 0, y: 0 }, distance: 5 }, 'pistol')
    run(200)
    expect(all[1].life.hp).toBe(80)
  })

  it('zu dritt: unbekannt und eigenes Team sind keine Ziele', () => {
    gather(3)
    all[0].setMode('teams')
    run(200)
    start()
    const r = new Versus(all[0])
    const hit = { targetId: 1, zone: 'body', damage: 20, pellets: 1, point: { x: 0, y: 0 }, distance: 5 } as const
    expect(r.state(null)).toBe('unknown')
    expect(r.state(id(2))).toBe('mate')
    expect([r.strike(null, hit, 'pistol'), r.strike(id(2), hit, 'pistol'), r.strike(id(1), hit, 'pistol')]).toEqual(['nothing', 'nothing', 'hit'])
    run(200)
    expect(all.map((s) => s.life.hp)).toEqual([100, 80, 100])
  })
})
