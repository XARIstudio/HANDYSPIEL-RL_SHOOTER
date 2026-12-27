import './ui/style.css'
import { Sound, buzz } from './audio'
import { Camera, inAppBrowser } from './camera'
import { WEAPONS } from './combat/weapons'
import { MediaPipeDetector } from './detect/mediapipe'
import { FlagReader, StagedFlags } from './detect/flag'
import { MockDetector, staged, still } from './detect/mock'
import type { Detector } from './detect/types'
import { Game } from './game'
import { install, installed, setupApp } from './install'
import { Motion } from './motion'
import { PeerTransport } from './net/peer'
import { Session, type SessionEvent } from './net/session'
import { cleanName, WIN_CAPS } from './net/match'
import { newCode } from './net/transport'
import { Stage } from './render/stage'
import { TEAMS, Training, Versus } from './rules'
import { button, el } from './ui/dom'
import { flagsView } from './ui/flags'
import { RoomView, joinView, playerView, roomFromLink, scoreBoard, twinText } from './ui/room'
import { ScanView } from './ui/scan'

type Mode = { kind: 'solo' } | { kind: 'host' } | { kind: 'join'; code: string }

const params = new URLSearchParams(location.search)
const SAFE_KEY = 'rls-hinweis'
const ID_KEY = 'rls-id'
const NAME_KEY = 'rls-name'
const app = document.getElementById('app')!

const video = el('video')
video.playsInline = true
video.muted = true
video.setAttribute('playsinline', '')
const canvas = el('canvas', 'stage')
const screen = el('div', 'screen')
const rotate = el('div', 'rotate', '<div class="phone"></div><h2>Handy quer halten</h2><p>Dreht sich nichts? Dann die Ausrichtungssperre im Kontrollzentrum ausschalten.</p>')
app.append(video, canvas, screen, rotate)

const sound = new Sound()
const camera = new Camera(video)
const motion = new Motion()
let stage: Stage | null = null
let detector: Detector | null = null
let game: Game | null = null
let playing = false
const training = new Training()
/** Wer mich zuletzt erwischt hat */
let killer = ''
let mode: Mode = { kind: 'solo' }
let room: { session: Session; view: RoomView; trouble: string | null; timer: number; beeped: number } | null = null
let scan: ScanView | null = null
let debugWanted = params.has('debug') && params.get('debug') !== '0'
const portrait = matchMedia('(orientation: portrait)')

function show(cls: string, ...content: (Node | string)[]): void {
  stopScan()
  screen.className = `screen ${cls}`
  screen.replaceChildren(...content)
  screen.hidden = false
}

function start(): void {
  playing = false
  document.body.classList.remove('playing')
  const left = el('div', 'intro', '<h1>Real-Life-<br>Shooter</h1><p>Lasertag mit dem Handy. Die Kamera zeigt die echte Welt, das Handy ist die Waffe.</p>')
  if (inAppBrowser()) left.append(el('p', 'warn', 'Du bist in einem App-Browser. Öffne den Link in Safari oder Chrome, sonst geht die Kamera nicht.'))
  const right = el('div', 'menu')
  const invited = roomFromLink()
  if (invited) right.append(button('primary', `Raum ${invited} beitreten`, () => begin({ kind: 'join', code: invited })))
  right.append(
    button(invited ? '' : 'primary', 'Raum erstellen', () => begin({ kind: 'host' })),
    button('', invited ? 'Anderen Code eingeben' : 'Beitreten', () => show('dim', joinView((code) => begin({ kind: 'join', code }), start))),
  )
  const pair = el('div', 'row')
  pair.append(button('', 'Solo testen', () => begin({ kind: 'solo' })), button('', 'Flagge zeigen', () => flagsView(show, start)))
  right.append(pair)
  if (!installed()) {
    right.append(
      button('', 'Als App installieren', async () => {
        if (!(await install())) show('dim', installHelp())
      }),
    )
  }
  const dbg = el('label', 'check', '<input type="checkbox"> Testanzeige mit Messung')
  const box = dbg.querySelector('input')!
  box.checked = debugWanted
  box.addEventListener('change', () => (debugWanted = box.checked))
  right.append(dbg)
  show('start', left, right)
}

