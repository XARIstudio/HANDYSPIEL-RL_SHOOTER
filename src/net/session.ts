import type { Zone } from '../combat/hit'
import { Life, type LifeEvent } from '../combat/life'
import type { WeaponId } from '../combat/weapons'
import type { Look } from '../detect/look'
import { AWAY_MS, Match, REJOIN_MS } from './match'
import { hasTeams, PROTOCOL, readMessage, type Message, type Mode, type Phase, type PlayerInfo, type Snapshot } from './messages'
import type { Transport } from './transport'

const BEAT_MS = 1000
/** Kein Lebenszeichen so lange = Verbindung weg */
const SILENT_MS = 4500
const RETRY_MS = 2500

export type SessionEvent =
  | LifeEvent
  | { type: 'phase'; phase: Phase; from: Phase }
  | { type: 'killed'; victim: string; weapon: WeaponId }
  | { type: 'incoming'; ms: number; weapon: WeaponId }
  /** team = wessen Flagge. lost = der Träger ist ausgeschaltet oder weg, sie ist wieder zu Hause */
  | { type: 'flag'; what: 'taken' | 'scored' | 'lost'; team: number; who: string }
  /** Jemand anderes hat jemanden ausgeschaltet */
  | { type: 'feed'; by: string; victim: string }
  | { type: 'joined' }
  | { type: 'left'; name: string }
  /** Endgültig vorbei */
  | { type: 'over'; reason: 'full' | 'busy' | 'version' | 'hostLeft' | 'lost' }

interface Remote {
  hp: number
  alive: boolean
  safe: boolean
  shield: boolean
  frozen: boolean
}

export type State = 'up' | 'down' | 'safe'

