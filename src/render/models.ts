import * as THREE from 'three'
import type { WeaponId } from '../combat/weapons'
import { Part } from './build'
import type { Materials } from './materials'

/** Fertiges Modell mit den Teilen, die sich bewegen */
export interface WeaponModel {
  root: THREE.Group
  /** Mündung in Modellkoordinaten */
  muzzle: THREE.Vector3
  /** Hülsenauswurf, null = keine Hülsen */
  eject: THREE.Vector3 | null
  /** Schlitten oder Verschluss und sein Weg nach hinten */
  action: THREE.Object3D | null
  actionTravel: number
  magazine: THREE.Object3D | null
  /** Vorderschaft der Schrotflinte */
  pump: THREE.Object3D | null
  /** Kammergriff des Scharfschützengewehrs */
  bolt: THREE.Object3D | null
}

function assemble(m: Materials, parts: { body: Part; action?: Part; magazine?: Part; pump?: Part; bolt?: Part }, rest: { muzzle: [number, number]; eject?: [number, number, number]; actionTravel?: number }): WeaponModel {
  // Modelle sind entlang +x gebaut, die Kamera schaut nach -z
  const inner = new THREE.Group()
  inner.rotation.y = Math.PI / 2
  const root = new THREE.Group()
  root.add(inner)
  const add = (p?: Part) => {
    if (!p) return null
    const g = p.build(m)
    inner.add(g)
    return g
  }
  add(parts.body)
  return {
    root,
    muzzle: new THREE.Vector3(0, rest.muzzle[1], -rest.muzzle[0]),
    eject: rest.eject ? new THREE.Vector3(rest.eject[2], rest.eject[1], -rest.eject[0]) : null,
    action: add(parts.action),
    actionTravel: rest.actionTravel ?? 0,
    magazine: add(parts.magazine),
    pump: add(parts.pump),
    bolt: add(parts.bolt),
  }
}