function installHelp(): HTMLElement {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent)
  const steps = ios
    ? '<li>Unten oder oben im Browser auf „Teilen“ tippen (Kästchen mit Pfeil).</li><li>„Zum Home-Bildschirm“ wählen.</li><li>Das Spiel über das neue Symbol starten.</li>'
    : '<li>Oben rechts auf die drei Punkte tippen.</li><li>„App installieren“ oder „Zum Startbildschirm hinzufügen“ wählen.</li><li>Das Spiel über das neue Symbol starten.</li>'
  const card = el('div', 'card', `<h2>Als App installieren</h2><ol>${steps}</ol><p>Dann läuft es im Vollbild, ohne Leisten vom Browser.</p>`)
  card.append(button('primary', 'Zurück', start))
  return card
}

function begin(m: Mode): void {
  mode = m
  let seen = false
  try {
    seen = localStorage.getItem(SAFE_KEY) === '1'
  } catch {
    // privater Modus
  }
  if (seen) return void launch()
  const card = el(
    'div',
    'card',
    `<h2>Bevor es losgeht</h2>
     <ul>
       <li>Nur mit Leuten spielen, die mitmachen.</li>
       <li>Nicht an Straßen, Treppen oder am Wasser.</li>
       <li>Die Umgebung im Blick behalten, nicht nur den Bildschirm.</li>
       <li>Keine Waffenattrappen dazu nehmen.</li>
       <li>Es gibt helle Lichteffekte. Bei empfindlichen Augen lieber lassen.</li>
     </ul>
     <p>Kamerabilder bleiben auf deinem Handy.</p>`,
  )
  card.append(
    button('primary', 'Verstanden, Kamera starten', () => {
      try {
        localStorage.setItem(SAFE_KEY, '1')
      } catch {
        // privater Modus
      }
      void launch()
    }),
  )
  show('dim', card)
}

async function launch(): Promise<void> {
  // Ton und Vollbild gehen nur direkt nach dem Tippen
  sound.unlock()
  // Das iPhone zeigt nur eine Frage auf einmal: erst Bewegungssensor, dann Kamera
  const asked = Promise.race([motion.start(), new Promise((ok) => setTimeout(ok, 8000))])
  void goFullscreen()

  const bar = el('span')
  const text = el('p', '', 'Kamera wird gestartet …')
  const card = el('div', 'card loading')
  const track = el('div', 'progress')
  track.append(bar)
  card.append(el('h2', '', 'Lädt'), track, text)
  show('dim', card)

  try {
    await asked
    await camera.start()
    // Waffen (etwa 8 MB) und Erkennung laden gleichzeitig
    const part = { stage: stage ? 1 : 0, ki: detector ? 1 : 0 }
    const report = () => (bar.style.width = `${Math.round((part.stage * 0.35 + part.ki * 0.65) * 100)}%`)
    void sound.fetch().catch(() => {})
    const stageReady = stage ?? Stage.create(canvas, (f) => ((part.stage = f), report()))
    if (stageReady instanceof Promise) stageReady.catch(() => {})
    if (!detector) {
      const d = params.has('mock') ? new MockDetector({ still, test: staged }[params.get('mock')!]) : new MediaPipeDetector(params.get('ki'))
      text.textContent = 'Waffen und Personenerkennung werden geladen (beim ersten Mal etwa 25 MB) …'
      await d.init((f) => {
        part.ki = f
        report()
        if (f >= 1) text.textContent = 'Personenerkennung startet …'
      })
      detector = d
    }
    stage = await stageReady
    text.textContent = 'Gleich geht es los …'
    await nextPaint()
    await sound.prepare()
    fit()
    if (!game) {
      stage.warmUp()
      game = new Game(camera, stage, detector, sound, motion, params.get('mock') === 'test' ? new StagedFlags() : new FlagReader(), training, pause)
      app.insertBefore(game.debug.canvas, screen)
      app.insertBefore(game.hud.root, screen)
      app.insertBefore(game.debug.root, screen)
    }
    game.setDebug(debugWanted)
    game.hud.middle('')
    if (mode.kind === 'solo') {
      game.rules = training
      game.onFlag = null
      play()
    } else openRoom()
  } catch (e) {
    console.error(e)
    camera.stop()
    fail(e instanceof Error ? e.message : String(e))
  }
}

