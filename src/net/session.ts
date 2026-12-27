import type { Zone } from '../combat/hit'
import { Life, type LifeEvent } from '../combat/life'
import type { WeaponId } from '../combat/weapons'
import { Match, REJOIN_MS } from './match'
import { PROTOCOL, readMessage, type Message, type Phase, type PlayerInfo, type Snapshot } from './messages'
import type { Transport } from './transport'

const BEAT_MS = 1000
/** Kein Lebenszeichen so lange = Verbindung weg */
const SILENT_MS = 4500
const RETRY_MS = 2500

export type SessionEvent =
  | LifeEvent
  | { type: 'phase'; phase: Phase; from: Phase }
  | { type: 'killed'; victim: string; weapon: WeaponId }
  | { type: 'incoming'; ms: number }
  | { type: 'joined' }
  | { type: 'left' }
  /** Endgültig vorbei */
  | { type: 'over'; reason: 'full' | 'version' | 'hostLeft' | 'lost' }

interface Remote {
  hp: number
  alive: boolean
  safe: boolean
}

/** Ein Raum aus Sicht dieses Handys: Verbindung, Runde, eigenes Leben. Kennt keinen Bildschirm. */
export class Session {
  readonly life = new Life()
  /** Letzter bekannter Stand des Gegners, bleibt fürs Ergebnis, wenn er geht */
  lastRival: PlayerInfo | undefined
  shots = 0
  hits = 0
  private match: Match | null = null
  private snap: Snapshot = { phase: 'lobby', left: 0, minutes: 5, round: 0, paused: false, players: [] }
  private snapAt = 0
  private events: SessionEvent[] = []
  private remotes = new Map<string, Remote>()
  /** Verbindung -> Spieler (beim Host), beim Gast nur der Host */
  private links = new Map<string, { player: string | null; heard: number }>()
  private lastBeat = -Infinity
  private lastTry = -Infinity
  private downSince: number | null = null
  private serial = 0
  private lastTick = 0
  /** Eigene Kennung je Seitenaufruf, damit Nummern nach dem Neuladen nicht doppelt vorkommen */
  private tag = Math.random().toString(36).slice(2, 12)
  private over = false

  constructor(
    readonly me: string,
    private net: Transport,
    private clock: () => number = () => performance.now(),
  ) {
    if (net.isHost) {
      this.match = new Match()
      this.match.join(me)
      this.publish()
    }
    net.onUp = (l) => this.linkUp(l)
    net.onDown = (l) => this.linkDown(l)
    net.onMessage = (l, d) => this.receive(l, d)
  }

  get isHost(): boolean {
    return this.net.isHost
  }

  get phase(): Phase {
    return this.snap.phase
  }

  get round(): number {
    return this.snap.round
  }

  get minutes(): number {
    return this.snap.minutes
  }

  get players(): PlayerInfo[] {
    return this.snap.players
  }

  get self(): PlayerInfo | undefined {
    return this.snap.players.find((p) => p.id === this.me)
  }

  /** Bei 1 gegen 1 der eine Gegner */
  get rival(): PlayerInfo | undefined {
    return this.snap.players.find((p) => p.id !== this.me)
  }

  rivalState(): 'up' | 'down' | 'safe' {
    const r = this.rival && this.remotes.get(this.rival.id)
    return !r ? 'up' : !r.alive ? 'down' : r.safe ? 'safe' : 'up'
  }

  /** Gast: steht die Leitung zum Host? */
  get connected(): boolean {
    return this.isHost || this.links.size > 0
  }

  /** Runde steht, weil jemand weg ist */
  get paused(): boolean {
    const live = this.phase === 'countdown' || this.phase === 'running'
    return live && (this.snap.paused || !this.connected)
  }

  /** Wie lange noch gewartet wird, bis die Runde endet */
  waitLeft(): number {
    return this.downSince === null ? 0 : Math.max(0, REJOIN_MS - (this.clock() - this.downSince))
  }

  /** Restzeit in ms, zwischen den Meldungen des Hosts weitergerechnet */
  left(): number {
    if (this.match || this.paused || this.phase === 'lobby' || this.phase === 'results') return this.snap.left
    return Math.max(0, this.snap.left - (this.clock() - this.snapAt))
  }

  /** Darf geschossen werden? */
  get armed(): boolean {
    return this.phase === 'running' && !this.paused && this.life.alive
  }

  setReady(ready: boolean): void {
    if (this.match) {
      this.match.ready(this.me, ready)
      this.publish()
    } else {
      this.toHost({ t: 'ready', id: this.me, ready })
      const s = this.self
      if (s) s.ready = ready
    }
  }

