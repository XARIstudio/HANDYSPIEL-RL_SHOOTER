import type { Zone } from '../combat/hit'
import { MAX_HEALTH, WEAPONS, WEAPON_ORDER, type WeaponId } from '../combat/weapons'
import { button, el } from './dom'
import { FIRE_ICON, PAUSE_ICON, RELOAD_ICON, WEAPON_ICONS, ZOOM_ICON } from './icons'

export interface HudActions {
  press(): void
  release(): void
  reload(): void
  zoom(): void
  select(id: WeaponId): void
  pause(): void
}

export interface HudState {
  weapon: WeaponId
  ammo: Record<WeaponId, number>
  reload: number
  charge: number
  charging: boolean
  fireCooldown: number
  spreadPx: number
  aim: Zone | null
  distance: number | null
  scoped: boolean
  hp: number
  down: boolean
  kills: number
  shots: number
  hits: number
}

/** Anzeigen und Knöpfe im Spiel. Schreibt nur ins DOM, wenn sich etwas ändert. */
export class Hud {
  readonly root = el('div', 'hud')
  private cross = el('div', 'cross', '<i></i><i></i><i></i><i></i><b></b>')
  private marker = el('div', 'marker', '<i></i><i></i><i></i><i></i>')
  private scope = el('div', 'scope', '<div class="lens"></div>')
  private numbers = el('div', 'numbers')
  private notice = el('div', 'notice')
  private hpFill = el('span')
  private hpText = el('em')
  private kills = el('strong', '', '0')
  private rate = el('span', 'rate')
  private range = el('div', 'range')
  private ammoNow = el('strong')
  private ammoMax = el('span')
  private ring = el('div', 'ring')
  private fire: HTMLButtonElement
  private zoomBtn: HTMLButtonElement
  private reloadBtn: HTMLButtonElement
  private slots = new Map<WeaponId, { root: HTMLButtonElement; count: HTMLElement }>()
  private last = new Map<string, unknown>()
  private noticeTimer = 0

  constructor(private act: HudActions) {
    const target = el('div', 'target')
    const bar = el('div', 'bar')
    bar.append(this.hpFill)
    target.append(el('label', '', 'Übungsziel'), bar, this.hpText)

    const score = el('div', 'score')
    const k = el('div')
    k.append(this.kills, el('span', '', 'Ausgeschaltet'))
    score.append(k, this.rate)

    const bars = el('div', 'weapons')
    for (const id of WEAPON_ORDER) {
      const b = el('button', 'slot', `${WEAPON_ICONS[id]}<span></span>`)
      b.type = 'button'
      b.setAttribute('aria-label', WEAPONS[id].name)
      b.addEventListener('pointerdown', (e) => (e.preventDefault(), act.select(id)))
      this.slots.set(id, { root: b, count: b.querySelector('span')! })
      bars.append(b)
    }

    this.fire = el('button', 'fire', FIRE_ICON)
    this.fire.type = 'button'
    this.fire.setAttribute('aria-label', 'Feuer')
    this.fire.prepend(this.ring)
    this.hold(this.fire)
    this.reloadBtn = el('button', 'round reload', RELOAD_ICON)
    this.reloadBtn.type = 'button'
    this.reloadBtn.setAttribute('aria-label', 'Nachladen')
    this.reloadBtn.addEventListener('pointerdown', (e) => (e.preventDefault(), act.reload()))
    this.zoomBtn = el('button', 'round zoom', ZOOM_ICON)
    this.zoomBtn.type = 'button'
    this.zoomBtn.setAttribute('aria-label', 'Zoom')
    this.zoomBtn.addEventListener('pointerdown', (e) => (e.preventDefault(), act.zoom()))

    const ammo = el('div', 'ammo')
    ammo.append(this.ammoNow, this.ammoMax)
    const right = el('div', 'right')
    right.append(this.zoomBtn, this.reloadBtn, this.fire)

    this.root.append(this.scope, this.numbers, this.cross, this.marker, this.range, target, score, button('round pause', PAUSE_ICON, () => act.pause(), 'Pause'), this.notice, ammo, bars, right)
    // Kein Kontextmenü und keine Lupe beim langen Drücken
    this.root.addEventListener('contextmenu', (e) => e.preventDefault())
    this.root.addEventListener('touchstart', (e) => { if (!(e.target as Element).closest('.pause')) e.preventDefault() }, { passive: false })
  }

