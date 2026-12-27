import { isGun, type GunId, type WeaponId } from './combat/weapons'
import { CYCLE, RELOAD } from './render/viewmodel'

/** Schüsse und Mechanik sind selbst gerechnete Aufnahmen, die kurzen Signaltöne entstehen direkt hier. */

const RATE = 44100
type Buf = Float32Array<ArrayBuffer>

function make(seconds: number, f: (t: number, i: number) => number): Buf {
  const out = new Float32Array(Math.floor(seconds * RATE))
  for (let i = 0; i < out.length; i++) out[i] = f(i / RATE, i)
  return out
}

/** Rauschen durch einen einfachen Tiefpass, cutoff darf sich ändern */
function filteredNoise(cutoff: (t: number) => number): (t: number) => number {
  let a = 0
  let b = 0
  return (t) => {
    const k = 1 - Math.exp((-2 * Math.PI * cutoff(t)) / RATE)
    a += (Math.random() * 2 - 1 - a) * k
    b += (a - b) * k
    return b
  }
}

/** Nahtlose Schleife: Feuer prasselt */
function fireLoop(): Buf {
  const n = filteredNoise((t) => 420 + 160 * Math.sin(t * 6.283))
  let pop = 0
  const b = make(2, () => {
    pop = Math.random() < 0.0006 ? 0.8 : pop * 0.985
    return n(0) * 2.4 + (Math.random() * 2 - 1) * pop * 0.5
  })
  const fade = 4000
  for (let i = 0; i < fade; i++) b[i] = b[i] * (i / fade) + b[b.length - fade + i] * (1 - i / fade)
  return b.slice(0, b.length - fade) as Buf
}

const blip = (hz: number, len: number, bend = 0): Buf => make(len, (t) => Math.sin(6.283 * (hz + bend * t) * t) * Math.exp((-t * 7) / len) * 0.5 * Math.min(1, t * 900))

const SOUNDS = {
  kill: () => {
    const a = blip(620, 0.5)
    const b = blip(930, 0.5)
    return make(0.6, (t, i) => (a[i] ?? 0) + (t > 0.09 ? (b[i - Math.floor(0.09 * RATE)] ?? 0) : 0))
  },
  hurt: () => {
    const n = filteredNoise((t) => 200 + 900 * Math.exp(-t * 30))
    return make(0.28, (t) => Math.tanh(n(t) * 7 * Math.exp(-t * 16) + Math.sin(6.283 * (95 - 90 * t) * t) * 0.9 * Math.exp(-t * 14)) * 0.8)
  },
  died: () => {
    const n = filteredNoise((t) => 500 * Math.exp(-t * 3) + 60)
    return make(1.1, (t) => Math.tanh(n(t) * 5 * Math.exp(-t * 4) + Math.sin(6.283 * (150 - 55 * t) * t) * 0.6 * Math.exp(-t * 3)) * 0.8)
  },
  back: () => blip(520, 0.35, 500),
  beep: () => blip(880, 0.12),
  go: () => blip(1320, 0.5),
  end: () => blip(660, 0.9, -160),
  fireLoop,
} satisfies Record<string, () => Buf>

/** Vorab gerechnete Aufnahmen aus blender/toene.py. Mehrere Varianten (pistol1, pistol2 …) wechseln sich ab. */
const FILES: Record<string, string[]> = {}
for (const [path, url] of Object.entries(import.meta.glob<string>('./assets/sfx/*.mp3', { query: '?url', import: 'default', eager: true })).sort()) {
  const name = path.replace(/^.*\/|\.mp3$/g, '')
  ;(FILES[/^sting/.test(name) ? name : name.replace(/\d$/, '')] ??= []).push(url)
}

