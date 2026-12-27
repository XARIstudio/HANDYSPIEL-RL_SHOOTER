import { buzz, type Sound } from './audio'
import type { Camera } from './camera'
import { Arsenal } from './combat/arsenal'
import { degToUnits, estimateDistance, type PersonBox } from './combat/geometry'
import { personAt, resolveBlast, resolveFlight, resolveLightning, resolveShot, throwDistance, type HitResult, type Zone } from './combat/hit'
import { Identifier } from './combat/identify'
import { ATTACK_ORDER, WEAPONS, WEAPON_ORDER, type AttackId, type WeaponId } from './combat/weapons'
import { Streak } from './combat/streak'
import { CropPlanner } from './detect/crop'
import { LookReader } from './detect/look'
import { Tracker } from './detect/tracker'
import type { FlagEye } from './detect/flag'
import type { Crop, Detection, Detector } from './detect/types'
import type { Motion } from './motion'
import type { Stage } from './render/stage'
import { ANYONE, type Rules } from './rules'
import { DebugView, Rate } from './ui/debug'
import { Hud } from './ui/hud'

/** Höchstens so oft pro Sekunde erkennen, sonst wird das Handy nur heiß */
const DETECT_INTERVAL_MS = 1000 / 16
/** So oft schaut sich die Waffe die Umgebung für ihre Spiegelungen an */
const SURROUND_MS = 700
/** So oft werden die Farben der Kleidung gelesen */
const LOOK_MS = 110
/** Ohne Worker hält jede Erkennung das Bild an, dann nur so oft wie nötig */
const DETECT_BLOCKING_MS = 1000 / 11

/** Verbindet Kamera, Erkennung, Kampflogik und Anzeige. Die Regeln (Solo oder mit anderen) kommen von außen. */
export class Game {
  readonly hud: Hud
  readonly debug = new DebugView()
  private arsenal = new Arsenal()
  private tracker = new Tracker()
  private identifier = new Identifier()
  private reader = new LookReader()
  private lookedAt = 0
  private planner = new CropPlanner()
  private wasArmed = true
  /** Was gerade fliegt oder gleich knallt */
  private flying: { id: AttackId; at: number; charge: number; warnAt: number } | null = null
  private shieldWas = 0
  /** Flagge von Team 0 oder 1 vor der Kamera. Nur gesetzt, wenn der Modus Flaggen hat. */
  onFlag: ((team: number) => void) | null = null
  private raf = 0
  private last = 0
  private lastDetect = 0
  private zoom = 1
  private unitPx = 1000
  private crop: Crop | null = null
  private frames = new Rate()
  private detections = new Rate()
  private latency = 0
  private slowSince = 0
  private resumedAt = 0
  private seenAt = 0
  private streak = new Streak()
  private debugOn = false

  constructor(
    private camera: Camera,
    private stage: Stage,
    private detector: Detector,
    private sound: Sound,
    private motion: Motion,
    private flagEye: FlagEye,
    public rules: Rules,
    onPause: () => void,
  ) {
    this.hud = new Hud({
      press: () => {
        if (this.rules.armed) this.arsenal.press(performance.now())
      },
      release: () => this.arsenal.release(performance.now()),
      reload: () => this.arsenal.reload(performance.now()),
      zoom: () => this.arsenal.toggleZoom(),
      select: (id) => this.arsenal.select(id, performance.now()),
      pause: onPause,
    })
    this.stage.select(this.arsenal.current)
    this.stage.onClink = () => this.sound.play('clink', 0.5)
  }

  get running(): boolean {
    return this.raf !== 0
  }

  resume(): void {
    if (this.raf) return
    this.last = this.resumedAt = performance.now()
    this.slowSince = 0
    this.raf = requestAnimationFrame(this.frame)
  }

  pause(): void {
    cancelAnimationFrame(this.raf)
    this.raf = 0
    this.arsenal.pause()
    this.sound.stopPending()
    this.sound.fireLevel(0)
    this.tracker.clear()
    this.identifier.clear()
  }

  /** Neue Runde oder Wiedereinstieg */
  refill(): void {
    this.drop()
    this.arsenal.refill()
  }

  newRound(): void {
    this.streak.reset()
    this.refill()
  }

  /** Alles, was noch fliegt, zählt nicht mehr */
  private drop(): void {
    this.flying = null
    this.stage.cancelThrows()
  }

