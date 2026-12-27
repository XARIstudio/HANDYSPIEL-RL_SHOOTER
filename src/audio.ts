import type { WeaponId } from './combat/weapons'

/** Alle Geräusche werden berechnet, es gibt keine Tondateien. */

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

interface Gun {
  len: number
  crack: number
  crackDecay: number
  bright: number
  thump: number
  thumpHz: number
  tail: number
  tailDecay: number
}

function gunshot(g: Gun): Buf {
  const crack = filteredNoise((t) => 900 + g.bright * Math.exp(-t * 28))
  const body = filteredNoise((t) => 320 + 1500 * Math.exp(-t * 14))
  const tail = filteredNoise((t) => 260 + 1100 * Math.exp(-t * 3))
  let phase = 0
  return make(g.len, (t) => {
    phase += (2 * Math.PI * (g.thumpHz * (0.35 + 1.6 * Math.exp(-t * 26)))) / RATE
    const click = t < 0.0012 ? (Math.random() * 2 - 1) * 1.4 : 0
    // Nachhall mit einzelnen Echos von Wänden
    const echo = 1 + 0.7 * Math.exp(-Math.pow((t - 0.11) * 30, 2)) + 0.4 * Math.exp(-Math.pow((t - 0.23) * 22, 2))
    const v =
      click +
      crack(t) * g.crack * 2.6 * Math.exp(-t * g.crackDecay) +
      body(t) * 5 * Math.exp(-t * 17) +
      Math.sin(phase) * g.thump * Math.exp(-t * 15) +
      tail(t) * g.tail * 3.4 * echo * Math.exp(-t * g.tailDecay)
    return Math.tanh(v * 1.5) * 0.9 * Math.min(1, (g.len - t) * 20)
  })
}

/** Metallisches Klacken: kurze Rauschspitze plus schwingendes Blech */
function clack(hz: number, weight: number, decay = 60): Buf {
  const n = filteredNoise(() => 5200)
  return make(0.16, (t) => {
    const ring = Math.sin(6.283 * hz * t) * 0.35 + Math.sin(6.283 * hz * 2.71 * t) * 0.22 + Math.sin(6.283 * hz * 4.3 * t) * 0.14
    return (n(t) * 2.4 * Math.exp(-t * 150) + ring * Math.exp(-t * decay) + Math.sin(6.283 * 130 * t) * weight * Math.exp(-t * 70)) * 0.6
  })
}

function whoosh(): Buf {
  const n = filteredNoise((t) => 300 + 2600 * Math.sin(Math.min(1, t / 0.5) * Math.PI))
  return make(0.7, (t) => Math.tanh(n(t) * 4 * Math.sin(Math.min(1, t / 0.7) * Math.PI)) * 0.8)
}

function explosion(): Buf {
  const n = filteredNoise((t) => 90 + 2600 * Math.exp(-t * 6))
  const crackle = filteredNoise(() => 3500)
  let phase = 0
  return make(1.9, (t) => {
    phase += (6.283 * (30 + 60 * Math.exp(-t * 7))) / RATE
    const spark = Math.random() < 0.0012 * Math.exp(-t * 1.5) ? 1.5 : 0
    return Math.tanh(n(t) * 9 * Math.exp(-t * 2.7) + Math.sin(phase) * 1.1 * Math.exp(-t * 4) + crackle(t) * 0.3 * Math.exp(-t * 2) + spark) * 0.95 * Math.min(1, (1.9 - t) * 8)
  })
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
  pistol: () => gunshot({ len: 0.75, crack: 1, crackDecay: 34, bright: 7500, thump: 0.75, thumpHz: 120, tail: 0.24, tailDecay: 7 }),
  rifle: () => gunshot({ len: 0.7, crack: 1.25, crackDecay: 38, bright: 9500, thump: 0.65, thumpHz: 135, tail: 0.26, tailDecay: 7.5 }),
  shotgun: () => gunshot({ len: 1.2, crack: 1.1, crackDecay: 20, bright: 5200, thump: 1.3, thumpHz: 82, tail: 0.44, tailDecay: 4.4 }),
  sniper: () => gunshot({ len: 1.7, crack: 1.6, crackDecay: 24, bright: 11000, thump: 1.15, thumpHz: 90, tail: 0.6, tailDecay: 2.9 }),
  dry: () => clack(2300, 0.05, 110),
  magOut: () => clack(760, 0.35),
  magIn: () => clack(980, 0.8, 75),
  rackBack: () => clack(1450, 0.3, 80),
  rackFwd: () => clack(1150, 0.7, 65),
  shell: () => clack(1900, 0.25, 95),
  casing: () => clack(4300, 0, 38),
  draw: () => clack(620, 0.3, 90),
  hit: () => blip(1250, 0.07),
  head: () => blip(1900, 0.2, 900),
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
  whoosh,
  explosion,
  fireLoop,
} satisfies Record<string, () => Buf>

