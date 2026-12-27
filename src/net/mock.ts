import type { Transport } from './transport'

/** Verbindung im Speicher für Tests: ein Host, beliebig viele Gäste, abschaltbar. */
export class MockNet {
  online = true
  private host: MockTransport | null = null
  private guests = new Map<string, MockTransport>()
  private queue: (() => void)[] = []
  private n = 0

  createHost(): MockTransport {
    return (this.host = new MockTransport(this, true, 'host'))
  }

  createGuest(): MockTransport {
    const g = new MockTransport(this, false, `link${++this.n}`)
    this.guests.set(g.name, g)
    return g
  }

  /** Alles zustellen, auch Antworten auf Antworten */
  flush(): void {
    while (this.queue.length) this.queue.shift()!()
  }

  /** Verbindung kappen, wie im Funkloch */
  cut(): void {
    this.online = false
    this.queue = []
    for (const g of this.guests.values()) this.down(g)
  }

  up(g: MockTransport): void {
    if (!this.online || g.linked || !this.host) return
    g.linked = true
    this.queue.push(() => (this.host!.onUp(g.name), g.onUp('host')))
  }

  down(g: MockTransport): void {
    if (!g.linked) return
    g.linked = false
    this.host?.onDown(g.name)
    g.onDown('host')
  }

  post(from: MockTransport, link: string, data: unknown): void {
    const guest = from.isHost ? this.guests.get(link) : from
    if (!this.online || !guest?.linked) return
    // Wie im echten Netz: nur was als JSON übersteht
    const copy: unknown = JSON.parse(JSON.stringify(data))
    this.queue.push(() => (from.isHost ? guest.onMessage('host', copy) : this.host?.onMessage(guest.name, copy)))
  }

  byName(name: string): MockTransport | undefined {
    return this.guests.get(name)
  }
}

export class MockTransport implements Transport {
  linked = false
  onUp: Transport['onUp'] = () => {}
  onDown: Transport['onDown'] = () => {}
  onMessage: Transport['onMessage'] = () => {}
  onTrouble: Transport['onTrouble'] = () => {}

  constructor(private net: MockNet, readonly isHost: boolean, readonly name: string) {}

  send(link: string, data: unknown): void {
    this.net.post(this, link, data)
  }
  drop(link: string): void {
    const g = this.isHost ? this.net.byName(link) : this
    if (g) this.net.down(g)
  }
  connect(): void {
    if (!this.isHost) this.net.up(this)
  }
  close(): void {
    if (!this.isHost) this.net.down(this)
  }
}