export type SoundName = keyof typeof SOUNDS | 'dry' | 'magOut' | 'magIn' | 'rackBack' | 'rackFwd' | 'pumpBack' | 'pumpFwd' | 'boltUp' | 'boltDown' | 'shell' | 'draw' | 'casing' | 'hull' | 'hit' | 'head' | 'explosion' | 'whoosh' | 'sting1' | 'sting2' | 'sting3' | 'sting4' | 'zap' | 'crackle' | 'iceThrow' | 'iceHit' | 'freeze' | 'plate' | 'shieldUp' | 'shieldDown' | 'pinPull' | 'clink' | 'flagTaken' | 'flagScore' | 'flagLost' | GunId

export class Sound {
  private ctx: AudioContext | null = null
  private out: AudioNode | null = null
  private buffers = new Map<string, AudioBuffer[]>()
  private lastPick = new Map<string, number>()
  private files: Promise<Map<string, ArrayBuffer[]>> | null = null
  private fire: { src: AudioBufferSourceNode; gain: GainNode } | null = null
  private pending: AudioBufferSourceNode[] = []

  /** Muss direkt nach einem Tippen aufgerufen werden */
  /** Schon einmal freigeschaltet? */
  get ready(): boolean {
    return this.ctx !== null
  }

  unlock(): void {
    if (!this.ctx) {
      try {
        // iPhone: Ton auch bei stumm geschaltetem Klingelschalter
        const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession
        if (session) session.type = 'playback'
        this.ctx = new AudioContext({ latencyHint: 'interactive' })
        const comp = this.ctx.createDynamicsCompressor()
        comp.threshold.value = -14
        comp.ratio.value = 5
        comp.attack.value = 0.002
        comp.release.value = 0.12
        comp.connect(this.ctx.destination)
        this.out = comp
      } catch {
        return
      }
    }
    void this.ctx.resume().catch(() => {})
  }

  /** Aufnahmen schon mal laden, das geht auch ohne Tippen */
  fetch(): Promise<Map<string, ArrayBuffer[]>> {
    return (this.files ??= Promise.all(
      Object.entries(FILES).map(async ([name, urls]) => [name, await Promise.all(urls.map(async (u) => (await fetch(u)).arrayBuffer()))] as const),
    ).then((l) => new Map(l)))
  }

  /** Alles abspielbereit machen. Ohne Ton geht das Spiel trotzdem. */
  async prepare(): Promise<void> {
    const ctx = this.ctx
    if (!ctx || this.buffers.has('pistol')) return
    for (const name of Object.keys(SOUNDS) as (keyof typeof SOUNDS)[]) {
      const data = SOUNDS[name]()
      const b = ctx.createBuffer(1, data.length, RATE)
      b.copyToChannel(data, 0)
      this.buffers.set(name, [b])
    }
    try {
      const files = await this.fetch()
      await Promise.all([...files].map(async ([name, list]) => this.buffers.set(name, (await Promise.all(list.map((d) => ctx.decodeAudioData(d.slice(0))))).map((b) => trim(ctx, b)))))
    } catch (e) {
      this.files = null
      console.warn('Ton:', e)
    }
  }

  /** delay in Sekunden, genau getaktet */
  play(name: SoundName, volume = 1, vary = 0.04, delay = 0): AudioBufferSourceNode | null {
    const list = this.buffers.get(name)
    if (!this.ctx || !this.out || !list?.length) return null
    // Nie zweimal dieselbe Aufnahme hintereinander
    let i = Math.floor(Math.random() * list.length)
    if (list.length > 1 && i === this.lastPick.get(name)) i = (i + 1) % list.length
    this.lastPick.set(name, i)
    const src = this.ctx.createBufferSource()
    src.buffer = list[i]
    src.playbackRate.value = 1 + (Math.random() * 2 - 1) * vary
    const g = this.ctx.createGain()
    g.gain.value = volume
    src.connect(g).connect(this.out)
    src.start(delay ? this.ctx.currentTime + delay : 0)
    return src
  }

