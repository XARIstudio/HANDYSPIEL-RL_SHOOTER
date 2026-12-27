import type { Zone } from '../combat/hit'
import { WEAPONS, type WeaponId } from '../combat/weapons'
import { readLook, type Look } from '../detect/look'

/** Ändert sich das Format, hochzählen: Alte und neue Seiten spielen dann nicht zusammen. */
export const PROTOCOL = 3

export type Phase = 'lobby' | 'countdown' | 'running' | 'results'

/** ffa = jeder gegen jeden, ctf = zwei Teams holen sich gegenseitig die Flagge */
export type Mode = 'ffa' | 'teams' | 'ctf'

export const hasTeams = (m: Mode): boolean => m !== 'ffa'

export interface PlayerInfo {
  id: string
  name: string
  team: number
  /** Wie oft gescannt, 0 = noch nie */
  look: number
  /** War in der letzten Runde dabei */
  played: boolean
  ready: boolean
  online: boolean
  kills: number
  deaths: number
  shots: number
  hits: number
  /** Flaggen ins eigene Lager gebracht */
  caps: number
}

export interface Snapshot {
  phase: Phase
  mode: Mode
  /** Restliche ms im Countdown bzw. in der Runde */
  left: number
  minutes: number
  round: number
  paused: boolean
  /** Abschüsse je Team, auch von Leuten, die schon weg sind */
  teams: [number, number]
  /** Eroberte Flaggen je Team */
  caps: [number, number]
  /** Wer die Flagge von Team A bzw. B gerade trägt, null = sie ist zu Hause */
  flags: [string | null, string | null]
  players: PlayerInfo[]
}

/** Im Kanal laufen nur diese Spieldaten, nie Kamerabilder. */
export type Message =
  | { t: 'hello'; v: number; id: string; name: string }
  | { t: 'refuse'; why: 'full' | 'version' | 'busy' }
  | { t: 'name'; id: string; name: string }
  | { t: 'team'; id: string; team: number }
  /** Farben der Kleidung von Spieler id, gescannt von irgendwem im Raum */
  | { t: 'look'; id: string; look: Look }
  | { t: 'snap'; s: Snapshot }
  | { t: 'ready'; id: string; ready: boolean }
  | { t: 'beat'; id: string; hp: number; alive: boolean; safe: boolean; shield: boolean; frozen: boolean; shots: number; hits: number; round: number }
  | { t: 'hit'; to: string; id: string; by: string; weapon: WeaponId; zone: Zone; damage: number }
  | { t: 'incoming'; to: string; ms: number; weapon: WeaponId }
  /** Spieler id hat die Flagge von team vor der Kamera */
  | { t: 'flag'; id: string; team: number; round: number }
  | { t: 'death'; to: string; id: string; by: string; victim: string; weapon: WeaponId; round: number }
  | { t: 'leave'; id: string }

const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 40
const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null)
const str = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 40) : '')
const isWeapon = (v: unknown): v is WeaponId => typeof v === 'string' && Object.hasOwn(WEAPONS, v)
const PHASES: unknown[] = ['lobby', 'countdown', 'running', 'results'] satisfies Phase[]