export type SoundName = keyof typeof SOUNDS

export class Sound {
  private ctx: AudioContext | null = null
  private out: AudioNode | null = null
  private buffers = new Map<SoundName, AudioBuffer>()
  private fire: { src: AudioBufferSourceNode; gain: GainNode } | null = null
  private pending: number[] = []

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

  /** Geräusche vorab berechnen */
  prepare(): void {
    if (!this.ctx) return
    for (const name of Object.keys(SOUNDS) as SoundName[]) {
      if (this.buffers.has(name)) continue
      const data = SOUNDS[name]()
      const b = this.ctx.createBuffer(1, data.length, RATE)
      b.copyToChannel(data, 0)
      this.buffers.set(name, b)
    }
  }

  play(name: SoundName, volume = 1, vary = 0.04): void {
    const b = this.buffers.get(name)
    if (!this.ctx || !this.out || !b) return
    const src = this.ctx.createBufferSource()
    src.buffer = b
    src.playbackRate.value = 1 + (Math.random() * 2 - 1) * vary
    const g = this.ctx.createGain()
    g.gain.value = volume
    src.connect(g).connect(this.out)
    src.start()
  }

  shot(id: WeaponId): void {
    if (id === 'fireball') return
    this.play(id, id === 'rifle' ? 0.75 : 0.95)
    if (id === 'shotgun') {
      this.later(300, 'rackBack')
      this.later(440, 'rackFwd')
    } else if (id === 'sniper') {
      this.later(520, 'rackBack')
      this.later(850, 'rackFwd')
    } else this.later(380 + Math.random() * 120, 'casing', 0.12)
  }

  /** Passt zu den Bewegungen in render/viewmodel.ts */
  reload(id: WeaponId, ms: number): void {
    this.stopPending()
    if (id === 'shotgun') {
      for (let i = 0; i < 6; i++) this.later(ms * (0.16 + i * 0.105), 'shell', 0.6)
      this.later(ms * 0.86, 'rackBack')
      this.later(ms * 0.94, 'rackFwd')
      return
    }
    this.later(ms * 0.16, 'magOut', 0.7)
    this.later(ms * 0.62, 'magIn', 0.9)
    this.later(ms * (id === 'sniper' ? 0.82 : 0.77), 'rackBack', 0.7)
    this.later(ms * (id === 'sniper' ? 0.93 : 0.85), 'rackFwd', 0.9)
  }

  stopPending(): void {
    this.pending.forEach(clearTimeout)
    this.pending = []
  }

  /** level 0 = aus */
  fireLevel(level: number): void {
    if (!this.ctx || !this.out) return
    if (level > 0 && !this.fire) {
      const b = this.buffers.get('fireLoop')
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

  private later(ms: number, name: SoundName, volume = 0.7): void {
    this.pending.push(window.setTimeout(() => this.play(name, volume), ms))
  }
}

/** Nur Android, das iPhone kann das im Browser nicht */
export function buzz(pattern: number | number[]): void {
  try {
    navigator.vibrate?.(pattern)
  } catch {
    // egal
  }
}
