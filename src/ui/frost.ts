/** Eisblumen, die vom Bildschirmrand nach innen wachsen. Einmal gezeichnet, danach nur ein- und ausgeblendet. */
export function frostEdge(): HTMLCanvasElement {
  const c = document.createElement('canvas')
  const w = (c.width = 960)
  const h = (c.height = 440)
  const g = c.getContext('2d')!

  const haze = g.createRadialGradient(w / 2, h / 2, h * 0.32, w / 2, h / 2, w * 0.56)
  haze.addColorStop(0, 'rgba(190, 225, 245, 0)')
  haze.addColorStop(0.55, 'rgba(190, 225, 245, 0.2)')
  haze.addColorStop(1, 'rgba(215, 238, 250, 0.72)')
  g.fillStyle = haze
  g.fillRect(0, 0, w, h)

  g.lineCap = 'round'
  // Federartige Kristalle: ein Stiel, Äste im 60-Grad-Winkel
  const feather = (x: number, y: number, a: number, len: number, depth: number) => {
    const n = Math.max(3, Math.round(len / 7))
    let px = x
    let py = y
    for (let i = 1; i <= n; i++) {
      const t = i / n
      a += (Math.random() - 0.5) * 0.09
      const nx = px + (Math.cos(a) * len) / n
      const ny = py + (Math.sin(a) * len) / n
      g.strokeStyle = `rgba(236, 248, 255, ${(depth ? 0.34 : 0.5) * (1 - t * 0.75)})`
      g.lineWidth = (depth ? 0.8 : 1.7) * (1 - t * 0.6)
      g.beginPath()
      g.moveTo(px, py)
      g.lineTo(nx, ny)
      g.stroke()
      px = nx
      py = ny
      if (depth < 2 && i < n) for (const s of [-1, 1]) if (Math.random() < 0.85) feather(px, py, a + s * 1.047, len * (depth ? 0.3 : 0.36) * (1 - t * 0.7), depth + 1)
    }
  }
  const around = 2 * (w + h)
  for (let d = 0; d < around; d += 17 + Math.random() * 15) {
    const [x, y, a] = d < w ? [d, 0, 1.57] : d < w + h ? [w, d - w, 3.14] : d < 2 * w + h ? [2 * w + h - d, h, -1.57] : [0, around - d, 0]
    // In den Ecken wächst es am weitesten
    const corner = Math.min(x, w - x) / w + Math.min(y, h - y) / h
    feather(x, y, a + (Math.random() - 0.5) * 1.1, 30 + Math.random() * 60 + Math.max(0, 0.35 - corner) * 190, 0)
  }
  return c
}
