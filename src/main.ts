import './ui/style.css'
import { Sound } from './audio'
import { Camera, inAppBrowser } from './camera'
import { MediaPipeDetector } from './detect/mediapipe'
import { MockDetector } from './detect/mock'
import type { Detector } from './detect/types'
import { Game } from './game'
import { Stage } from './render/stage'
import { button, el } from './ui/dom'

const params = new URLSearchParams(location.search)
const SAFE_KEY = 'rls-hinweis'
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
let stage: Stage | null = null
let detector: Detector | null = null
let game: Game | null = null
let playing = false
let debugWanted = params.has('debug') && params.get('debug') !== '0'
const portrait = matchMedia('(orientation: portrait)')

function show(cls: string, ...content: (Node | string)[]): void {
  screen.className = `screen ${cls}`
  screen.replaceChildren(...content)
  screen.hidden = false
}

function start(): void {
  playing = false
  const left = el('div', 'intro', '<h1>Real-Life-<br>Shooter</h1><p>Lasertag mit dem Handy. Die Kamera zeigt die echte Welt, das Handy ist die Waffe.</p>')
  if (inAppBrowser()) left.append(el('p', 'warn', 'Du bist in einem App-Browser. Öffne den Link in Safari oder Chrome, sonst geht die Kamera nicht.'))
  const right = el('div', 'menu')
  right.append(button('primary', 'Solo testen', begin))
  for (const t of ['Raum erstellen', 'Beitreten']) {
    const b = button('', `${t}<small>kommt in Etappe 2</small>`, () => {})
    b.disabled = true
    right.append(b)
  }
  const dbg = el('label', 'check', '<input type="checkbox"> Testanzeige mit Messung')
  const box = dbg.querySelector('input')!
  box.checked = debugWanted
  box.addEventListener('change', () => (debugWanted = box.checked))
  right.append(dbg)
  show('start', left, right)
}

function begin(): void {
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
  void goFullscreen()

  const bar = el('span')
  const text = el('p', '', 'Kamera wird gestartet …')
  const card = el('div', 'card loading')
  const track = el('div', 'progress')
  track.append(bar)
  card.append(el('h2', '', 'Lädt'), track, text)
  show('dim', card)

  try {
    await camera.start()
    stage ??= new Stage(canvas)
    if (!detector) {
      const d = params.has('mock') ? new MockDetector() : new MediaPipeDetector(params.get('ki'))
      text.textContent = 'Personenerkennung wird geladen (beim ersten Mal etwa 17 MB) …'
      await d.init((f) => {
        bar.style.width = `${Math.round(f * 100)}%`
        if (f >= 1) text.textContent = 'Personenerkennung startet …'
      })
      detector = d
    }
    text.textContent = 'Gleich geht es los …'
    await nextPaint()
    sound.prepare()
    fit()
    if (!game) {
      stage.warmUp()
      game = new Game(camera, stage, detector, sound, pause)
      app.insertBefore(game.debug.canvas, screen)
      app.insertBefore(game.hud.root, screen)
      app.insertBefore(game.debug.root, screen)
    }
    game.setDebug(debugWanted)
    play()
  } catch (e) {
    console.error(e)
    camera.stop()
    fail(e instanceof Error ? e.message : String(e))
  }
}

function play(): void {
  playing = true
  screen.hidden = true
  document.body.classList.add('playing')
  sound.unlock()
  if (!portrait.matches && document.visibilityState === 'visible') game?.resume()
}

function pause(): void {
  playing = false
  game?.pause()
  const card = el('div', 'card', '<h2>Pause</h2>')
  card.append(
    button('primary', 'Weiter', play),
    button('', game?.debugEnabled ? 'Testanzeige ausschalten' : 'Testanzeige einschalten', () => {
      debugWanted = !debugWanted
      game?.setDebug(debugWanted)
      play()
    }),
    button('', 'Zähler zurücksetzen', () => {
      game?.resetScore()
      play()
    }),
    button('', 'Beenden', () => {
      camera.stop()
      document.body.classList.remove('playing')
      start()
    }),
  )
  show('dim', card)
}

function fail(message: string): void {
  playing = false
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
document.addEventListener('visibilitychange', wake)
portrait.addEventListener('change', wake)
// iPhone: Zoomen mit zwei Fingern verhindern
document.addEventListener('gesturestart', (e) => e.preventDefault())

start()