/** Prüft, was vom anderen Handy kommt. Unbekanntes oder Kaputtes wird null. */
export function readMessage(raw: unknown): Message | null {
  if (typeof raw !== 'object' || raw === null) return null
  const m = raw as Record<string, unknown>
  switch (m.t) {
    case 'hello':
      return isId(m.id) && typeof m.v === 'number' ? { t: 'hello', v: m.v, id: m.id, name: str(m.name) } : null
    case 'refuse':
      return { t: 'refuse', why: m.why === 'full' || m.why === 'busy' ? m.why : 'version' }
    case 'name':
      return isId(m.id) ? { t: 'name', id: m.id, name: str(m.name) } : null
    case 'team':
      return isId(m.id) && (m.team === 0 || m.team === 1) ? { t: 'team', id: m.id, team: m.team } : null
    case 'look': {
      const look = readLook(m.look)
      return isId(m.id) && look ? { t: 'look', id: m.id, look } : null
    }
    case 'ready':
      return isId(m.id) ? { t: 'ready', id: m.id, ready: m.ready === true } : null
    case 'leave':
      return isId(m.id) ? { t: 'leave', id: m.id } : null
    case 'beat': {
      const hp = num(m.hp, 0, 100)
      const shots = num(m.shots, 0, 1e5)
      const hits = num(m.hits, 0, 1e5)
      const round = num(m.round, 0, 1e5)
      if (!isId(m.id) || hp === null || shots === null || hits === null || round === null) return null
      return { t: 'beat', id: m.id, hp, alive: m.alive === true, safe: m.safe === true, shield: m.shield === true, frozen: m.frozen === true, shots, hits, round }
    }
    case 'hit': {
      const damage = num(m.damage, 0, 200)
      if (!isId(m.to) || !isId(m.id) || !isId(m.by) || !isWeapon(m.weapon) || damage === null) return null
      return { t: 'hit', to: m.to, id: m.id, by: m.by, weapon: m.weapon, zone: m.zone === 'head' ? 'head' : 'body', damage: Math.round(damage) }
    }
    case 'incoming': {
      const ms = num(m.ms, 0, 5000)
      return isId(m.to) && ms !== null && isWeapon(m.weapon) ? { t: 'incoming', to: m.to, ms, weapon: m.weapon } : null
    }
    case 'flag': {
      const round = num(m.round, 0, 1e5)
      return isId(m.id) && (m.team === 0 || m.team === 1) && round !== null ? { t: 'flag', id: m.id, team: m.team, round } : null
    }
    case 'death': {
      const round = num(m.round, 0, 1e5)
      if (!isId(m.to) || !isId(m.id) || !isId(m.by) || !isId(m.victim) || !isWeapon(m.weapon) || round === null) return null
      return { t: 'death', to: m.to, id: m.id, by: m.by, victim: m.victim, weapon: m.weapon, round }
    }
    case 'snap': {
      const s = readSnapshot(m.s)
      return s && { t: 'snap', s }
    }
  }
  return null
}

function readSnapshot(raw: unknown): Snapshot | null {
  if (typeof raw !== 'object' || raw === null) return null
  const s = raw as Record<string, unknown>
  const left = num(s.left, 0, 36e5)
  const minutes = num(s.minutes, 0, 60)
  const round = num(s.round, 0, 1e5)
  if (!PHASES.includes(s.phase) || left === null || minutes === null || round === null || !Array.isArray(s.players)) return null
  const players: PlayerInfo[] = []
  for (const p of s.players.slice(0, 12) as Record<string, unknown>[]) {
    if (typeof p !== 'object' || p === null || !isId(p.id)) return null
    const n = (v: unknown) => num(v, 0, 1e5) ?? 0
    players.push({ id: p.id, name: str(p.name), team: p.team === 1 ? 1 : 0, look: n(p.look), played: p.played === true, ready: p.ready === true, online: p.online === true, kills: n(p.kills), deaths: n(p.deaths), shots: n(p.shots), hits: n(p.hits), caps: n(p.caps) })
  }
  const pair = (v: unknown): [number, number] => (Array.isArray(v) ? [num(v[0], 0, 1e5) ?? 0, num(v[1], 0, 1e5) ?? 0] : [0, 0])
  const flags = Array.isArray(s.flags) ? s.flags : []
  const holder = (v: unknown) => (isId(v) ? v : null)
  return { phase: s.phase as Phase, mode: s.mode === 'teams' || s.mode === 'ctf' ? s.mode : 'ffa', left, minutes, round, paused: s.paused === true, teams: pair(s.teams), caps: pair(s.caps), flags: [holder(flags[0]), holder(flags[1])], players }
}
