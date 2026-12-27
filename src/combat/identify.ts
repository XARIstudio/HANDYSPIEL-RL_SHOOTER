import { matchLook, type Look } from '../detect/look'

/** Ein Mitspieler, der im Bild auftauchen könnte (man selbst nicht) */
export interface Suspect {
  id: string
  /** null = jeder gegen jeden */
  team: number | null
  look: Look | null
  /** Gerade im Spiel, also nicht ausgeschaltet */
  up: boolean
}

/** Darunter ist es niemand von uns, z. B. ein Zuschauer */
export const MIN_SCORE = 0.68
/** So viel besser als der Zweite muss der Beste passen */
export const MARGIN = 0.1
/** Ab dieser Ähnlichkeit verwechselt das Handy zwei Spieler */
export const TWINS = 0.72
/** Gewicht einer neuen Messung */
const FRESH = 0.3
const FORGET_MS = 2500

interface Track {
  scores: Map<string, number>
  seen: number
  who: string | null
}

/** Sammelt über mehrere Bilder, wer die verfolgten Personen sind. Unsicher = niemand. */
export class Identifier {
  private tracks = new Map<number, Track>()

  observe(track: number, view: number[], suspects: Suspect[], myTeam: number | null, now: number): void {
    let t = this.tracks.get(track)
    if (!t) this.tracks.set(track, (t = { scores: new Map(), seen: now, who: null }))
    t.seen = now
    for (const s of suspects) {
      if (!s.look) continue
      const m = matchLook(view, s.look)
      const old = t.scores.get(s.id)
      t.scores.set(s.id, old === undefined ? m : old + (m - old) * FRESH)
    }
    t.who = decide(t.scores, suspects, myTeam, t.who)
    for (const [id, x] of this.tracks) if (now - x.seen > FORGET_MS) this.tracks.delete(id)
  }

  who(track: number): string | null {
    return this.tracks.get(track)?.who ?? null
  }

  scores(track: number): ReadonlyMap<string, number> | undefined {
    return this.tracks.get(track)?.scores
  }

  clear(): void {
    this.tracks.clear()
  }
}

/** before = bisherige Entscheidung, die bleibt bei Gleichstand bestehen */
export function decide(scores: ReadonlyMap<string, number>, suspects: Suspect[], myTeam: number | null, before: string | null): string | null {
  const list = suspects.filter((s) => scores.has(s.id)).map((s) => ({ s, v: scores.get(s.id)! + (s.id === before ? MARGIN * 0.35 : 0) })).sort((a, b) => b.v - a.v)
  const best = list[0]
  if (!best || best.v < MIN_SCORE) return null
  if (myTeam === null) return !list[1] || best.v - list[1].v >= MARGIN ? best.s.id : null

  // Teams: Erst muss klar sein, welches Team es ist
  const other = list.find((x) => x.s.team !== best.s.team)
  if (other && best.v - other.v < MARGIN) return null
  // Wer genau, ist im Team oft nicht zu sehen (gleiche Farbe). Dann nicht hin und her
  // springen, sonst verteilt sich der Schaden. Punkte bekommt so oder so das richtige Team.
  const close = list.filter((x) => x.s.team === best.s.team && best.v - x.v < MARGIN)
  return (close.find((x) => x.s.id === before && x.s.up) ?? close.find((x) => x.s.up) ?? best).s.id
}

/** Paare, die das Handy verwechseln würde. serious = Treffer zählen dann nicht. */
export function twins(list: { id: string; team: number | null; look: Look | null }[], compare: (a: Look, b: Look) => number): { a: string; b: string; serious: boolean }[] {
  const out: { a: string; b: string; serious: boolean }[] = []
  list.forEach((a, i) => {
    for (const b of list.slice(i + 1)) if (a.look && b.look && compare(a.look, b.look) > TWINS) out.push({ a: a.id, b: b.id, serious: a.team === null || a.team !== b.team })
  })
  return out
}
