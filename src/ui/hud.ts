import type { Zone } from '../combat/hit'
import { ATTACK_ORDER, GUN_ORDER, isGun, MAX_HEALTH, WEAPONS, type AttackId, type WeaponId } from '../combat/weapons'
import type { Status, TargetState } from '../rules'
import { button, el } from './dom'
import { frostEdge } from './frost'
import { FIRE_ICON, FLAG_ICON, PAUSE_ICON, RELOAD_ICON, WEAPON_ICONS, ZOOM_ICON } from './icons'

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
  /** Restliche Abklingzeit der Attacken, 1 = gerade benutzt */
  wait: Record<AttackId, number>
  /** Wurfweite der Granate in Metern, solange aufgezogen wird */
  throwAt: number | null
  spreadPx: number
  aim: Zone | null
  distance: number | null
  scoped: boolean
  target: TargetState
  /** Name der Person im Fadenkreuz, leer = nicht nötig */
  label: string
  armed: boolean
  status: Status
}

/** Anzeigen und Knöpfe im Spiel. Schreibt nur ins DOM, wenn sich etwas ändert. */
export class Hud {
  readonly root = el('div', 'hud')
  private cross = el('div', 'cross', '<i></i><i></i><i></i><i></i><b></b>')
  private marker = el('div', 'marker', '<i></i><i></i><i></i><i></i>')
  private scope = el('div', 'scope', '<div class="lens"></div>')
  private numbers = el('div', 'numbers')
  private notice = el('div', 'notice')
  private banner = el('div', 'banner', '<strong></strong><span></span>')
  private wound = el('div', 'wound')
  private center = el('div', 'center')
  private clock = el('div', 'clock', '<strong></strong><span></span>')
  private hpLabel = el('label')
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
  private feed = el('div', 'feed')
  private flags = el('div', 'flagnotes')
  private frost = el('div', 'frost')

  constructor(private act: HudActions) {
    const target = el('div', 'target')
    const bar = el('div', 'bar')
    bar.append(this.hpFill)
    target.append(this.hpLabel, bar, this.hpText)

    const score = el('div', 'score')
    const k = el('div')
    k.append(this.kills, el('span', '', 'Ausgeschaltet'))
    score.append(k, this.rate)

    const bars = el('div', 'weapons')
    const attacks = el('div', 'attacks')
    for (const id of [...ATTACK_ORDER, ...GUN_ORDER]) {
      const b = el('button', 'slot', `${WEAPON_ICONS[id]}<span></span>`)
      b.type = 'button'
      b.setAttribute('aria-label', WEAPONS[id].name)
      b.addEventListener('pointerdown', (e) => (e.preventDefault(), act.select(id)))
      this.slots.set(id, { root: b, count: b.querySelector('span')! })
      ;(isGun(id) ? bars : attacks).append(b)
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

    this.root.append(this.scope, this.frost, this.wound, this.numbers, this.cross, this.marker, this.range, target, score, button('round pause', PAUSE_ICON, () => act.pause(), 'Pause'), this.notice, this.banner, this.clock, this.flags, this.feed, this.center, ammo, attacks, bars, right)
    this.frost.append(frostEdge())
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
      if (isGun(id)) {
        this.set(`ammo-${id}`, String(s.ammo[id]), (v) => (x.count.textContent = v))
        continue
      }
      const wait = s.wait[id]
      this.set(`ammo-${id}`, wait > 0 ? String(Math.ceil((wait * WEAPONS[id].intervalMs) / 1000)) : '', (v) => {
        x.count.textContent = v
        x.root.classList.toggle('wait', v !== '')
      })
      this.set(`wait-${id}`, Math.round(wait * 60) / 60, (v) => x.root.style.setProperty('--w', `${v * 100}%`))
    }
    const mag = WEAPONS[s.weapon].magazine
    this.set('mag', mag === null ? '' : s.reload > 0 ? '––' : String(s.ammo[s.weapon]), (v) => (this.ammoNow.textContent = v))
    this.set('magMax', mag === null ? '' : `/ ${mag}`, (v) => (this.ammoMax.textContent = v))
    this.set('low', mag !== null && s.ammo[s.weapon] <= mag * 0.25, (v) => this.root.classList.toggle('low', v))

    const ring = s.reload > 0 ? s.reload : s.charging ? s.charge : 0
    this.set('ring', Math.round(ring * 100), (v) => this.ring.style.setProperty('--p', `${v}%`))
    this.set('busy', s.reload > 0, (v) => this.fire.classList.toggle('busy', v))

    this.set('gap', Math.round(Math.min(130, s.spreadPx)), (v) => this.cross.style.setProperty('--gap', `${v + 5}px`))
    this.set('aim', s.target !== 'up' && s.aim ? s.target : (s.aim ?? ''), (v) => (this.cross.dataset.aim = v))
    this.set('aiming', s.throwAt !== null, (v) => this.root.classList.toggle('aiming', v))
    this.set('range', s.throwAt !== null ? `Wurf ${Math.round(s.throwAt)} m` : s.distance === null ? '' : `${s.label ? `${s.label}\n` : ''}${s.distance < 10 ? s.distance.toFixed(1).replace('.', ',') : Math.round(s.distance)} m`, (v) => (this.range.textContent = v))
    this.set('scoped', s.scoped, (v) => this.root.classList.toggle('scoped', v))
    this.set('armed', s.armed, (v) => this.root.classList.toggle('unarmed', !v))
    const st = s.status
    this.set('frozen', st.frozen, (v) => this.root.classList.toggle('frozen', v))
    this.set('guarded', st.shield > 0, (v) => this.root.classList.toggle('guarded', v))
    this.set('shield', Math.round(st.shield * 50), (v) => this.slots.get('shield')!.root.style.setProperty('--s', `${v * 2}%`))
    this.set('kind', st.kind, (v) => {
      this.root.dataset.kind = v
      this.hpLabel.textContent = v === 'solo' ? 'Übungsziel' : 'Leben'
    })
    this.set('hp', st.hp, (v) => {
      this.hpFill.style.width = `${(v / MAX_HEALTH) * 100}%`
      this.hpText.textContent = String(v)
    })
    if (st.kind === 'solo') {
      this.set('kills', st.kills, (v) => (this.kills.textContent = String(v)))
      this.set('rate', st.shots ? `${st.hits} von ${st.shots} getroffen` : 'Noch kein Schuss', (v) => (this.rate.textContent = v))
    } else {
      this.set('time', time(st.left), (v) => (this.clock.firstElementChild!.textContent = v))
      this.set('points', st.points, (v) => (this.clock.lastElementChild!.textContent = v))
      this.set('flags', JSON.stringify(st.flags), () => {
        this.flags.replaceChildren(
          ...st.flags.map((f) => {
            const n = el('span', f.tone, FLAG_ICON)
            n.append(f.text)
            return n
          }),
        )
      })
      this.set('late', st.left < 30_000, (v) => this.clock.classList.toggle('late', v))
      this.set('safe', st.safe, (v) => this.root.classList.toggle('safe', v))
      this.set('weak', st.alive && st.hp <= 30, (v) => this.root.classList.toggle('weak', v))
    }
  }

