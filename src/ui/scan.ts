import type { PersonBox } from '../combat/geometry'
import { estimateDistance } from '../combat/geometry'
import { CropPlanner } from '../detect/crop'
import { buildLook, LookReader, type Look, type Sample } from '../detect/look'
import { Tracker } from '../detect/tracker'
import type { Detector } from '../detect/types'
import { button, el } from './dom'

/** So lange dreht sich die Person, und so viele Messungen braucht es mindestens */
const TURN_MS = 5000
const MIN_SAMPLES = 14
const EVERY_MS = 90

export interface ScanActions {
  /** Fertig gemessen. Liefert den Text fürs Ergebnis, z. B. eine Warnung vor Doppelgängern. */
  done(look: Look): { warn: string; next: { name: string; go: () => void } | null }
  close(): void
}

/** Kamera auf einen Mitspieler halten und die Farben seiner Kleidung merken. */
export class ScanView {
  readonly root = el('div', 'scan')
  private title = el('h2')
  private hint = el('p')
  private frame = el('div', 'frame')
  private bar = el('span')
  private buttons = el('div', 'row')
  private track = el('div', 'progress')
  private tracker = new Tracker()
  private planner = new CropPlanner()
  private reader = new LookReader()
  private samples: Sample[] | null = null
  private began = 0
  private raf = 0
  private last = 0
  private person: PersonBox | null = null
  private finished = false

  constructor(
    private video: HTMLVideoElement,
    private detector: Detector,
    private name: string,
    private act: ScanActions,
  ) {
    this.title.textContent = `${name} scannen`
    this.track.append(this.bar)
    const top = el('div', 'top')
    top.append(this.title, this.hint)
    const bottom = el('div', 'bottom')
    bottom.append(this.track, this.buttons)
    this.root.append(this.frame, top, bottom)
    this.aim()
    this.raf = requestAnimationFrame(this.tick)
  }

  stop(): void {
    cancelAnimationFrame(this.raf)
    this.raf = 0
  }

  private aim(): void {
    this.samples = null
    this.finished = false
    this.track.hidden = true
    this.root.classList.remove('good')
    const go = button('primary', 'Scan starten', () => {
      if (!this.person) return
      this.samples = []
      this.began = performance.now()
      this.track.hidden = false
      this.bar.style.width = '0'
      this.buttons.replaceChildren(button('', 'Abbrechen', () => this.aim()))
    })
    go.disabled = true
    this.buttons.replaceChildren(button('', 'Zurück', () => this.act.close()), go)
  }

  private tick = (): void => {
    this.raf = requestAnimationFrame(this.tick)
    const now = performance.now()
    const v = this.video
    if (!this.finished && v.readyState >= 2 && !v.paused && this.detector.ready && now - this.last >= EVERY_MS) {
      this.last = now
      const long = Math.max(v.videoWidth, v.videoHeight)
      void this.detector
        .detect(v, this.planner.next(this.tracker.people(now), 1), now)
        .then((d) => {
          if (!d || !this.raf || this.finished) return
          this.tracker.update(d, v.videoWidth / long, v.videoHeight / long)
          const p = central(this.tracker.people(d.time))
          this.person = p && Math.abs(p.x + p.w / 2) < p.w ? p : null
          const s = this.person && d.image && this.samples ? this.reader.read(d.image, d.crop, [this.person])[0] : null
          if (s) this.samples!.push(s)
        })
        .catch((e) => console.warn('Scan:', e))
    }
    if (!this.finished) this.show(now)
  }

  private show(now: number): void {
    const p = this.person
    const v = this.video
    this.frame.hidden = !p
    if (p && v.videoWidth) {
      const unit = Math.max(v.videoWidth, v.videoHeight) * Math.max(innerWidth / v.videoWidth, innerHeight / v.videoHeight)
      Object.assign(this.frame.style, { left: `${innerWidth / 2 + p.x * unit}px`, top: `${innerHeight / 2 + p.y * unit}px`, width: `${p.w * unit}px`, height: `${p.h * unit}px` })
    }
    if (this.samples) {
      const part = Math.min((now - this.began) / TURN_MS, this.samples.length / MIN_SAMPLES)
      this.bar.style.width = `${Math.round(Math.min(1, part) * 100)}%`
      this.say(p ? `${this.name} dreht sich jetzt langsam einmal um sich selbst.` : 'Niemand im Bild. Halt die Kamera auf die Person.')
      if (part >= 1) this.finish()
      return
    }
    const go = this.buttons.querySelector<HTMLButtonElement>('.primary')
    const far = p ? estimateDistance(p) : 0
    const ok = p !== null && !p.clipTop && far < 8
    if (go) go.disabled = !ok
    this.say(!p ? 'Halt die Kamera auf die Person, etwa 3 Meter Abstand.' : p.clipTop ? 'Etwas weiter weg, der Kopf muss mit ins Bild.' : far >= 8 ? 'Geh näher ran, etwa 3 Meter.' : 'Gut so. Am besten mit der Kleidung und an dem Ort, wo ihr spielt.')
  }

  private finish(): void {
    const look = buildLook(this.samples!)
    if (!look) return this.aim()
    this.finished = true
    this.frame.hidden = this.track.hidden = true
    this.root.classList.add('good')
    const r = this.act.done(look)
    this.title.textContent = `${this.name} ist gescannt`
    this.hint.className = r.warn ? 'warn' : ''
    this.hint.replaceChildren(swatches(look), document.createTextNode(r.warn || 'Alle Handys kennen jetzt diese Farben.'))
    this.buttons.replaceChildren(
      button('', 'Nochmal', () => {
        this.title.textContent = `${this.name} scannen`
        this.hint.className = ''
        this.aim()
      }),
      button(r.next ? '' : 'primary', 'Fertig', () => this.act.close()),
    )
    if (r.next) {
      const n = button('primary', '', r.next.go)
      n.textContent = `Weiter: ${r.next.name}`
      this.buttons.append(n)
    }
  }

  private said = ''
  private say(text: string): void {
    if (this.said !== text || !this.hint.textContent) this.hint.textContent = this.said = text
  }
}

/** Zwei Farbfelder: Oberteil und Hose */
export function swatches(look: Look): HTMLElement {
  const s = el('span', 'swatches', '<i></i><i></i>')
  look.colors.forEach((c, i) => ((s.children[i] as HTMLElement).style.background = c))
  return s
}

function central(people: PersonBox[]): PersonBox | null {
  return people.reduce<PersonBox | null>((a, b) => (!a || Math.abs(b.x + b.w / 2) < Math.abs(a.x + a.w / 2) ? b : a), null)
}