  shot(id: WeaponId): void {
    if (!isGun(id)) return
    this.play(id, id === 'rifle' ? 0.72 : id === 'pistol' ? 0.82 : 1, 0.025)
    if (id === 'shotgun') {
      this.later(CYCLE.shotgun.back[0], 'pumpBack', 0.55)
      this.later(CYCLE.shotgun.fwd[0], 'pumpFwd', 0.6)
      this.later(0.95, 'hull', 0.14)
    } else if (id === 'sniper') {
      this.later(CYCLE.sniper.up[0], 'boltUp', 0.55)
      this.later(CYCLE.sniper.fwd[0], 'boltDown', 0.6)
      this.later(1.25, 'casing', 0.12)
    } else this.later(0.42 + Math.random() * 0.12, 'casing', 0.09)
  }

  /** Passt zu den Bewegungen in render/viewmodel.ts */
  reload(id: WeaponId, ms: number): void {
    this.stopPending()
    const at = (part: number) => (part * ms) / 1000
    if (id === 'shotgun') for (let i = 0; i < 6; i++) this.later(at(RELOAD.shells(i)), 'shell', 0.5)
    else {
      this.later(at(RELOAD.out) - 0.02, 'magOut', 0.55)
      // Der Schlag kommt in der Aufnahme nach 0,11 s
      this.later(at(RELOAD.in + 0.03) - 0.11, 'magIn', 0.75)
    }
    const [back, fwd] = id === 'shotgun' ? (['pumpBack', 'pumpFwd'] as const) : id === 'sniper' ? (['boltUp', 'boltDown'] as const) : (['rackBack', 'rackFwd'] as const)
    this.later(at(RELOAD.rack) - 0.03, back, 0.55)
    this.later(at(RELOAD.rackEnd) - 0.08, fwd, 0.65)
  }

  stopPending(): void {
    for (const s of this.pending) {
      try {
        s.stop()
      } catch {
        // schon vorbei
      }
    }
    this.pending = []
  }

  /** level 0 = aus */
  fireLevel(level: number): void {
    if (!this.ctx || !this.out) return
    if (level > 0 && !this.fire) {
      const b = this.buffers.get('fireLoop')?.[0]
      if (!b) return
      const src = this.ctx.createBufferSource()
      src.buffer = b
      src.loop = true
      const gain = this.ctx.createGain()
      gain.gain.value = 0
      src.connect(gain).connect(this.out)
      src.start()
      this.fire = { src, gain }
    }
    if (!this.fire) return
    this.fire.gain.gain.setTargetAtTime(level, this.ctx.currentTime, 0.06)
    this.fire.src.playbackRate.setTargetAtTime(0.8 + level * 0.7, this.ctx.currentTime, 0.1)
    if (level <= 0) {
      this.fire.src.stop(this.ctx.currentTime + 0.4)
      this.fire = null
    }
  }

  /** Läuft über die Uhr des Tons, damit es auch bei Rucklern passt */
  private later(seconds: number, name: SoundName, volume: number): void {
    const src = this.play(name, volume, 0.04, Math.max(0.001, seconds))
    if (!src) return
    this.pending.push(src)
    src.onended = () => (this.pending = this.pending.filter((s) => s !== src))
  }
}

/** MP3 hat vorne etwas Stille. Weg damit, sonst kommt der Knall zu spät. */
function trim(ctx: AudioContext, b: AudioBuffer): AudioBuffer {
  const chans = Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i))
  let from = 0
  while (from < b.length && chans.every((c) => Math.abs(c[from]) < 0.012)) from++
  from = Math.max(0, from - 24)
  if (!from || from >= b.length) return b
  const out = ctx.createBuffer(b.numberOfChannels, b.length - from, b.sampleRate)
  chans.forEach((c, i) => out.copyToChannel(c.subarray(from), i))
  return out
}

/** Nur Android, das iPhone kann das im Browser nicht */
export function buzz(pattern: number | number[]): void {
  try {
    navigator.vibrate?.(pattern)
  } catch {
    // egal
  }
}