  setMinutes(m: number): void {
    this.match?.setMinutes(m)
    if (this.match) this.publish()
  }

  countShot(hit: boolean): void {
    this.shots++
    if (hit) this.hits++
  }

  countLateHit(): void {
    this.hits++
  }

  /** Treffer melden. Das Leben zieht sich der Getroffene selbst ab. */
  strike(weapon: WeaponId, zone: Zone, damage: number): void {
    const r = this.rival
    if (r && this.armed) this.route({ t: 'hit', to: r.id, id: this.nextId(), by: this.me, weapon, zone, damage })
  }

  /** Vorwarnung: Feuerball ist unterwegs */
  warn(ms: number): void {
    const r = this.rival
    if (r && this.armed) this.route({ t: 'incoming', to: r.id, ms })
  }

  tick(): void {
    if (this.over) return
    const now = this.clock()
    // War die Seite eingefroren (App-Wechsel), zählt die Pause nicht als Funkstille
    if (now - this.lastTick > 2000) for (const l of this.links.values()) l.heard = now
    this.lastTick = now

    for (const [link, l] of [...this.links]) if (now - l.heard > SILENT_MS) this.net.drop(link)
    if (!this.isHost && !this.connected) {
      if (now - this.lastTry > RETRY_MS) {
        this.lastTry = now
        this.net.connect()
      }
      const live = this.phase === 'countdown' || this.phase === 'running'
      // Etwas länger als der Host warten, damit der das Ende bestimmt
      if (live && this.downSince !== null && now - this.downSince > REJOIN_MS + 2000) return this.end('lost')
    }

    if (this.match) {
      const before = this.match.phase
      const paused = this.match.paused
      const count = this.match.snapshot().players.length
      this.match.tick(now)
      const after = this.match.snapshot()
      if (after.players.length < count) this.events.push({ type: 'left' })
      if (before !== after.phase || paused !== after.paused || after.players.length < count) this.publish()
      else this.snap = after
      this.downSince = after.paused ? (this.downSince ?? now) : null
    }

    if (this.phase === 'running' && !this.paused) this.lifeEvents(this.life.tick(now))
    if (now - this.lastBeat >= BEAT_MS) this.beat()
  }

  takeEvents(): SessionEvent[] {
    const e = this.events
    this.events = []
    return e
  }

  leave(): void {
    this.over = true
    const bye: Message = { t: 'leave', id: this.me }
    for (const l of this.links.keys()) this.net.send(l, bye)
    // Kurz warten, damit die Nachricht noch rausgeht
    setTimeout(() => this.net.close(), 150)
  }

  // ---------- intern ----------

  private linkUp(link: string): void {
    this.links.set(link, { player: null, heard: this.clock() })
    if (!this.isHost) this.net.send(link, { t: 'hello', v: PROTOCOL, id: this.me } satisfies Message)
  }

  private linkDown(link: string): void {
    const l = this.links.get(link)
    if (!l) return
    this.links.delete(link)
    if (this.over) return
    const now = this.clock()
    if (this.match) {
      if (!l.player) return
      if (this.match.phase === 'lobby' || this.match.phase === 'results') {
        this.match.leave(l.player)
        this.events.push({ type: 'left' })
      } else this.match.lost(l.player, now)
      this.publish()
    } else {
      this.downSince = now
      this.lastTry = -Infinity
    }
  }

  private receive(link: string, raw: unknown): void {
    const m = readMessage(raw)
    const l = this.links.get(link)
    if (!m || !l || this.over) return
    l.heard = this.clock()
    if (this.match) this.asHost(this.match, link, l, m)
    else this.asGuest(m)
  }

  private asHost(match: Match, link: string, l: { player: string | null }, m: Message): void {
    if (m.t === 'hello') {
      const why = m.v !== PROTOCOL ? 'version' : m.id === this.me || !match.join(m.id) ? 'full' : null
      if (why) {
        this.net.send(link, { t: 'refuse', why } satisfies Message)
        setTimeout(() => this.net.drop(link), 400)
        return
      }
      // Dieselbe Person mit neuer Leitung: die alte ist tot
      for (const [other, o] of [...this.links]) {
        if (other !== link && o.player === m.id) {
          this.links.delete(other)
          this.net.drop(other)
        }
      }
      l.player = m.id
      this.events.push({ type: 'joined' })
      this.publish()
      this.beat()
      return
    }
    // Nur im eigenen Namen sprechen
    const who = l.player
    if (!who) return
    switch (m.t) {
      case 'ready':
        match.ready(who, m.ready)
        this.publish()
        break
      case 'beat':
        this.remotes.set(who, { hp: m.hp, alive: m.alive, safe: m.safe })
        match.stats(who, m.shots, m.hits, m.round)
        this.relay(link, { ...m, id: who })
        break
      case 'hit':
        if (m.by === who) this.route(m)
        break
      case 'incoming':
        this.route(m)
        break
      case 'death':
        if (m.victim === who) this.countDeath(m)
        break
      case 'leave':
        this.links.delete(link)
        match.leave(who)
        this.net.drop(link)
        this.events.push({ type: 'left' })
        this.publish()
        break
    }
  }