function play(): void {
  stopScan()
  playing = true
  screen.hidden = true
  document.body.classList.add('playing')
  sound.unlock()
  if (!portrait.matches && document.visibilityState === 'visible') game?.resume()
}

function pause(): void {
  playing = false
  game?.pause()
  const card = el('div', 'card', room ? '<h2>Menü</h2><p>Die Runde läuft weiter, du kannst getroffen werden.</p>' : '<h2>Pause</h2>')
  card.append(
    button('primary', 'Weiter', play),
    button('', game?.debugEnabled ? 'Testanzeige ausschalten' : 'Testanzeige einschalten', () => {
      debugWanted = !debugWanted
      game?.setDebug(debugWanted)
      play()
    }),
  )
  if (room) card.append(button('', 'Runde verlassen', leaveRoom))
  else
    card.append(
      button('', 'Zähler zurücksetzen', () => {
        training.reset()
        play()
      }),
      button('', 'Beenden', () => {
        camera.stop()
        start()
      }),
    )
  show('dim', card)
}

// ---------- Raum ----------

/** Bleibt beim Neuladen gleich, damit man in die laufende Runde zurückkommt */
function playerId(): string {
  const fresh = crypto.randomUUID()
  try {
    const old = sessionStorage.getItem(ID_KEY)
    if (old) return old
    sessionStorage.setItem(ID_KEY, fresh)
  } catch {
    // privater Modus
  }
  return fresh
}

function myName(name?: string): string {
  try {
    if (name) localStorage.setItem(NAME_KEY, name)
    return localStorage.getItem(NAME_KEY) ?? ''
  } catch {
    return '' // privater Modus
  }
}

function openRoom(): void {
  if (mode.kind === 'solo' || !game) return
  closeRoom()
  const host = mode.kind === 'host'
  const code = mode.kind === 'join' ? mode.code : newCode()
  // Code zufällig schon vergeben: einfach mit einem neuen nochmal
  const net = new PeerTransport(host, code, openRoom)
  const session = new Session(playerId(), net, undefined, myName())
  const r = { session, view: new RoomView(session, code, { leave: leaveRoom, pick: pickPlayer, flags: () => flagsView(show, showRoom) }), trouble: null as string | null, timer: 0, beeped: 0 }
  net.onTrouble = (t) => (r.trouble = t)
  room = r
  game.rules = new Versus(session)
  if (!host) history.replaceState(null, '', `#raum=${code}`)
  r.timer = window.setInterval(roomTick, 100)
  showRoom()
}

function closeRoom(): void {
  if (!room) return
  clearInterval(room.timer)
  room.session.leave()
  room = null
  game?.hud.middle('')
}

function leaveRoom(): void {
  closeRoom()
  game?.pause()
  camera.stop()
  history.replaceState(null, '', location.pathname + location.search)
  start()
}

function showRoom(): void {
  if (!room) return
  playing = false
  game?.pause()
  document.body.classList.remove('playing')
  room.view.update(room.trouble)
  show('dim', room.view.root)
}

function pickPlayer(id: string): void {
  if (!room) return
  const s = room.session
  show('dim', playerView(s, id, {
    back: showRoom,
    scan: () => startScan(id),
    rename: (name) => {
      const clean = cleanName(name)
      if (clean) s.rename(myName(clean) || clean)
      showRoom()
    },
  }))
}

/** Kleidung eines Mitspielers aufnehmen, danach gleich den Nächsten anbieten */
function startScan(id: string): void {
  if (!room || !detector) return
  const { session: s, view } = room
  if (s.self?.ready) s.setReady(false)
  const v = new ScanView(video, detector, s.nameOf(id), {
    close: showRoom,
    done: (look) => {
      s.setLook(id, look)
      // Beim Gast kommt die Bestätigung erst mit der nächsten Nachricht
      s.looks.set(id, look)
      sound.play('go', 0.6, 0)
      buzz([40, 40, 40])
      const pair = view.lookalikes().find((t) => t.a === id || t.b === id)
      const next = s.players.find((p) => p.id !== s.me && p.id !== id && !p.look)
      return { warn: pair ? twinText(s, pair) : '', next: next ? { name: next.name, go: () => startScan(next.id) } : null }
    },
  })
  show('scanning', v.root)
  document.body.classList.add('scanning')
  scan = v
}

