/** Alle Waffenwerte an einer Stelle. Zum Anpassen reicht diese Datei. */

export type WeaponId = 'pistol' | 'rifle' | 'shotgun' | 'sniper' | 'fireball'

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
  /** Nur Feuerball */
  fireball: { chargeMs: number; minChargeMs: number; speed: number; burn: number; burnTicks: number; burnTickMs: number; radiusDeg: number } | null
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
  fireball: null,
}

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
    ...base,
    id: 'fireball',
    name: 'Feuerball',
    damage: 45,
    intervalMs: 6000,
    magazine: null,
    reloadMs: 0,
    spreadDeg: 0,
    headMultiplier: 1,
    fireball: { chargeMs: 900, minChargeMs: 250, speed: 14, burn: 15, burnTicks: 3, burnTickMs: 1000, radiusDeg: 1.2 },
  },
}

export const WEAPON_ORDER: WeaponId[] = ['pistol', 'rifle', 'shotgun', 'sniper', 'fireball']

export const MAX_HEALTH = 100
/** Zeit zum Ziehen nach einem Waffenwechsel */
export const SWITCH_MS = 350