  private asGuest(m: Message): void {
    switch (m.t) {
      case 'refuse':
        this.end(m.why)
        break
      case 'snap': {
        this.downSince = m.s.paused ? (this.downSince ?? this.clock()) : null
        const known = this.snap.players.some((p) => p.id === this.me)
        this.accept(m.s)
        if (!known) this.events.push({ type: 'joined' })
        break
      }
      case 'beat':
        this.remotes.set(m.id, { hp: m.hp, alive: m.alive, safe: m.safe })
        break
      case 'hit':
      case 'incoming':
      case 'death':
        this.deliver(m)
        break
      case 'leave':
        // Mitten in der Runde: Stand behalten und Ergebnis zeigen
        this.end('hostLeft')
        break
    }
  }

  private nextId(): string {
    return `${this.tag}-${++this.serial}`
  }

  /** Nachricht an ihren Empfänger, beim Gast immer über den Host */
  private route(m: Extract<Message, { to: string }>): void {
    if (!this.match) return this.toHost(m)
    if (m.to === this.me) return this.deliver(m)
    for (const [link, l] of this.links) if (l.player === m.to) this.net.send(link, m)
  }

  private deliver(m: Extract<Message, { to: string }>): void {
    if (m.to !== this.me) return
    if (m.t === 'hit') {
      if (this.phase !== 'running' || this.paused) return
      this.lifeEvents(this.life.hit(m, this.clock()))
      this.beat()
    } else if (m.t === 'incoming') {
      if (this.phase === 'running' && this.life.alive) this.events.push({ type: 'incoming', ms: m.ms })
    } else {
      const r = this.remotes.get(m.victim)
      if (r) r.alive = false
      this.events.push({ type: 'killed', victim: m.victim, weapon: m.weapon })
    }
  }

  private lifeEvents(list: LifeEvent[]): void {
    for (const e of list) {
      this.events.push(e)
      if (e.type === 'died') {
        const m = { t: 'death', to: e.by, id: this.nextId(), by: e.by, victim: this.me, weapon: e.weapon, round: this.round } as const
        if (this.match) this.countDeath(m)
        else this.toHost(m)
      }
    }
    if (list.length) this.beat()
  }

  private countDeath(m: Extract<Message, { t: 'death' }>): void {
    if (!this.match?.death(m.id, m.victim, m.by, m.round)) return
    this.route(m)
    this.publish()
  }

  private beat(): void {
    const now = this.clock()
    this.lastBeat = now
    const m: Message = { t: 'beat', id: this.me, hp: this.life.hp, alive: this.life.alive, safe: this.life.safe(now), shots: this.shots, hits: this.hits, round: this.round }
    this.match?.stats(this.me, this.shots, this.hits, this.round)
    for (const l of this.links.keys()) this.net.send(l, m)
    if (this.match) this.publish()
  }

  /** Host: neuen Stand übernehmen und an alle schicken */
  private publish(): void {
    const s = this.match!.snapshot()
    for (const [link, l] of this.links) if (l.player) this.net.send(link, { t: 'snap', s } satisfies Message)
    this.accept(s)
  }

  private accept(s: Snapshot): void {
    const from = this.snap.phase
    const newRound = s.round !== this.snap.round
    this.snap = s
    this.snapAt = this.clock()
    this.lastRival = this.rival ?? this.lastRival
    if (newRound) {
      this.life.reset()
      this.shots = this.hits = 0
      this.remotes.clear()
    }
    if (from !== s.phase) this.events.push({ type: 'phase', phase: s.phase, from })
  }

  private relay(from: string, m: Message): void {
    for (const [link, l] of this.links) if (link !== from && l.player) this.net.send(link, m)
  }

  private toHost(m: Message): void {
    for (const l of this.links.keys()) this.net.send(l, m)
  }

  private end(reason: Extract<SessionEvent, { type: 'over' }>['reason']): void {
    if (this.over) return
    this.over = true
    this.events.push({ type: 'over', reason })
    this.net.close()
  }
}