function stopScan(): void {
  scan?.stop()
  scan = null
  document.body.classList.remove('scanning')
}

function roomTick(): void {
  const r = room
  if (!r || !game) return
  r.session.tick()
  for (const e of r.session.takeEvents()) {
    roomEvent(e)
    if (room !== r) return
  }
  const s = r.session
  if (s.phase === 'lobby' || s.phase === 'results') return r.view.update(r.trouble)

  const left = Math.ceil(s.left() / 1000)
  const now = performance.now()
  if (s.paused) game.hud.middle('Verbindung weg', `${!s.connected && s.players.length > 2 ? 'Die anderen spielen weiter' : 'Runde steht'}. Warte noch ${Math.ceil(s.waitLeft() / 1000)} s …`)
  else if (s.phase === 'countdown') {
    game.hud.middle(String(left), 'Verteilt euch')
    if (left <= 5 && r.beeped !== left) sound.play('beep', 0.5, 0)
    r.beeped = left
  } else if (!s.life.alive) game.hud.middle('Ausgeschaltet', `${killer && s.standings.length > 2 ? `Von ${s.nameOf(killer)}. ` : ''}Wieder dabei in ${Math.max(1, Math.ceil((s.life.respawnAt - now) / 1000))} s`, 'dead')
  else game.hud.middle('')
}

function roomEvent(e: SessionEvent): void {
  if (!game || !room) return
  const hud = game.hud
  switch (e.type) {
    case 'phase':
      if (e.phase === 'countdown') {
        game.refill()
        play()
      } else if (e.phase === 'running') {
        // Nach dem Neuladen kommt man direkt hier an
        if (e.from !== 'countdown') play()
        game.newRound()
        {
          const s = room.session
          game.onFlag = s.mode === 'ctf' ? sawFlag : null
          if (s.mode === 'ctf' && s.self) hud.say(`Los! Holt die Flagge von Team ${TEAMS[1 - s.self.team]}`, 3000)
          else hud.say('Los!')
        }
        sound.play('go', 0.6, 0)
      } else {
        if (e.phase === 'results') sound.play('end', 0.6, 0)
        hud.middle('')
        showRoom()
      }
      break
    case 'hurt':
      hud.hurt(e.damage, e.burn)
      sound.play('hurt', e.burn ? 0.4 : 0.9)
      buzz(e.burn ? 25 : 70)
      break
    case 'died':
      game.died()
      killer = e.by
      sound.play('died', 0.9, 0)
      buzz([120, 60, 200])
      break
    case 'respawned':
      game.refill()
      hud.say('Wieder dabei')
      sound.play('back', 0.6, 0)
      break
    case 'killed':
      {
        const s = room.session
        const first = s.players.every((p) => p.id === s.me || p.kills === 0)
        game.celebrate(s.standings.length > 2 ? `${s.nameOf(e.victim)} ausgeschaltet` : 'Ausgeschaltet', first, e.victim)
      }
      break
    case 'feed':
      hud.news(`${room.session.nameOf(e.by)} hat ${room.session.nameOf(e.victim)} erwischt`)
      break
    case 'incoming':
      hud.say(`${WEAPONS[e.weapon].name}! Weg da!`, Math.max(700, e.ms))
      sound.play(e.weapon === 'grenade' ? 'clink' : 'whoosh', 0.9)
      break
    case 'frozen':
      hud.say('Eingefroren!', e.ms)
      game.freeze(e.ms)
      break
    case 'blocked':
      game.blocked(e.broken)
      break
    case 'flag':
      flagNews(e, room.session)
      break
    case 'joined':
      room.trouble = null
      sound.play('back', 0.5, 0)
      break
    case 'left':
      room.trouble = `${e.name} hat den Raum verlassen.`
      hud.news(room.trouble)
      break
    case 'over':
      roomOver(e.reason, room.session)
      break
  }
}

