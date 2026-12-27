/** Alle Waffenwerte an einer Stelle. Zum Anpassen reicht diese Datei. */

export type GunId = 'pistol' | 'rifle' | 'shotgun' | 'sniper'
export type AttackId = 'fireball' | 'lightning' | 'ice' | 'grenade' | 'shield'
export type WeaponId = GunId | AttackId

export interface WeaponSpec {
  id: WeaponId
  name: string
  /** Schaden pro Kugel bzw. pro Schrotkorn */
  damage: number
  pellets: number
  /** Abstand zwischen zwei Schüssen in ms */
  intervalMs: number
  /** true = Dauerfeuer beim Halten */
  auto: boolean
  /** Magazingröße, null = kein Magazin */
  magazine: number | null
  reloadMs: number
  /** Streuung als Radius in Grad */
  spreadDeg: number
  /** Zusätzliche Streuung pro Schuss beim Halten, bis zum Maximum */
  spreadPerShotDeg: number
  spreadMaxDeg: number
  /** Digitaler Zoom, 1 = keiner */
  zoom: number
  zoomSpreadDeg: number
  headMultiplier: number
  /** Voller Schaden bis near Meter, danach linear runter auf min bei far Metern */
  falloff: { near: number; far: number; min: number } | null
  /** Attacken: halten zum Aufladen, loslassen zum Werfen. chargeMs 0 = sofort beim Drücken. null = normale Waffe */
  cast: { chargeMs: number; minChargeMs: number } | null
  /** Fliegende Attacken: Tempo in m/s und Kulanz beim Zielen */
  flight: { speed: number; radiusDeg: number } | null
  burn: { damage: number; ticks: number; tickMs: number } | null
  /** Waffe des Getroffenen friert so lange ein */
  freezeMs: number
  /** Springt auf weitere Personen über: wie viele, wie weit (m), wie viel Schaden davon bleibt */
  chain: { jumps: number; meters: number; keep: number; radiusDeg: number; range: number } | null
  /** Wurfweite je nach Aufladen, Zeit bis zum Knall, Umkreis und Schaden am Rand (Anteil) */
  blast: { near: number; far: number; fuseMs: number; meters: number; edge: number } | null
  /** Hält so viel Schaden aus, höchstens so lange */
  shield: { absorb: number; ms: number } | null
}

const base = {
  pellets: 1,
  auto: false,
  spreadPerShotDeg: 0,
  spreadMaxDeg: 0,
  zoom: 1,
  zoomSpreadDeg: 0,
  headMultiplier: 2,
  falloff: null,
  cast: null,
  flight: null,
  burn: null,
  freezeMs: 0,
  chain: null,
  blast: null,
  shield: null,
}

const attack = { ...base, magazine: null, reloadMs: 0, spreadDeg: 0, headMultiplier: 1 }

export const WEAPONS: Record<WeaponId, WeaponSpec> = {
  pistol: {
    ...base,
    id: 'pistol',
    name: 'Pistole',
    damage: 20,
    intervalMs: 250,
    magazine: 12,
    reloadMs: 1400,
    spreadDeg: 0.15,
  },
  rifle: {
    ...base,
    id: 'rifle',
    name: 'Sturmgewehr',
    damage: 9,
    intervalMs: 1000 / 9,
    auto: true,
    magazine: 30,
    reloadMs: 2200,
    spreadDeg: 0.3,
    spreadPerShotDeg: 0.16,
    spreadMaxDeg: 2.2,
  },
  shotgun: {
    ...base,
    id: 'shotgun',
    name: 'Schrotflinte',
    damage: 10,
    pellets: 8,
    intervalMs: 1000 / 1.1,
    magazine: 6,
    reloadMs: 2800,
    spreadDeg: 4,
    falloff: { near: 4, far: 13, min: 0.25 },
  },
  sniper: {
    ...base,
    id: 'sniper',
    name: 'Scharfschütze',
    damage: 75,
    intervalMs: 1000 / 0.7,
    magazine: 5,
    reloadMs: 3000,
    spreadDeg: 5,
    zoom: 4,
    zoomSpreadDeg: 0.02,
  },
  fireball: {
    ...attack,
    id: 'fireball',
    name: 'Feuerball',
    damage: 45,
    intervalMs: 6000,
    cast: { chargeMs: 900, minChargeMs: 250 },
    flight: { speed: 14, radiusDeg: 1.2 },
    burn: { damage: 15, ticks: 3, tickMs: 1000 },
  },
  lightning: {
    ...attack,
    id: 'lightning',
    name: 'Blitz',
    damage: 30,
    intervalMs: 10_000,
    cast: { chargeMs: 0, minChargeMs: 0 },
    chain: { jumps: 2, meters: 4, keep: 0.6, radiusDeg: 2.2, range: 15 },
  },
  ice: {
    ...attack,
    id: 'ice',
    name: 'Eis',
    damage: 10,
    intervalMs: 12_000,
    cast: { chargeMs: 0, minChargeMs: 0 },
    flight: { speed: 24, radiusDeg: 1.2 },
    freezeMs: 2500,
  },
  grenade: {
    ...attack,
    id: 'grenade',
    name: 'Granate',
    damage: 80,
    intervalMs: 14_000,
    cast: { chargeMs: 1300, minChargeMs: 120 },
    blast: { near: 3, far: 16, fuseMs: 1900, meters: 3, edge: 0.35 },
  },
  shield: {
    ...attack,
    id: 'shield',
    name: 'Schild',
    damage: 0,
    intervalMs: 15_000,
    shield: { absorb: 60, ms: 4000 },
  },
}

export const GUN_ORDER: GunId[] = ['pistol', 'rifle', 'shotgun', 'sniper']
export const ATTACK_ORDER: AttackId[] = ['fireball', 'lightning', 'ice', 'grenade', 'shield']
export const WEAPON_ORDER: WeaponId[] = [...GUN_ORDER, ...ATTACK_ORDER]

export const isGun = (id: WeaponId): id is GunId => WEAPONS[id].magazine !== null

export const MAX_HEALTH = 100
/** Zeit zum Ziehen nach einem Waffenwechsel */
export const SWITCH_MS = 350
/** So lange nach einer Attacke kommt die letzte Waffe von selbst zurück */
export const RETURN_MS = 450