function pistol(m: Materials): WeaponModel {
  const slide = new Part()
  slide.profile(
    'black',
    [
      [-0.062, 0.006],
      [0.118, 0.006],
      [0.118, 0.026],
      [0.112, 0.034],
      [-0.056, 0.034],
      [-0.062, 0.03],
    ],
    0.0262,
    0.003,
  )
  // Rillen zum Greifen hinten und vorne
  for (let i = 0; i < 7; i++) for (const s of [-1, 1]) slide.box('gunmetal', -0.052 + i * 0.0052, 0.0195, s * 0.0131, 0.0021, 0.021, 0.0012, 0.0004, -0.14)
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) slide.box('gunmetal', 0.082 + i * 0.0052, 0.0195, s * 0.0131, 0.0021, 0.021, 0.0012, 0.0004, -0.14)
  // Auswurffenster mit blankem Laufblock
  slide.box('hole', 0.019, 0.0275, 0.0052, 0.04, 0.0136, 0.0168, 0.0006)
  slide.box('steel', 0.021, 0.0277, 0.005, 0.034, 0.0136, 0.0176, 0.0022)
  slide.box('gunmetal', -0.001, 0.0285, 0.0118, 0.012, 0.0034, 0.0036, 0.0005)
  // Kimme und Korn
  slide.box('black', -0.052, 0.0368, -0.0068, 0.009, 0.0062, 0.0062, 0.0008)
  slide.box('black', -0.052, 0.0368, 0.0068, 0.009, 0.0062, 0.0062, 0.0008)
  slide.box('black', -0.052, 0.0348, 0, 0.009, 0.0026, 0.02, 0.0006)
  for (const z of [-0.0068, 0.0068]) slide.tube('sight', -0.0572, -0.0563, 0.0374, 0.0012, 0.0012, z, 12)
  slide.box('black', 0.106, 0.0368, 0, 0.007, 0.0062, 0.0038, 0.0006)
  slide.tube('sight', 0.1019, 0.1027, 0.0378, 0.0013, 0.0013, 0, 12)
  slide.tube('hole', 0.1172, 0.1183, 0.0205, 0.0074)
  slide.box('hole', -0.0618, 0.02, 0, 0.0012, 0.008, 0.007, 0.0003)

  const body = new Part()
  body.tube('steel', 0.06, 0.121, 0.0205, 0.0066)
  body.tube('hole', 0.1205, 0.1213, 0.0205, 0.0046)
  body.tube('gunmetal', 0.1, 0.1188, 0.0112, 0.0036)
  // Griffstück mit Abzugsbügel
  body.profile(
    'polymer',
    [
      [-0.06, 0.0062],
      [0.112, 0.0062],
      [0.112, -0.008],
      [0.108, -0.0125],
      [0.05, -0.0125],
      [-0.004, -0.0135],
      [-0.0085, -0.026],
      [-0.031, -0.101],
      [-0.076, -0.101],
      [-0.0545, -0.022],
      [-0.066, -0.006],
      [-0.066, 0.002],
    ],
    0.0252,
    0.004,
  )
  body.profile('polymer', [[-0.012, -0.01], [0.05, -0.01], [0.0485, -0.032], [0.042, -0.0392], [0.002, -0.0392], [-0.014, -0.034]], 0.0125, 0.0012, 0, [
    [[-0.0085, -0.0115], [0.0452, -0.0115], [0.0445, -0.0345], [0.001, -0.0352], [-0.0095, -0.0285]],
  ])
  for (const s of [-1, 1]) {
    body.profile('grip', [[-0.0205, -0.037], [-0.0345, -0.092], [-0.068, -0.092], [-0.0535, -0.032]], 0.004, 0.0015, s * 0.0128)
    body.box('black', 0.012, 0.001, s * 0.0128, 0.03, 0.0052, 0.002, 0.0008)
    body.pin('gunmetal', -0.0135, -0.0045, s > 0 ? 0.0118 : -0.0135, s > 0 ? 0.0135 : -0.0118, 0.0022)
    body.pin('gunmetal', 0.024, -0.0055, s > 0 ? 0.0118 : -0.0135, s > 0 ? 0.0135 : -0.0118, 0.0018)
  }
  for (let i = 0; i < 3; i++) body.box('hole', 0.066 + i * 0.013, -0.0118, 0, 0.0052, 0.0034, 0.0258, 0.0004)
  body.box('black', -0.032, -0.001, -0.0135, 0.02, 0.0055, 0.0024, 0.001)
  body.profile('black', [[0.014, -0.011], [0.0225, -0.011], [0.0215, -0.022], [0.0255, -0.031], [0.021, -0.0325], [0.0145, -0.023]], 0.007, 0.0012)

  const magazine = new Part()
  magazine.box('gunmetal', -0.038, -0.055, 0, 0.03, 0.09, 0.018, 0.002, -0.25)
  magazine.profile('polymer', [[-0.0285, -0.1], [-0.027, -0.1085], [-0.08, -0.1085], [-0.078, -0.1]], 0.0262, 0.002)

  return assemble(m, { body, action: slide, magazine }, { muzzle: [0.123, 0.0205], eject: [0.02, 0.034, 0.012], actionTravel: 0.034 })
}

