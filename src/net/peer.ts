import { Peer, type DataConnection, type PeerOptions } from 'peerjs'
import type { Transport } from './transport'

/** Raumcode -> Adresse beim Vermittlungsdienst */
const PREFIX = 'rl-shooter-1-'
/** So lange darf ein Verbindungsaufbau dauern (mobile Daten brauchen länger) */
const OPEN_MS = 12_000

/** Nur für den automatischen Test: eigener Vermittlungsdienst statt des öffentlichen */
function options(): PeerOptions {
  const local = import.meta.env.VITE_PEER as string | undefined
  if (!local) return { debug: 0 }
  const [host, port] = local.split(':')
  return { debug: 0, host, port: Number(port), path: '/', secure: false, config: { iceServers: [] } }
}

/**
 * Verbindung über PeerJS. Dessen Dienst stellt nur den Kontakt her, danach
 * reden die Handys direkt miteinander.
 */
export class PeerTransport implements Transport {
  onUp: Transport['onUp'] = () => {}
  onDown: Transport['onDown'] = () => {}
  onMessage: Transport['onMessage'] = () => {}
  onTrouble: Transport['onTrouble'] = () => {}

  private peer: Peer | null = null
  private conns = new Map<string, DataConnection>()
  private attempt: { conn: DataConnection; since: number } | null = null
  private serial = 0
  private closed = false
  private wasOpen = false
  private retryTimer = 0
  private onVisible = () => {
    if (document.visibilityState === 'visible') this.recover()
  }

  constructor(
    readonly isHost: boolean,
    private code: string,
    /** Host: Code ist schon vergeben */
    private onTaken: () => void = () => {},
  ) {
    this.open()
    document.addEventListener('visibilitychange', this.onVisible)
    window.addEventListener('online', this.onVisible)
  }

  send(link: string, data: unknown): void {
    const c = this.conns.get(link)
    if (c?.open) void c.send(data)
  }

  drop(link: string): void {
    const c = this.conns.get(link)
    if (!c) return
    this.conns.delete(link)
    c.close()
    this.onDown(link)
  }

  connect(): void {
    if (this.isHost || this.closed || this.conns.size) return
    if (this.attempt) {
      if (performance.now() - this.attempt.since < OPEN_MS) return
      this.attempt.conn.close()
      this.attempt = null
    }
    if (!this.peer?.open) return this.recover()
    const conn = this.peer.connect(PREFIX + this.code, { reliable: true, serialization: 'json' })
    if (!conn) return
    this.attempt = { conn, since: performance.now() }
    this.wire(conn)
  }

  close(): void {
    this.closed = true
    clearTimeout(this.retryTimer)
    document.removeEventListener('visibilitychange', this.onVisible)
    window.removeEventListener('online', this.onVisible)
    this.peer?.destroy()
    this.peer = null
    this.conns.clear()
  }

  private open(): void {
    const peer = this.isHost ? new Peer(PREFIX + this.code, options()) : new Peer(options())
    this.peer = peer
    peer.on('open', () => {
      this.wasOpen = true
      this.onTrouble(null)
      this.connect()
    })
    peer.on('connection', (c) => this.wire(c))
    // Leitung zum Vermittlungsdienst weg. Bestehende Spiele laufen weiter.
    peer.on('disconnected', () => this.later())
    peer.on('error', (e) => {
      if (this.closed || this.peer !== peer) return
      switch (e.type) {
        case 'peer-unavailable':
          this.attempt = null
          this.onTrouble('Raum nicht gefunden. Der andere muss das Spiel offen haben. Ich versuche es weiter …')
          return
        case 'unavailable-id':
          // Beim ersten Mal: Code gehört jemand anderem. Später: unser eigener alter Eintrag ist noch da.
          if (!this.wasOpen) return this.onTaken()
          break
        case 'browser-incompatible':
          this.onTrouble('Dieser Browser kann keine Handys verbinden. Nimm Safari oder Chrome.')
          return
        case 'webrtc':
          return
        default:
          this.onTrouble('Kein Kontakt zum Verbindungsdienst. Prüf dein Internet, ich versuche es weiter …')
      }
      this.later()
    })
  }

  private wire(conn: DataConnection): void {
    const link = `${conn.peer}#${++this.serial}`
    conn.on('open', () => {
      if (this.closed) return conn.close()
      if (this.attempt?.conn === conn) this.attempt = null
      this.conns.set(link, conn)
      this.onTrouble(null)
      this.onUp(link)
    })
    conn.on('data', (d) => {
      if (this.conns.get(link) === conn) this.onMessage(link, d)
    })
    const gone = () => {
      if (this.attempt?.conn === conn) this.attempt = null
      if (this.conns.get(link) !== conn) return
      this.conns.delete(link)
      if (!this.closed) this.onDown(link)
    }
    conn.on('close', gone)
    conn.on('error', () => {
      if (!conn.open) gone()
    })
  }

  private later(): void {
    if (this.closed) return
    clearTimeout(this.retryTimer)
    this.retryTimer = window.setTimeout(() => this.recover(), 2000)
  }

  /** Zurück zum Vermittlungsdienst, ohne laufende Verbindungen zu stören */
  private recover(): void {
    const p = this.peer
    if (this.closed || (p && !p.disconnected && !p.destroyed)) return
    if (p && !p.destroyed) p.reconnect()
    else if (!this.conns.size) this.open()
    else this.later()
  }
}