  /** Von Eis getroffen: Waffe klemmt */
  freeze(ms: number): void {
    this.arsenal.freeze(performance.now() + ms)
    this.sound.stopPending()
    this.sound.play('freeze', 0.9)
    buzz([30, 20, 30, 20, 60])
  }

  /** Eigener Schild hat etwas abgefangen */
  blocked(broken: boolean): void {
    this.stage.shieldHit(broken)
    this.sound.play(broken ? 'shieldDown' : 'plate', 0.9)
    buzz(broken ? [60, 30, 60] : 35)
  }

  /** Selbst ausgeschaltet */
  died(): void {
    this.streak.died()
  }

  setDebug(on: boolean): void {
    this.debugOn = on
    this.debug.root.hidden = this.debug.canvas.hidden = !on
  }

  get debugEnabled(): boolean {
    return this.debugOn
  }

  private frame = (now: number): void => {
    this.raf = requestAnimationFrame(this.frame)
    // Zeitstempel von requestAnimationFrame kann knapp vor performance.now liegen
    now = performance.now()
    const dt = Math.min(0.1, Math.max(0.001, (now - this.last) / 1000))
    this.last = now
    this.frames.add(now)

    this.layout(dt)
    this.look(now)
    const people = this.tracker.people(now)

    const armed = this.rules.armed
    if (!armed && this.wasArmed) {
      // Ausgeschieden oder Runde steht: alles sofort beenden
      this.arsenal.pause()
      this.drop()
      this.sound.fireLevel(0)
    }
    this.wasArmed = armed
    this.arsenal.tick(now)
    this.handleEvents(now, people)
    this.updateFlying(now, people)
    this.updateTarget(now, people)

    const aimed = personAt(people, { x: 0, y: 0 })
    const target = aimed && this.who(aimed.box)
    const a = this.arsenal
    const reload = a.reloading ? Math.max(0.001, a.reloadProgress(now)) : 0
    const status = this.rules.status(now)
    if (this.shieldWas > 0 && status.shield <= 0 && armed) this.sound.play('shieldDown', 0.25)
    this.shieldWas = status.shield
    this.stage.pinOut = a.current === 'grenade' && a.charging
    this.stage.charge(a.chargeLevel(now), 1 - a.cooldown('fireball', now))
    if (a.charging && a.current === 'fireball') this.sound.fireLevel(0.25 + a.chargeLevel(now) * 0.6)
    this.stage.update(dt, { reload, empty: a.spec.magazine !== null && a.ammo() === 0, hidden: a.zoomed || !armed, shield: armed ? status.shield : 0, turn: this.motion.step() })

    this.hud.update({
      weapon: a.current,
      ammo: Object.fromEntries(WEAPON_ORDER.map((id) => [id, a.ammo(id)])) as Record<WeaponId, number>,
      reload,
      charge: a.chargeLevel(now),
      charging: a.charging,
      wait: Object.fromEntries(ATTACK_ORDER.map((id) => [id, a.cooldown(id, now)])) as Record<AttackId, number>,
      throwAt: a.current === 'grenade' && a.charging ? throwDistance(a.spec, a.chargeLevel(now)) : null,
      spreadPx: degToUnits(a.spreadDeg) * this.unitPx,
      aim: aimed?.zone ?? null,
      distance: aimed ? estimateDistance(aimed.box) : null,
      scoped: a.zoomed,
      target: aimed ? this.rules.state(target) : 'up',
      label: aimed ? this.rules.name(target) : '',
      armed,
      status,
    })

    const fps = this.frames.get(now)
    if (this.debugOn) {
      this.debug.extra = `Erkennung: ${this.detector.label}, Kamera: ${this.camera.info}, Schärfe: ${this.stage.pixelRatio.toFixed(2)}${this.detector.trouble ? `\nHinweis: ${this.detector.trouble}` : ''}`
      this.debug.frame(now, fps, this.detections.get(now), this.latency, people, aimed?.zone ?? null, aimed?.box ?? null)
      this.debug.draw(innerWidth, innerHeight, this.unitPx, people, this.crop, (id) => this.explain(id))
    }
    this.guardFps(now, fps)
  }