function rifle(m: Materials): WeaponModel {
  const body = new Part()
  // Oberes und unteres Gehäuse
  body.profile('black', [[-0.075, 0.006], [0.125, 0.006], [0.125, 0.036], [0.118, 0.042], [-0.068, 0.042], [-0.075, 0.036]], 0.032, 0.0035)
  body.profile('gunmetal', [[-0.078, 0.007], [0.108, 0.007], [0.106, -0.03], [0.04, -0.034], [0.034, -0.018], [-0.03, -0.018], [-0.055, -0.012], [-0.078, -0.004]], 0.028, 0.003)
  body.profile('black', [[-0.002, -0.017], [0.036, -0.017], [0.036, -0.043], [-0.01, -0.043]], 0.009, 0.001, 0, [[[0.001, -0.019], [0.033, -0.019], [0.033, -0.0405], [-0.005, -0.0405]]])
  body.profile('steel', [[0.012, -0.017], [0.018, -0.017], [0.0165, -0.027], [0.0195, -0.035], [0.016, -0.036], [0.0115, -0.027]], 0.0065, 0.001)
  // Magazinschacht verstärkt
  body.profile('gunmetal', [[0.038, -0.006], [0.108, -0.006], [0.107, -0.036], [0.04, -0.04]], 0.0315, 0.0025)
  // Griff
  body.profile('grip', [[-0.052, -0.012], [-0.012, -0.016], [-0.022, -0.05], [-0.036, -0.108], [-0.074, -0.108], [-0.066, -0.06]], 0.0285, 0.007, 0)
  body.box('polymer', -0.055, -0.1105, 0, 0.042, 0.005, 0.03, 0.002)
  // Bolzen, Sicherung, Auswurffenster
  for (const s of [-1, 1]) {
    for (const [x, y] of [[-0.062, 0], [0.098, 0], [-0.012, -0.008], [0.012, -0.008]] as const) body.pin('steel', x, y, s > 0 ? 0.0135 : -0.0152, s > 0 ? 0.0152 : -0.0135, 0.0031)
    body.box('steel', -0.034, -0.003, s * 0.0155, 0.018, 0.0048, 0.003, 0.001, 0.2)
  }
  body.box('hole', 0.06, 0.022, 0.0158, 0.056, 0.016, 0.0016, 0.0006)
  body.profile('black', [[0.032, 0.0125], [0.088, 0.0125], [0.088, 0.0095], [0.032, 0.0095]], 0.004, 0.0008, 0.017)
  body.tube('black', -0.012, 0.006, 0.026, 0.0058, 0.0058, 0.0185, 14)
  // Schiene durchgehend bis vorne
  body.rail('black', -0.07, 0.4, 0.0415)
  // Handschutz, achteckig mit Schlitzen
  const oct: [number, number][] = [[-0.0125, -0.0255], [0.0125, -0.0255], [0.0225, -0.0145], [0.0225, 0.0095], [0.0135, 0.019], [-0.0135, 0.019], [-0.0225, 0.0095], [-0.0225, -0.0145]]
  const guard = new THREE.ExtrudeGeometry(new THREE.Shape(oct.map(([a, b]) => new THREE.Vector2(a, b))), { depth: 0.272, bevelEnabled: true, bevelSize: 0.0012, bevelThickness: 0.0015, bevelSegments: 2 })
  body.geometry('black', guard.rotateY(Math.PI / 2).translate(0.127, 0.0235, 0))
  for (let i = 0; i < 6; i++) {
    const x = 0.158 + i * 0.043
    for (const s of [-1, 1]) {
      body.box('hole', x, 0.021, s * 0.0234, 0.031, 0.0078, 0.0012, 0.0035)
      body.box('gunmetal', x + 0.0215, 0.021, s * 0.0234, 0.0024, 0.0052, 0.0016, 0.0006)
    }
    body.box('hole', x, -0.0032, 0, 0.031, 0.0012, 0.0078, 0.0005)
  }
  // Senkrechter Vordergriff
  body.profile('grip', [[0.262, -0.0025], [0.312, -0.0025], [0.303, -0.022], [0.3, -0.076], [0.272, -0.076], [0.27, -0.022]], 0.026, 0.007)
  // Lauf, Gasblock, Mündungsbremse
  body.tube('gunmetal', 0.39, 0.468, 0.0235, 0.0085, 0.0078)
  body.lathe('black', [[0.462, 0.0078], [0.464, 0.0112], [0.512, 0.0112], [0.516, 0.0095], [0.516, 0.0055]], 0.0235)
  for (let i = 0; i < 3; i++) for (const s of [-1, 1]) body.box('hole', 0.476 + i * 0.012, 0.0235, s * 0.0106, 0.006, 0.0062, 0.0022, 0.0008)
  body.tube('hole', 0.5145, 0.5165, 0.0235, 0.0056)
  // Rohr und Schulterstütze
  body.tube('black', -0.215, -0.072, 0.0225, 0.0142)
  body.profile('polymer', [[-0.13, 0.04], [-0.262, 0.042], [-0.27, 0.036], [-0.27, -0.088], [-0.258, -0.09], [-0.236, -0.046], [-0.14, 0.001], [-0.13, 0.006]], 0.034, 0.006)
  body.box('grip', -0.274, -0.024, 0, 0.012, 0.128, 0.036, 0.004)
  // Leuchtpunktvisier mit offenem Rahmen
  const dotY = 0.0505
  body.box('black', 0.04, dotY + 0.004, 0, 0.056, 0.011, 0.03, 0.002)
  const frame = new THREE.Shape(roundRect(0.043, 0.038, 0.008))
  frame.holes.push(new THREE.Path(roundRect(0.0355, 0.0305, 0.006)))
  const hood = new THREE.ExtrudeGeometry(frame, { depth: 0.026, bevelEnabled: true, bevelSize: 0.0012, bevelThickness: 0.0012, bevelSegments: 2 })
  body.geometry('black', hood.rotateY(Math.PI / 2).translate(0.034, dotY + 0.027, 0))
  body.box('glass', 0.052, dotY + 0.027, 0, 0.0012, 0.031, 0.036, 0.0004)
  body.pin('gunmetal', 0.026, dotY + 0.004, 0.0145, 0.019, 0.0062)
  body.pin('dot', 0.0515, dotY + 0.027, -0.0008, 0.0008, 0.0008, 10)

  const action = new Part()
  action.box('steel', 0.062, 0.022, 0.0145, 0.05, 0.0125, 0.004, 0.001)
  action.box('black', -0.081, 0.035, 0, 0.012, 0.008, 0.04, 0.002)

  const magazine = new Part()
  magazine.profile('polymer', [[0.045, -0.02], [0.102, -0.02], [0.105, -0.075], [0.122, -0.142], [0.066, -0.156], [0.049, -0.09]], 0.0225, 0.003)
  for (let i = 0; i < 5; i++) for (const s of [-1, 1]) magazine.box('polymer', 0.079 + i * i * 0.0011, -0.062 - i * 0.0165, s * 0.0114, 0.046, 0.0034, 0.0022, 0.0008, 0.05 + i * 0.045)
  magazine.box('gunmetal', 0.0945, -0.151, 0, 0.064, 0.0072, 0.0262, 0.002, 0.24)

  return assemble(m, { body, action, magazine }, { muzzle: [0.52, 0.0235], eject: [0.06, 0.024, 0.02], actionTravel: 0.04 })
}