  /** Treffer-Kreuz in der Mitte */
  hit(zone: Zone, killed: boolean): void {
    this.marker.className = `marker ${killed ? 'kill' : zone}`
    void this.marker.offsetWidth // Animation neu starten
    this.marker.classList.add('go')
  }

  /** Schadenszahl an einer Bildschirmposition */
  damage(x: number, y: number, amount: number | string, kind: Zone | 'burn' | 'ice' | 'block'): void {
    const n = el('span', kind, String(amount))
    n.style.left = `${x + (Math.random() * 36 - 6)}px`
    n.style.top = `${y - 22 - Math.random() * 14}px`
    n.addEventListener('animationend', () => n.remove())
    this.numbers.append(n)
    while (this.numbers.childElementCount > 14) this.numbers.firstElementChild!.remove()
  }

  /** Selbst getroffen: roter Rand, je stärker desto mehr */
  hurt(damage: number, burn: boolean): void {
    this.wound.className = `wound${burn ? ' burn' : ''}`
    this.wound.style.setProperty('--force', String(Math.min(1, 0.45 + damage / 80)))
    void this.wound.offsetWidth
    this.wound.classList.add('go')
  }

  /** Große Anzeige in der Mitte (Countdown, ausgeschieden, Verbindung weg), leer = weg */
  middle(big: string, small = '', kind = ''): void {
    this.set('middle', `${big}|${small}|${kind}`, () => {
      this.center.className = `center ${kind}`
      const b = el('strong')
      b.textContent = big
      const s = el('span')
      s.textContent = small
      this.center.replaceChildren(...(big ? [b, s] : []))
    })
  }

  /** Abschuss: Zeile mit Grund, darüber bei besonderen Abschüssen die große Ansage */
  announce(text: string, reason: string, level: number): void {
    clearTimeout(this.noticeTimer)
    this.notice.classList.remove('on')
    this.banner.className = `banner l${level}`
    this.banner.children[0].textContent = text
    this.banner.children[1].textContent = reason
    void this.banner.offsetWidth
    this.banner.classList.add('go')
  }

  /** Kleine Meldung am Rand: wer hat wen erwischt, wer ist weg */
  news(text: string): void {
    const n = el('span')
    n.textContent = text
    n.addEventListener('animationend', () => n.remove())
    this.feed.append(n)
    while (this.feed.childElementCount > 3) this.feed.firstElementChild!.remove()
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

export function time(ms: number): string {
  const s = Math.ceil(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