  update(s: HudState): void {
    this.set('weapon', s.weapon, (w) => {
      for (const [id, x] of this.slots) x.root.classList.toggle('on', id === w)
      this.root.dataset.weapon = w
    })
    for (const [id, x] of this.slots) {
      this.set(`ammo-${id}`, id === 'fireball' ? (s.fireCooldown > 0 ? `${Math.ceil((s.fireCooldown * WEAPONS.fireball.intervalMs) / 1000)} s` : 'bereit') : String(s.ammo[id]), (v) => (x.count.textContent = v))
    }
    const mag = WEAPONS[s.weapon].magazine
    this.set('mag', mag === null ? '' : s.reload > 0 ? '––' : String(s.ammo[s.weapon]), (v) => (this.ammoNow.textContent = v))
    this.set('magMax', mag === null ? '' : `/ ${mag}`, (v) => (this.ammoMax.textContent = v))
    this.set('low', mag !== null && s.ammo[s.weapon] <= mag * 0.25, (v) => this.root.classList.toggle('low', v))

    const ring = s.reload > 0 ? s.reload : s.charging ? s.charge : s.weapon === 'fireball' && s.fireCooldown > 0 ? 1 - s.fireCooldown : 0
    this.set('ring', Math.round(ring * 100), (v) => this.ring.style.setProperty('--p', `${v}%`))
    this.set('busy', s.reload > 0 || (s.weapon === 'fireball' && s.fireCooldown > 0), (v) => this.fire.classList.toggle('busy', v))

    this.set('gap', Math.round(Math.min(130, s.spreadPx)), (v) => this.cross.style.setProperty('--gap', `${v + 5}px`))
    this.set('aim', s.down ? 'down' : (s.aim ?? ''), (v) => (this.cross.dataset.aim = v))
    this.set('range', s.distance === null ? '' : `${s.distance < 10 ? s.distance.toFixed(1).replace('.', ',') : Math.round(s.distance)} m`, (v) => (this.range.textContent = v))
    this.set('scoped', s.scoped, (v) => this.root.classList.toggle('scoped', v))
    this.set('hp', s.hp, (v) => {
      this.hpFill.style.width = `${(v / MAX_HEALTH) * 100}%`
      this.hpText.textContent = String(v)
    })
    this.set('kills', s.kills, (v) => (this.kills.textContent = String(v)))
    this.set('rate', s.shots ? `${s.hits} von ${s.shots} getroffen` : 'Noch kein Schuss', (v) => (this.rate.textContent = v))
  }

  /** Treffer-Kreuz in der Mitte */
  hit(zone: Zone, killed: boolean): void {
    this.marker.className = `marker ${killed ? 'kill' : zone}`
    void this.marker.offsetWidth // Animation neu starten
    this.marker.classList.add('go')
  }

  /** Schadenszahl an einer Bildschirmposition */
  damage(x: number, y: number, amount: number, kind: Zone | 'burn'): void {
    const n = el('span', kind, String(amount))
    n.style.left = `${x + (Math.random() * 36 - 6)}px`
    n.style.top = `${y - 22 - Math.random() * 14}px`
    n.addEventListener('animationend', () => n.remove())
    this.numbers.append(n)
    while (this.numbers.childElementCount > 14) this.numbers.firstElementChild!.remove()
  }

  say(text: string, ms = 1400): void {
    clearTimeout(this.noticeTimer)
    this.notice.textContent = text
    this.notice.classList.add('on')
    this.noticeTimer = window.setTimeout(() => this.notice.classList.remove('on'), ms)
  }

  private hold(b: HTMLElement): void {
    let finger: number | null = null
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      if (finger !== null) return
      finger = e.pointerId
      try {
        b.setPointerCapture(e.pointerId)
      } catch {
        // Zeiger schon wieder weg
      }
      b.classList.add('down')
      this.act.press()
    })
    const up = (e: PointerEvent) => {
      if (e.pointerId !== finger) return
      finger = null
      b.classList.remove('down')
      this.act.release()
    }
    b.addEventListener('pointerup', up)
    b.addEventListener('pointercancel', up)
    b.addEventListener('lostpointercapture', up)
  }

  private set<T>(key: string, value: T, apply: (v: T) => void): void {
    if (this.last.get(key) === value) return
    this.last.set(key, value)
    apply(value)
  }
}