function shotgun(m: Materials): WeaponModel {
  const body = new Part()
  body.profile('gunmetal', [[-0.09, 0.03], [-0.07, 0.04], [0.118, 0.042], [0.126, 0.038], [0.126, -0.02], [0.118, -0.026], [-0.052, -0.026], [-0.09, -0.008]], 0.0375, 0.006)
  // Auswurffenster rechts, Ladeöffnung unten
  body.box('hole', 0.046, 0.022, 0.0185, 0.074, 0.019, 0.0018, 0.004)
  body.box('hole', 0.064, -0.0262, 0, 0.078, 0.0012, 0.022, 0.0005)
  for (const [x, y] of [[-0.03, -0.012], [0.012, -0.014]] as const) for (const s of [-1, 1]) body.pin('steel', x, y, s > 0 ? 0.0182 : -0.0196, s > 0 ? 0.0196 : -0.0182, 0.0036)
  body.profile('black', [[-0.05, -0.024], [0.022, -0.024], [0.022, -0.053], [-0.036, -0.053]], 0.012, 0.0018, 0, [[[-0.036, -0.0268], [0.018, -0.0268], [0.018, -0.05], [-0.03, -0.05]]])
  body.profile('steel', [[-0.006, -0.025], [0.001, -0.025], [-0.001, -0.036], [0.003, -0.044], [-0.001, -0.0455], [-0.007, -0.036]], 0.0072, 0.001)
  // Lauf mit Laufschiene und Röhrenmagazin
  body.lathe('gunmetal', [[0.12, 0.0148], [0.15, 0.0136], [0.3, 0.012], [0.546, 0.0116], [0.548, 0.0106], [0.548, 0.0092]], 0.026)
  body.tube('hole', 0.5462, 0.5486, 0.026, 0.0093)
  body.box('gunmetal', 0.335, 0.0408, 0, 0.42, 0.0022, 0.0072, 0.0006)
  for (let i = 0; i < 9; i++) body.box('gunmetal', 0.14 + i * 0.049, 0.0382, 0, 0.01, 0.0042, 0.0052, 0.0006)
  body.tube('gunmetal', 0.12, 0.476, -0.0055, 0.0122)
  body.lathe('black', [[0.472, 0.0122], [0.474, 0.0136], [0.494, 0.0136], [0.5, 0.0104], [0.5, 0]], -0.0055)
  body.box('black', 0.462, 0.0105, 0, 0.012, 0.043, 0.0165, 0.003)
  body.post('brass', 0.538, 0.0385, 0.0432, 0, 0.0021)
  // Hinterschaft aus Holz
  body.profile('wood', [[-0.082, 0.03], [-0.082, -0.017], [-0.1, -0.03], [-0.125, -0.052], [-0.15, -0.056], [-0.19, -0.052], [-0.36, -0.096], [-0.366, 0.01], [-0.2, 0.012], [-0.15, 0.012], [-0.11, 0.026]], 0.037, 0.0115, 0, [], false)
  body.box('polymer', -0.374, -0.043, 0, 0.017, 0.108, 0.037, 0.004)
  // Patronenhalter links und rechts
  body.box('polymer', 0.028, 0.012, -0.0215, 0.108, 0.026, 0.005, 0.0015)
  for (let i = 0; i < 4; i++) {
    const x = -0.012 + i * 0.026
    body.post('red', x, -0.018, 0.028, -0.032, 0.0098)
    body.post('brass', x, 0.028, 0.0395, -0.032, 0.0102)
    body.post('brass', x, 0.0385, 0.0405, -0.032, 0.0112)
  }

  const pump = new Part()
  pump.profile('wood', [[0.212, 0.01], [0.366, 0.01], [0.372, 0.002], [0.366, -0.03], [0.355, -0.035], [0.222, -0.035], [0.21, -0.03], [0.206, 0.002]], 0.0445, 0.0105)
  for (let i = 0; i < 9; i++) for (const s of [-1, 1]) pump.box('hole', 0.228 + i * 0.0152, -0.012, s * 0.0222, 0.0032, 0.026, 0.0011, 0.0005)
  pump.box('steel', 0.165, -0.004, -0.0146, 0.09, 0.006, 0.0024, 0.0006)
  pump.box('steel', 0.165, -0.004, 0.0146, 0.09, 0.006, 0.0024, 0.0006)

  const action = new Part()
  action.box('steel', 0.046, 0.022, 0.0172, 0.07, 0.016, 0.0034, 0.0015)

  return assemble(m, { body, pump, action }, { muzzle: [0.552, 0.026], eject: [0.046, 0.024, 0.024], actionTravel: 0.06 })
}

