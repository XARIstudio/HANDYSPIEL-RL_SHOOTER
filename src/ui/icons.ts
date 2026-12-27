import type { WeaponId } from '../combat/weapons'

const svg = (body: string, box = '0 0 64 28') => `<svg viewBox="${box}" fill="currentColor" aria-hidden="true">${body}</svg>`

export const WEAPON_ICONS: Record<WeaponId, string> = {
  pistol: svg('<path d="M15 5h34v8H38l-2 6h-8l-3 8H15l3-12-4-3z"/>'),
  rifle: svg('<path d="M1 10h12l2-2h9l1-4h5v4h15v2h16v3H46v2H36l2 9h-6l-3-8h-4l-2 7h-5l2-8h-4L3 20H1z"/>'),
  shotgun: svg('<path d="M1 14l16-5h45v3H49v3H31l-3 2h-7l-1 3h-3l1-3L3 21H1z"/>'),
  sniper: svg('<path d="M1 14h13l4-2h4V9h-4V5h18v4h-4v3h31v2H40v3h-9l1 4h-5l-1-3h-4l-2 5h-4l1-5L3 20H1z"/>'),
  fireball: svg('<path d="M33 1c1 6 9 9 9 17a10 9 0 0 1-20 0c0-4 2-6 4-9 1 3 2 4 4 4 0-5 0-8 3-12z"/>'),
  lightning: svg('<path d="M37 0L20 16h9l-5 12 19-17h-10z"/>'),
  ice: svg('<path d="M30.900 1h2.200v4l3-1.700 1.100 1.900-4.100 2.400v4.400l3.900-2.200v-4.700h2.200v3.500l3.400-2 1.100 1.900-3.400 2 3 1.700-1.100 1.900-4.100-2.400L34.200 14l3.900 2.200 4.100-2.400 1.100 1.900-3 1.700 3.400 2-1.100 1.900-3.400-2v3.500H37v-4.700l-3.900-2.200v4.400l4.100 2.400-1.100 1.900-3-1.700v4h-2.200v-4l-3 1.700-1.100-1.900 4.100-2.400v-4.400L27 18.100v4.700h-2.200v-3.500l-3.400 2-1.100-1.900 3.400-2-3-1.700 1.100-1.900 4.100 2.400L29.800 14l-3.900-2.200-4.100 2.400-1.100-1.900 3-1.700-3.400-2 1.100-1.900 3.400 2V5.200H27v4.700l3.900 2.200V7.600l-4.100-2.400 1.100-1.900 3 1.700z"/>'),
  grenade: svg('<path d="M28 3h9l6 5v7h-2.500V9.300L36 6v2.500a9.500 9.500 0 1 1-8 0z"/><path fill="none" stroke="currentColor" stroke-width="1.800" d="M27 4.500a3 3 0 1 1-3-2.500"/>'),
  shield: svg('<path d="M32 1c4 2.500 7 3.300 11 3.500V14c0 6.500-4.500 11-11 13.500C25.500 25 21 20.500 21 14V4.500C25 4.300 28 3.500 32 1z"/>'),
}
export const FLAG_ICON = svg('<path d="M5 2h2v1.500c4-2 7 2 13 .200v10c-6 1.800-9-2.200-13-.200V22H5z"/>', '0 0 24 24')

export const RELOAD_ICON = svg('<path d="M12 3a9 9 0 0 1 8.5 6H23l-4.500 5.500L14 9h3.200A6 6 0 1 0 18 13.500h3A9 9 0 1 1 12 3z"/>', '0 0 24 24')
export const ZOOM_ICON = svg('<path fill-rule="evenodd" d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 2.200a6.800 6.800 0 1 1 0 13.600 6.800 6.800 0 0 1 0-13.600zM11.200 7h1.600v3.400H11.200zM11.200 13.600h1.600V17H11.200zM7 11.200h3.400v1.600H7zM13.600 11.200H17v1.600h-3.400z"/>', '0 0 24 24')
export const PAUSE_ICON = svg('<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>', '0 0 24 24')
export const FIRE_ICON = svg('<path fill-rule="evenodd" d="M11 1h2v3.100A8 8 0 0 1 19.900 11H23v2h-3.100A8 8 0 0 1 13 19.900V23h-2v-3.100A8 8 0 0 1 4.100 13H1v-2h3.100A8 8 0 0 1 11 4.100zm1 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zm0 4a2 2 0 1 1 0 4 2 2 0 0 1 0-4z"/>', '0 0 24 24')