/** Ein Raum aus Sicht dieses Handys: Verbindung, Runde, eigenes Leben. Kennt keinen Bildschirm. */
export class Session {
  readonly life = new Life()
  /** Aussehen aller Spieler. Bleibt beim Host auch, wenn jemand kurz weg ist. */
  readonly looks = new Map<string, Look>()
  /** Letzter bekannter Stand aller, die in dieser Runde dabei waren, auch wenn sie gegangen sind */
  private roster = new Map<string, PlayerInfo>()
  shots = 0
  hits = 0
  private match: Match | null = null
  private snap: Snapshot = { phase: 'lobby', mode: 'ffa', left: 0, minutes: 5, round: 0, paused: false, teams: [0, 0], caps: [0, 0], flags: [null, null], players: [] }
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
    private name = '',
  ) {
    if (net.isHost) {
      this.match = new Match()
      this.match.join(me, name)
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

  get mode(): Mode {
    return this.snap.mode
  }

  get teams(): readonly [number, number] {
    return this.snap.teams
  }

  get caps(): readonly [number, number] {
    return this.snap.caps
  }

  /** Träger der Flagge von Team A und B */
  get flags(): readonly [string | null, string | null] {
    return this.snap.flags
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

  /** Zu zweit gibt es genau einen Gegner, sonst undefined */
  get rival(): PlayerInfo | undefined {
    const others = this.snap.players.filter((p) => p.id !== this.me)
    return others.length === 1 ? others[0] : undefined
  }

  /** Name, auch von Leuten, die schon gegangen sind */
  nameOf(id: string): string {
    return (this.snap.players.find((p) => p.id === id) ?? this.roster.get(id))?.name ?? 'Jemand'
  }

  /** Alle aus der laufenden oder letzten Runde */
  get standings(): PlayerInfo[] {
    return [...this.roster.values()]
  }

  isMate(id: string): boolean {
    const other = this.snap.players.find((p) => p.id === id)
    return hasTeams(this.mode) && other !== undefined && other.team === this.self?.team
  }

  state(id: string): State {
    // Wer gerade keine Verbindung hat, kann nicht getroffen werden
    if (this.snap.players.find((p) => p.id === id)?.online === false) return 'down'
    const r = this.remotes.get(id)
    return !r ? 'up' : !r.alive ? 'down' : r.safe ? 'safe' : 'up'
  }

  shielded(id: string): boolean {
    return this.state(id) !== 'down' && this.remotes.get(id)?.shield === true
  }

  frozen(id: string): boolean {
    return this.state(id) !== 'down' && this.remotes.get(id)?.frozen === true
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
    return this.downSince === null ? 0 : Math.max(0, this.patience - (this.clock() - this.downSince))
  }

  /** Zu dritt oder mehr spielen die anderen weiter, dann darf man länger wegbleiben */
  private get patience(): number {
    return this.connected || this.snap.players.length <= 2 ? REJOIN_MS : AWAY_MS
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

  setMode(mode: Mode): void {
    this.match?.setMode(mode)
    if (this.match) this.publish()
  }

  /** Eigenes Team, der Host darf alle umstellen */
  setTeam(id: string, team: number): void {
    if (this.match) {
      this.match.setTeam(id, team)
      this.publish()
    } else if (id === this.me) this.toHost({ t: 'team', id, team })
  }

  rename(name: string): void {
    this.name = name
    if (this.match) {
      this.match.rename(this.me, name)
      this.publish()
    } else this.toHost({ t: 'name', id: this.me, name })
  }

  /** Aussehen eines Mitspielers festhalten und an alle geben */
  setLook(id: string, look: Look): void {
    if (this.match) this.keepLook(this.match, id, look)
    else this.toHost({ t: 'look', id, look })
  }

  countShot(hit: boolean): void {
    this.shots++
    if (hit) this.hits++
  }

  countLateHit(): void {
    this.hits++
  }

  /** Treffer melden. Das Leben zieht sich der Getroffene selbst ab. */
  strike(to: string, weapon: WeaponId, zone: Zone, damage: number): void {
    if (this.armed && !this.isMate(to)) this.route({ t: 'hit', to, id: this.nextId(), by: this.me, weapon, zone, damage })
  }

  /** Vorwarnung: da kommt etwas geflogen */
  warn(to: string, ms: number, weapon: WeaponId): void {
    if (this.armed && !this.isMate(to)) this.route({ t: 'incoming', to, ms, weapon })
  }

  raiseShield(): void {
    if (!this.armed) return
    this.life.raiseShield(this.clock())
    this.beat()
  }

  /** Die Kamera sieht die Flagge von team. Meldet nur, wenn es etwas bewirkt. */
  touchFlag(team: number): 'done' | 'taken' | 'nothing' {
    const me = this.self
    if (this.mode !== 'ctf' || !this.armed || !me) return 'nothing'
    if (team !== me.team && this.flags[team] !== null) return this.flags[team] === this.me ? 'nothing' : 'taken'
    if (team === me.team && this.flags[1 - team] !== this.me) return 'nothing'
    if (this.match) this.touched(this.match, this.me, team, this.round)
    else this.toHost({ t: 'flag', id: this.me, team, round: this.round })
    return 'done'
  }

  private touched(match: Match, who: string, team: number, round: number): void {
    const alive = who === this.me ? this.life.alive : this.state(who) !== 'down'
    if (alive && match.touch(who, team, round)) this.publish()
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
      if (live && this.downSince !== null && now - this.downSince > this.patience + 2000) return this.end('lost')
    }

    if (this.match) {
      const before = this.match.phase
      const paused = this.match.paused
      const names = this.match.snapshot().players
      this.match.tick(now)
      const after = this.match.snapshot()
      const gone = names.filter((p) => !after.players.some((x) => x.id === p.id))
      for (const p of gone) this.events.push({ type: 'left', name: p.name })
      if (before !== after.phase || paused !== after.paused || gone.length) this.publish()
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
    if (!this.isHost) this.net.send(link, { t: 'hello', v: PROTOCOL, id: this.me, name: this.name } satisfies Message)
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
        this.events.push({ type: 'left', name: this.nameOf(l.player) })
        this.match.leave(l.player)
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
      const why = m.v !== PROTOCOL ? 'version' : m.id === this.me ? 'full' : match.join(m.id, m.name)
      if (why !== 'ok') {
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
      for (const [id, look] of this.looks) this.net.send(link, { t: 'look', id, look } satisfies Message)
      // Kam nach einer Pause zurück: der alte Scan gilt noch
      if (this.looks.has(m.id) && !match.snapshot().players.find((p) => p.id === m.id)?.look) match.scanned(m.id)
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
      case 'name':
        match.rename(who, m.name)
        this.publish()
        break
      case 'team':
        match.setTeam(who, m.team)
        this.publish()
        break
      case 'look':
        this.keepLook(match, m.id, m.look)
        break
      case 'beat':
        this.remotes.set(who, remote(m))
        match.stats(who, m.shots, m.hits, m.round)
        this.relay(link, { ...m, id: who })
        break
      case 'hit':
        if (m.by === who) this.route(m)
        break
      case 'incoming':
        this.route(m)
        break
      case 'flag':
        this.touched(match, who, m.team, m.round)
        break
      case 'death':
        if (m.victim === who) this.countDeath(m)
        break
      case 'leave':
        this.links.delete(link)
        this.events.push({ type: 'left', name: this.nameOf(who) })
        match.leave(who)
        this.net.drop(link)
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
        this.remotes.set(m.id, remote(m))
        break
      case 'look':
        this.looks.set(m.id, m.look)
        break
      case 'hit':
      case 'incoming':
        this.deliver(m)
        break
      case 'death':
        this.sawDeath(m)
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
  private route(m: Extract<Message, { t: 'hit' | 'incoming' }>): void {
    if (!this.match) return this.toHost(m)
    if (m.to === this.me) return this.deliver(m)
    for (const [link, l] of this.links) if (l.player === m.to) this.net.send(link, m)
  }

  private deliver(m: Extract<Message, { t: 'hit' | 'incoming' }>): void {
    if (m.to !== this.me) return
    if (m.t === 'hit') {
      if (this.phase !== 'running' || this.paused || this.isMate(m.by)) return
      this.lifeEvents(this.life.hit(m, this.clock()))
      this.beat()
    } else if (this.phase === 'running' && this.life.alive) this.events.push({ type: 'incoming', ms: m.ms, weapon: m.weapon })
  }

  private sawDeath(m: Extract<Message, { t: 'death' }>): void {
    const r = this.remotes.get(m.victim)
    if (r) r.alive = false
    if (m.by === this.me) this.events.push({ type: 'killed', victim: m.victim, weapon: m.weapon })
    else if (m.victim !== this.me) this.events.push({ type: 'feed', by: m.by, victim: m.victim })
  }

  private keepLook(match: Match, id: string, look: Look): void {
    if (!match.snapshot().players.some((p) => p.id === id)) return
    this.looks.set(id, look)
    this.sendAll({ t: 'look', id, look })
    match.scanned(id)
    this.publish()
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
    // Alle sollen sehen, wer wen erwischt hat
    this.sendAll(m)
    this.sawDeath(m)
    this.publish()
  }

  private beat(): void {
    const now = this.clock()
    this.lastBeat = now
    const m: Message = { t: 'beat', id: this.me, hp: this.life.hp, alive: this.life.alive, safe: this.life.safe(now), shield: this.life.shielded(now), frozen: this.life.frozen(now), shots: this.shots, hits: this.hits, round: this.round }
    this.match?.stats(this.me, this.shots, this.hits, this.round)
    for (const l of this.links.keys()) this.net.send(l, m)
    if (this.match) this.publish()
  }

  /** Host: neuen Stand übernehmen und an alle schicken */
  private publish(): void {
    const s = this.match!.snapshot()
    this.sendAll({ t: 'snap', s })
    this.accept(s)
  }

  private accept(s: Snapshot): void {
    const from = this.snap.phase
    const newRound = s.round !== this.snap.round
    if (!newRound) this.flagEvents(this.snap, s)
    this.snap = s
    this.snapAt = this.clock()
    if (newRound) {
      this.life.reset()
      this.shots = this.hits = 0
      this.remotes.clear()
      this.roster.clear()
    }
    for (const p of s.players) if (p.played) this.roster.set(p.id, p)
    if (from !== s.phase) this.events.push({ type: 'phase', phase: s.phase, from })
  }

  /** Aus zwei Ständen ablesen, was mit den Flaggen passiert ist */
  private flagEvents(a: Snapshot, b: Snapshot): void {
    for (const team of [0, 1]) {
      const was = a.flags[team]
      const is = b.flags[team]
      if (was === is) continue
      const scored = b.caps[1 - team] > a.caps[1 - team]
      // Am Rundenende verschwindet die Flagge einfach
      if (was && (scored || b.phase === 'running')) this.events.push({ type: 'flag', what: scored ? 'scored' : 'lost', team, who: was })
      if (is) this.events.push({ type: 'flag', what: 'taken', team, who: is })
    }
  }

  private sendAll(m: Message): void {
    for (const [link, l] of this.links) if (l.player) this.net.send(link, m)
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

function remote(m: Extract<Message, { t: 'beat' }>): Remote {
  return { hp: m.hp, alive: m.alive, safe: m.safe, shield: m.shield, frozen: m.frozen }
}