  /** Kamerabild füllt den Schirm, Zoom vergrößert nur den Ausschnitt */
  private layout(dt: number): void {
    const v = this.camera.video
    const goal = this.arsenal.zoomed ? this.arsenal.spec.zoom : 1
    this.zoom += (goal - this.zoom) * Math.min(1, dt * 18)
    if (Math.abs(goal - this.zoom) < 0.01) this.zoom = goal
    // Rückstoß und Explosionen erschüttern das Bild. Etwas größer zeichnen, damit kein Rand aufblitzt.
    const s = this.stage.shake
    const force = Math.max(Math.abs(s.x), Math.abs(s.y))
    v.style.transform =
      this.zoom === 1 && force < 0.0004 ? '' : `translate(${(s.x * innerHeight).toFixed(1)}px, ${(s.y * innerHeight).toFixed(1)}px) rotate(${s.r.toFixed(3)}deg) scale(${(this.zoom * (1 + force * 2.6)).toFixed(4)})`
    if (!v.videoWidth) return
    const cover = Math.max(innerWidth / v.videoWidth, innerHeight / v.videoHeight)
    this.unitPx = Math.max(v.videoWidth, v.videoHeight) * cover * this.zoom
    this.stage.unitPx = this.unitPx
  }

  private look(now: number): void {
    const v = this.camera.video
    if (v.readyState < 2 || v.paused) return
    if (this.onFlag && this.rules.armed) this.flagEye.look(v, now, this.onFlag)
    if (now - this.seenAt > SURROUND_MS) {
      this.seenAt = now
      this.stage.see(v)
    }
    const every = this.detector.blocking ? DETECT_BLOCKING_MS : DETECT_INTERVAL_MS
    if (!this.detector.ready || now - this.lastDetect < every) return
    // Taktung halten, statt nach jeder Verspätung neu zu zählen
    this.lastDetect = now - this.lastDetect < every * 2 ? this.lastDetect + every : now
    const crop = this.planner.next(this.tracker.people(now), this.arsenal.zoomed ? this.arsenal.spec.zoom : 1)
    const long = Math.max(v.videoWidth, v.videoHeight)
    const w = v.videoWidth / long
    const h = v.videoHeight / long
    this.detector
      .detect(v, crop, now)
      .then((d) => {
        if (!d || !this.running) return
        this.crop = d.crop
        const t = performance.now()
        this.latency += (t - d.time - this.latency) * 0.2
        this.detections.add(t)
        this.debug.detected()
        this.tracker.update(d, w, h)
        this.identify(d)
      })
      .catch((e) => console.warn('Erkennung:', e))
  }

  /** Farben der Kleidung lesen und merken, wer welche Person im Bild ist */
  private identify(d: Detection): void {
    const suspects = this.rules.suspects
    if (!suspects || !d.image || d.time - this.lookedAt < LOOK_MS) return
    this.lookedAt = d.time
    // Wer nah am Fadenkreuz ist, zuerst. Verdeckte Personen auslassen, sonst mischen sich die Farben.
    const all = this.tracker.people(d.time)
    const clear = all.filter((p) => !all.some((o) => o !== p && o.h > p.h && covers(o, p))).sort((a, b) => fromCenter(a) - fromCenter(b)).slice(0, 4)
    if (!clear.length) return
    this.reader.read(d.image, d.crop, clear).forEach((s, i) => s && this.identifier.observe(clear[i].id, s.view, suspects, this.rules.myTeam, d.time))
  }

  /** Spieler zu einer Person im Bild, null = nicht sicher */
  private who(box: PersonBox | number): string | null {
    if (!this.rules.suspects) return ANYONE
    return this.identifier.who(typeof box === 'number' ? box : box.id)
  }