let flagHint = 0
/** Die Kamera sieht eine Flagge */
function sawFlag(team: number): void {
  if (!room || !game) return
  const s = room.session
  if (s.touchFlag(team) !== 'taken' || performance.now() - flagHint < 3000) return
  flagHint = performance.now()
  game.hud.say(`${s.nameOf(s.flags[team]!)} hat sie schon`)
}

function flagNews(e: Extract<SessionEvent, { type: 'flag' }>, s: Session): void {
  const me = s.self
  if (!me || !game) return
  const mine = e.who === s.me
  const ours = e.team === me.team
  const name = s.nameOf(e.who)
  if (e.what === 'taken') {
    // Wer sie gerade hat, steht dauerhaft oben
    game.hud.say(mine ? 'Flagge geholt!' : ours ? 'Eure Flagge ist weg!' : `${name} hat ihre Flagge!`, 2200)
    sound.play(ours ? 'flagLost' : 'flagTaken', 0.8, 0)
  } else if (e.what === 'scored') {
    const left = WIN_CAPS - s.caps[1 - e.team]
    game.hud.announce(ours ? 'Punkt für die anderen' : 'Punkt für euch!', `${mine ? 'Du hast' : `${name} hat`} die Flagge gebracht${left > 0 ? `, noch ${left}` : ''}`, ours ? 1 : 3)
    sound.play(ours ? 'flagLost' : 'flagScore', 0.9, 0)
  } else {
    game.hud.say(mine ? 'Flagge verloren' : ours ? 'Eure Flagge ist wieder da' : 'Ihre Flagge ist wieder bei ihnen', 2200)
    sound.play(ours ? 'flagTaken' : 'flagLost', 0.5, 0)
  }
  buzz(mine ? [40, 40, 90] : 40)
}

function roomOver(reason: Extract<SessionEvent, { type: 'over' }>['reason'], s: Session): void {
  const text = {
    full: 'Der Raum ist voll, mehr als 6 Leute gehen nicht.',
    busy: 'Die Runde läuft schon. Danach kannst du mitspielen.',
    version: 'Ihr habt verschiedene Versionen. Ladet alle die Seite neu.',
    hostLeft: 'Der Host hat den Raum geschlossen.',
    lost: 'Die Verbindung kam nicht zurück.',
  }[reason]
  closeRoom()
  playing = false
  game?.pause()
  document.body.classList.remove('playing')
  const card = el('div', 'card', `<h2>Raum geschlossen</h2><p>${text}</p>`)
  if (s.standings.length) card.append(scoreBoard(s))
  const again = reason === 'lost' || reason === 'busy'
  if (again) card.append(button('primary', 'Nochmal verbinden', openRoom))
  card.append(button(again ? '' : 'primary', 'Zum Start', leaveRoom))
  show('dim', card)
}

function fail(message: string): void {
  playing = false
  closeRoom()
  game?.pause()
  const card = el('div', 'card', '<h2>Das hat nicht geklappt</h2>')
  const p = el('p')
  p.textContent = message
  card.append(p, button('primary', 'Nochmal versuchen', () => void launch()), button('', 'Zurück', start))
  show('dim', card)
}

/** Android: Vollbild und quer festhalten. Das iPhone kann beides nur als Home-Bildschirm-App. */
async function goFullscreen(): Promise<void> {
  try {
    if (!document.fullscreenElement && matchMedia('(pointer: coarse)').matches) await document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })
    await (window.screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape')
  } catch {
    // dann ohne
  }
}

function fit(): void {
  stage?.resize(innerWidth, innerHeight)
}

function nextPaint(): Promise<void> {
  return new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)))
}

function wake(): void {
  if (!playing) return
  if (document.visibilityState === 'visible' && !portrait.matches) {
    sound.unlock()
    game?.resume()
  } else game?.pause()
}

camera.onLost = fail
window.addEventListener('resize', fit)
// Das iPhone hält den Ton nach einem Anruf oder App-Wechsel an, bis man tippt
window.addEventListener('pointerdown', () => sound.ready && sound.unlock())
document.addEventListener('visibilitychange', wake)
portrait.addEventListener('change', wake)
// iPhone: Zoomen mit zwei Fingern verhindern
document.addEventListener('gesturestart', (e) => e.preventDefault())

setupApp(() => !playing && !screen.hidden && screen.classList.contains('start') && start())
start()
