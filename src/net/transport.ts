/**
 * Verbindung zwischen den Handys. Gäste sprechen immer mit dem Host.
 * Austauschbar: PeerJS im Spiel, MockNet in den Tests.
 */
export interface Transport {
  readonly isHost: boolean
  onUp: (link: string) => void
  onDown: (link: string) => void
  onMessage: (link: string, data: unknown) => void
  /** Hinweis für die Anzeige, null = alles gut */
  onTrouble: (text: string | null) => void
  send(link: string, data: unknown): void
  drop(link: string): void
  /** Gast: (nochmal) mit dem Host verbinden */
  connect(): void
  close(): void
}

/** Ohne I, L, O, 0 und 1, die man beim Vorlesen verwechselt */
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const CODE_LENGTH = 5

export function newCode(): string {
  const r = crypto.getRandomValues(new Uint32Array(CODE_LENGTH))
  return Array.from(r, (v) => LETTERS[v % LETTERS.length]).join('')
}

/** Macht aus einer Eingabe einen Code, null = ungültig */
export function cleanCode(text: string | null): string | null {
  const c = (text ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  return c.length === CODE_LENGTH && [...c].every((x) => LETTERS.includes(x)) ? c : null
}