  /** Für die Testanzeige: wie gut passt wer? */
  private explain(track: number): string {
    const s = this.rules.suspects && this.identifier.scores(track)
    if (!s) return ''
    return [...s].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, v]) => `${this.rules.name(id)} ${Math.round(v * 100)}`).join(', ')
  }

  private handleEvents(now: number, people: PersonBox[]): void {
    for (const e of this.arsenal.takeEvents()) {
      switch (e.type) {
        case 'shot':
          this.shoot(e.weapon, e.spreadDeg, people)
          break
        case 'dry':
          this.sound.play('dry', 0.6)
          break
        case 'reloadStart':
          this.sound.reload(e.weapon, e.ms)
          break
        case 'reloadCancel':
          this.sound.stopPending()
          break
        case 'switch':
          this.stage.select(e.weapon)
          this.sound.stopPending()
          this.sound.play('draw', 0.4)
          break
        case 'chargeStart':
          if (e.weapon === 'grenade') this.sound.play('pinPull', 0.7)
          break
        case 'chargeCancel':
          this.sound.fireLevel(0)
          break
        case 'shield':
          this.rules.raiseShield()
          this.stage.shieldUp()
          this.sound.play('shieldUp', 0.8)
          buzz(25)
          break
        case 'throw':
          this.cast(e.weapon as AttackId, e.charge, now, people)
          break
      }
    }
  }

  private cast(id: AttackId, charge: number, now: number, people: PersonBox[]): void {
    const spec = WEAPONS[id]
    const aimed = personAt(people, { x: 0, y: 0 }, degToUnits(2))
    this.sound.fireLevel(0)
    buzz(30)
    if (id === 'lightning') {
      const hits = resolveLightning(people, spec)
      this.stage.lightning(hits.map((h) => ({ p: h.point, distance: h.distance })))
      this.sound.play('zap', 1)
      this.rules.shot(hits.some((h) => this.counts(h)))
      this.applyAll(hits, id)
      return
    }
    this.rules.shot(false)
    if (spec.blast) {
      const distance = throwDistance(spec, charge)
      this.stage.throwGrenade(distance)
      this.sound.play('whoosh', 0.5)
      // Vorwarnung erst, wenn sie bei den Leuten liegt
      this.flying = { id, at: now + spec.blast.fuseMs, charge, warnAt: now + spec.blast.fuseMs * 0.5 }
      return
    }
    const distance = aimed ? Math.min(20, estimateDistance(aimed.box)) : 9
    const seconds = Math.max(id === 'ice' ? 0.2 : 0.3, distance / spec.flight!.speed)
    if (aimed) this.rules.warn(this.who(aimed.box), seconds * 1000, id)
    if (id === 'ice') {
      this.stage.throwIce(distance, seconds)
      this.sound.play('iceThrow', 0.9)
    } else {
      this.stage.throwFireball(distance, seconds, charge)
      this.sound.play('whoosh', 0.8)
    }
    this.flying = { id, at: now + seconds * 1000, charge, warnAt: Infinity }
  }

  private shoot(id: WeaponId, spreadDeg: number, people: PersonBox[]): void {
    const r = resolveShot(people, WEAPONS[id], spreadDeg)
    this.stage.shot(id, [...r.hits.map((h) => ({ p: h.point, hit: true, distance: h.distance })), ...r.misses.map((p) => ({ p, hit: false, distance: 7 }))], this.arsenal.zoomed)
    this.sound.shot(id)
    buzz(id === 'rifle' ? 14 : id === 'pistol' ? 22 : 45)
    this.rules.shot(r.hits.some((h) => this.counts(h)))
    for (const h of r.hits) this.applyHit(h, id)
  }

  /** Trifft jemanden, der als Ziel gilt (nicht das eigene Team, nicht unbekannt) */
  private counts(h: HitResult): boolean {
    const s = this.rules.state(this.who(h.targetId))
    return s !== 'mate' && s !== 'unknown'
  }

  /** Mehrere Treffer auf einmal. Dieselbe Person zählt nur einmal, auch wenn zwei im Bild sie sein könnten. */
  private applyAll(hits: HitResult[], weapon: WeaponId): void {
    const best = new Map<string | null, HitResult>()
    for (const h of hits) {
      const who = this.who(h.targetId)
      if (who !== null && (best.get(who)?.damage ?? 0) < h.damage) best.set(who, h)
    }
    for (const h of best.values()) this.applyHit(h, weapon)
  }

  private applyHit(h: HitResult, weapon: WeaponId): void {
    const result = this.rules.strike(this.who(h.targetId), h, weapon)
    if (result === 'nothing') return
    if (result === 'blocked') {
      this.number(h.point.x, h.point.y, 'Schild', 'block')
      this.sound.play('plate', 0.5)
      return
    }
    const killed = result === 'kill'
    this.number(h.point.x, h.point.y, h.damage, WEAPONS[weapon].freezeMs ? 'ice' : h.zone)
    this.hud.hit(h.zone, killed)
    this.sound.play(h.zone === 'head' ? 'head' : 'hit', 0.6, 0.03)
    if (killed) this.celebrate(h.zone === 'head' ? 'Kopftreffer' : 'Ausgeschaltet')
  }

  private updateFlying(now: number, people: PersonBox[]): void {
    const f = this.flying
    if (!f) return
    const spec = WEAPONS[f.id]
    const nade = this.stage.grenade
    if (now >= f.warnAt && nade) {
      f.warnAt = Infinity
      const near = new Set(resolveBlast(people, spec, nade.p, nade.distance).map((h) => this.who(h.targetId)))
      for (const who of near) this.rules.warn(who, f.at - now, f.id)
    }
    if (now < f.at) return
    this.flying = null
    if (spec.blast) {
      const at = nade ?? { p: { x: 0, y: 0 }, distance: throwDistance(spec, f.charge) }
      const hits = resolveBlast(people, spec, at.p, at.distance)
      this.stage.explode(at.distance, hits.length > 0, at.p)
      this.boom()
      if (hits.some((h) => this.counts(h))) this.rules.lateHit()
      this.applyAll(hits, f.id)
      return
    }
    const hit = resolveFlight(people, spec, f.charge)
    if (f.id === 'ice') {
      this.stage.shatter(hit?.distance ?? 9, hit !== null)
      this.sound.play('iceHit', 0.9)
    } else {
      this.stage.explode(hit?.distance ?? 9, hit !== null)
      this.boom()
    }
    if (!hit) return
    if (this.counts(hit)) this.rules.lateHit()
    this.applyHit(hit, f.id)
  }

  private boom(): void {
    this.sound.play('explosion', 1)
    buzz([60, 30, 40])
  }

  private updateTarget(now: number, people: PersonBox[]): void {
    const near = nearest(people)
    for (const e of this.rules.tick(now)) {
      if (e.type === 'kill') this.celebrate(e.text)
      else if (near) this.number(near.x + near.w / 2, near.y + near.h * 0.3, e.damage, 'burn')
    }
    const fire = nearest(people.filter((p) => this.rules.burning(this.who(p))))
    if (fire) this.stage.burnOn(fire)
    const visible = [...people].sort((a, b) => fromCenter(a) - fromCenter(b))
    visible.filter((p) => this.rules.frozen(this.who(p))).slice(0, 2).forEach((p, i) => this.stage.iceOn(i, p))
    visible.filter((p) => this.rules.shielded(this.who(p))).slice(0, 3).forEach((p, i) => this.stage.shieldOn(i, p))
  }

  /** Abschuss anzeigen (mit anderen erst, wenn der Getroffene ihn bestätigt). first = der erste dieser Runde */
  celebrate(reason: string, first = false, victim: string | null = null): void {
    const now = performance.now()
    const call = this.streak.kill(now, first)
    this.hud.announce(call?.text ?? reason, call ? reason : '', call?.level ?? 1)
    this.sound.play('kill', 0.5, 0)
    this.sound.play(`sting${(call?.level ?? 1) as 1 | 2 | 3 | 4}`, call ? 0.75 : 0.45, 0)
    buzz([40, 40, 80])
    const people = this.tracker.people(now)
    const near = nearest(this.rules.suspects ? people.filter((p) => this.who(p) === victim) : people)
    if (near) this.stage.down(near)
  }

  private number(x: number, y: number, amount: number | string, kind: Zone | 'burn' | 'ice' | 'block'): void {
    this.hud.damage(innerWidth / 2 + x * this.unitPx, innerHeight / 2 + y * this.unitPx, amount, kind)
  }

  /** Zu langsam? Dann Schritt für Schritt weniger scharf zeichnen. */
  private guardFps(now: number, fps: number): void {
    if (now - this.resumedAt < 3000) return
    if (fps >= 34) this.slowSince = 0
    else if (!this.slowSince) this.slowSince = now
    else if (now - this.slowSince > 2500) {
      this.stage.lowerQuality()
      this.slowSince = 0
    }
  }
}

function fromCenter(p: PersonBox): number {
  return Math.hypot(p.x + p.w / 2, p.y + p.h / 2)
}

/** Verdeckt a die Mitte von b? */
function covers(a: PersonBox, b: PersonBox): boolean {
  const x = b.x + b.w / 2
  const y = b.y + b.h * 0.4
  return x > a.x && x < a.x + a.w && y > a.y && y < a.y + a.h
}

function nearest(people: PersonBox[]): PersonBox | null {
  let best: PersonBox | null = null
  let dist = Infinity
  for (const p of people) {
    const d = fromCenter(p)
    if (d < dist) {
      dist = d
      best = p
    }
  }
  return best
}