function sniper(m: Materials): WeaponModel {
  const body = new Part()
  // Schaft als ein Stück mit Daumenloch
  body.profile(
    'olive',
    [
      [0.3, 0.004], [0.31, -0.006], [0.3, -0.026], [0.13, -0.034], [0.118, -0.044], [0.03, -0.044], [0.024, -0.03], [-0.038, -0.03], [-0.056, -0.1], [-0.096, -0.1],
      [-0.09, -0.06], [-0.12, -0.054], [-0.2, -0.084], [-0.318, -0.108], [-0.326, -0.1], [-0.326, 0.018], [-0.318, 0.024], [-0.17, 0.024], [-0.12, 0.004], [-0.08, 0.002],
    ],
    0.043,
    0.0095,
    0,
    [[[-0.098, -0.012], [-0.078, -0.028], [-0.086, -0.046], [-0.12, -0.04], [-0.16, -0.036], [-0.16, -0.006], [-0.125, -0.004]]],
  )
  body.box('polymer', -0.333, -0.042, 0, 0.016, 0.128, 0.042, 0.004)
  body.box('polymer', -0.225, 0.03, 0, 0.13, 0.018, 0.034, 0.007)
  body.profile('black', [[-0.036, -0.028], [0.028, -0.028], [0.028, -0.056], [-0.03, -0.056]], 0.012, 0.0018, 0, [[[-0.03, -0.031], [0.0245, -0.031], [0.0245, -0.053], [-0.025, -0.053]]])
  body.profile('steel', [[-0.004, -0.029], [0.003, -0.029], [0.001, -0.04], [0.005, -0.048], [0.001, -0.049], [-0.005, -0.04]], 0.007, 0.001)
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) body.box('hole', 0.166 + i * 0.036, -0.013, s * 0.0214, 0.024, 0.0075, 0.0014, 0.0035)
  // Systemhülse und schwerer Lauf mit Rillen
  body.tube('gunmetal', -0.082, 0.145, 0.018, 0.0178)
  body.box('hole', 0.052, 0.024, 0.0122, 0.066, 0.017, 0.013, 0.003)
  body.lathe('black', [[0.14, 0.0168], [0.19, 0.0148], [0.3, 0.0128], [0.66, 0.0108]], 0.018)
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6
    body.box('hole', 0.42, 0.018 + Math.sin(a) * 0.0116, Math.cos(a) * 0.0116, 0.2, 0.0024, 0.0024, 0.001)
  }
  body.lathe('gunmetal', [[0.652, 0.0108], [0.654, 0.0162], [0.71, 0.0162], [0.716, 0.0135], [0.716, 0.006]], 0.018)
  for (let i = 0; i < 3; i++) for (const s of [-1, 1]) body.box('hole', 0.668 + i * 0.016, 0.018, s * 0.0152, 0.0085, 0.0145, 0.003, 0.001)
  body.tube('hole', 0.7145, 0.7168, 0.018, 0.0062)
  // Zielfernrohr
  const sy = 0.079
  body.rail('black', -0.07, 0.14, 0.0345)
  body.lathe(
    'black',
    [
      [-0.128, 0.0165], [-0.126, 0.0208], [-0.094, 0.0212], [-0.08, 0.0198], [-0.062, 0.0152], [0.118, 0.0152], [0.15, 0.0245], [0.222, 0.0268], [0.23, 0.0268], [0.232, 0.0238],
    ],
    sy,
  )
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2
    body.box('gunmetal', -0.103, sy + Math.sin(a) * 0.0212, Math.cos(a) * 0.0212, 0.016, 0.0022, 0.0022, 0.0008)
  }
  body.tube('glass', -0.1272, -0.1262, sy, 0.0168)
  body.tube('hole', -0.1262, -0.1255, sy, 0.0166)
  body.tube('glass', 0.2305, 0.2315, sy, 0.024)
  body.lathe('gunmetal', [[0.004, 0.0152], [0.004, 0.0172], [0.05, 0.0172], [0.05, 0.0152]], sy)
  body.post('black', 0.027, sy + 0.013, sy + 0.036, 0, 0.0128)
  body.post('gunmetal', 0.027, sy + 0.021, sy + 0.032, 0, 0.0136, 0.0136, 26)
  body.pin('black', 0.027, sy, 0.013, 0.035, 0.0122)
  body.pin('gunmetal', 0.027, sy, 0.022, 0.032, 0.013, 26)
  for (const x of [-0.044, 0.09]) {
    body.lathe('black', [[x - 0.011, 0.015], [x - 0.011, 0.0192], [x + 0.011, 0.0192], [x + 0.011, 0.015]], sy)
    body.box('black', x, 0.0505, 0, 0.022, 0.028, 0.022, 0.002)
    for (const s of [-1, 1]) body.pin('steel', x, 0.047, s > 0 ? 0.01 : -0.0135, s > 0 ? 0.0135 : -0.01, 0.0036, 6)
  }
  // Zweibein, nach vorne geklappt
  body.box('black', 0.282, -0.031, 0, 0.03, 0.014, 0.034, 0.003)
  for (const s of [-1, 1]) {
    body.bent('gunmetal', [[0.286, -0.035, s * 0.016], [0.38, -0.032, s * 0.022], [0.47, -0.026, s * 0.026]], 0.0048)
    body.box('polymer', 0.476, -0.0258, s * 0.0262, 0.022, 0.013, 0.013, 0.004)
  }

  const magazine = new Part()
  magazine.profile('black', [[0.038, -0.03], [0.108, -0.03], [0.112, -0.082], [0.04, -0.086]], 0.026, 0.003)
  magazine.box('polymer', 0.076, -0.086, 0, 0.078, 0.0062, 0.0285, 0.002, 0.055)

  const bolt = new Part()
  bolt.tube('steel', -0.105, 0.06, 0.02, 0.0098)
  bolt.bent('steel', [[-0.062, 0.02, 0.006], [-0.062, 0.016, 0.026], [-0.066, 0.004, 0.043], [-0.068, -0.004, 0.05]], 0.0042)
  bolt.geometry('polymer', new THREE.SphereGeometry(0.0098, 18, 14).translate(-0.069, -0.009, 0.0545))
  bolt.tube('black', -0.118, -0.1, 0.02, 0.0085, 0.0112)

  return assemble(m, { body, magazine, bolt }, { muzzle: [0.72, 0.018], eject: [0.05, 0.03, 0.02] })
}

function roundRect(w: number, h: number, r: number): THREE.Vector2[] {
  const out: THREE.Vector2[] = []
  const corners: [number, number, number][] = [[w / 2 - r, h / 2 - r, 0], [-w / 2 + r, h / 2 - r, 1], [-w / 2 + r, -h / 2 + r, 2], [w / 2 - r, -h / 2 + r, 3]]
  for (const [x, y, q] of corners) for (let i = 0; i <= 5; i++) {
    const a = ((q + i / 5) * Math.PI) / 2
    out.push(new THREE.Vector2(x + Math.cos(a) * r, y + Math.sin(a) * r))
  }
  return out
}

export function createModel(id: Exclude<WeaponId, 'fireball'>, m: Materials): WeaponModel {
  return { pistol, rifle, shotgun, sniper }[id](m)
}
