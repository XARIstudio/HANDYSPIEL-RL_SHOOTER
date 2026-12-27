"""Explosion, Flammen und Rauch aus einer kleinen Strömungssimulation (numpy).

python blender/feuer.py [explosion|flamme|rauch|blitz] [--fast]
Schreibt je ein Bild mit allen Einzelbildern: links die Farbe, rechts die Deckkraft.
"""
import os, sys, time
import numpy as np
import scipy.fft as fft
from scipy.ndimage import map_coordinates, zoom
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.environ.get('FX_OUT') or os.path.join(HERE, '..', 'src', 'assets', 'fx')
FAST = '--fast' in sys.argv
W = 1


class Fluid:
    """Heiße Luft in einem Würfel. Achsen: x (Breite), y (oben), z (Tiefe)."""

    def __init__(self, n, seed=1):
        self.n = n
        self.rng = np.random.default_rng(seed)
        self.v = np.zeros((3, n, n, n), np.float32)
        self.heat = np.zeros((n, n, n), np.float32)
        self.soot = np.zeros((n, n, n), np.float32)
        self.grid = np.stack(np.meshgrid(*[np.arange(n, dtype=np.float32)] * 3, indexing='ij'))
        k = fft.fftfreq(n).astype(np.float32) * 2 * np.pi
        kz = fft.rfftfreq(n).astype(np.float32) * 2 * np.pi
        self.k = (k[:, None, None], k[None, :, None], kz[None, None, :])
        self.k2 = self.k[0] ** 2 + self.k[1] ** 2 + self.k[2] ** 2
        self.k2[0, 0, 0] = 1

    def noise(self, scale, amp=1.0):
        """Weiches Rauschen mit Mittel 0"""
        m = max(2, int(scale))
        a = self.rng.standard_normal((m, m, m)).astype(np.float32)
        out = zoom(a, self.n / m, order=3, mode='grid-wrap', grid_mode=True)[: self.n, : self.n, : self.n]
        return out / (out.std() + 1e-6) * amp

    def swirl(self, scale, amp):
        """Verwirbelung ohne Quellen (Rotation eines Rauschfelds)"""
        p = np.stack([self.noise(scale) for _ in range(3)])
        g = [np.gradient(p[i]) for i in range(3)]
        s = np.stack([g[2][1] - g[1][2], g[0][2] - g[2][0], g[1][0] - g[0][1]])
        return s / (s.std() + 1e-6) * amp

    def advect(self, f, back, order=1):
        return map_coordinates(f, back, order=order, mode='constant', cval=0, prefilter=False)

    def project(self, div_target=None):
        V = [fft.rfftn(c, workers=W) for c in self.v]
        d = 1j * (self.k[0] * V[0] + self.k[1] * V[1] + self.k[2] * V[2])
        if div_target is not None:
            d = d - fft.rfftn(div_target, workers=W)
        p = d / self.k2
        for i in range(3):
            self.v[i] = fft.irfftn(V[i] + 1j * self.k[i] * p, s=(self.n,) * 3, workers=W)

    def step(self, dt, lift, cool, confine, expand=None, drag=0.0, fade=0.0):
        back = self.grid - self.v * dt
        # Zweiter Ordnung: Geschwindigkeit auf halbem Weg
        mid = self.grid - self.v * dt * 0.5
        vm = np.stack([self.advect(c, mid) for c in self.v])
        back = self.grid - vm * dt
        self.v = np.stack([self.advect(c, back) for c in self.v])
        self.heat = self.advect(self.heat, back)
        self.soot = self.advect(self.soot, back)
        self.v[1] += self.heat * lift * dt
        if confine:
            g = [np.gradient(c) for c in self.v]
            w = np.stack([g[2][1] - g[1][2], g[0][2] - g[2][0], g[1][0] - g[0][1]])
            m = np.sqrt((w ** 2).sum(0)) + 1e-5
            e = np.stack(np.gradient(m))
            e /= np.sqrt((e ** 2).sum(0)) + 1e-5
            self.v += np.cross(e, w, axis=0) * confine * dt
        self.v *= np.exp(-drag * dt)
        self.project(expand)
        self.heat *= np.exp(-cool * dt * (0.35 + 1.0 / (self.heat + 0.45)))
        self.soot *= np.exp(-fade * dt)


def fire_color(t):
    """Glühfarbe: dunkelrot, orange, gelb, fast weiß"""
    t = np.clip(t, 0, 1.6)
    r = np.clip(t * 2.6, 0, None) ** 1.5
    g = np.clip(t - 0.20, 0, None) ** 1.9 * 1.9
    b = np.clip(t - 0.70, 0, None) ** 2.1 * 1.5
    return np.stack([r, g, b], -1)


def render(f, glow, dens, light=(0.50, 0.47, 0.45), albedo=0.30, shine=0.16):
    """Blick entlang z. Gibt Farbe (vormultipliziert) und Deckkraft."""
    soot = np.clip(f.soot, 0, None) * dens
    heat = f.heat
    # Licht von oben, durch den Rauch abgeschwächt, plus Schein des Feuers
    above = np.cumsum(soot[:, ::-1], axis=1)[:, ::-1]
    sun = np.exp(-above * 0.55)
    near = zoom(np.clip(zoom(heat, 0.125, order=1), 0, None), 8, order=1)[: f.n, : f.n, : f.n]
    if near.shape != heat.shape:
        near = np.pad(near, [(0, f.n - s) for s in near.shape], mode='edge')
    emit = fire_color(heat) * glow * (np.clip(heat, 0, 1)[..., None] ** 1.2)
    amb = np.array(light, np.float32) * albedo
    scatter = (sun[..., None] * amb + 0.22 * amb + near[..., None] * np.array([1.0, 0.30, 0.05]) * shine) * soot[..., None]
    a = soot + np.clip(heat, 0, 1) ** 2 * glow * 0.10
    trans = np.exp(-(np.cumsum(a, axis=2) - a))
    rgb = ((emit + scatter) * trans[..., None]).sum(2)
    alpha = 1 - np.exp(-a.sum(2))
    return np.transpose(rgb, (1, 0, 2))[::-1], alpha.T[::-1]


def tone(rgb):
    return 1 - np.exp(-rgb * 1.25)


def crop(fr, k, up=0.0):
    """Mittlerer Ausschnitt, k = Anteil der Breite, up = nach oben verschoben"""
    n = fr[1].shape[0]
    h = int(n * k / 2)
    x, y = n // 2, int(n * (0.5 - up))
    return tuple(c[max(0, y - h):y + h, x - h:x + h] for c in fr)


def fit(img, size):
    return zoom(img, (size / img.shape[0], size / img.shape[1]) + (1,) * (img.ndim - 2), order=1)


def sheet(name, frames, cols, size, quality=82):
    rows = (len(frames) + cols - 1) // cols
    col = np.zeros((rows * size, cols * size, 3), np.float32)
    alp = np.zeros((rows * size, cols * size, 3), np.float32)
    # Ränder weich auf 0, damit nie eine Kante zu sehen ist
    r = np.linspace(-1, 1, size)
    edge = np.clip((1 - np.maximum(np.abs(r)[:, None], np.abs(r)[None])) * 9, 0, 1)[..., None]
    for i, (c, a) in enumerate(frames):
        y, x = (i // cols) * size, (i % cols) * size
        col[y:y + size, x:x + size] = fit(tone(c), size) * edge
        alp[y:y + size, x:x + size] = fit(a, size)[..., None] * edge
    img = np.concatenate([col, alp], 1)
    os.makedirs(OUT, exist_ok=True)
    p = os.path.join(OUT, name + '.webp')
    Image.fromarray((np.clip(img, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)).save(p, quality=quality, method=6)
    print(f'{name}: {len(frames)} Bilder, {img.shape[1]}x{img.shape[0]}, {os.path.getsize(p) // 1024} KB', flush=True)


def explosion():
    n = 72 if FAST else 128
    f = Fluid(n, 7)
    u = n / 128
    c = np.array([n / 2, n * 0.42, n / 2])[:, None, None, None]
    d = f.grid - c
    r = np.sqrt((d ** 2).sum(0)) / u
    lump = f.noise(9, 1.5) + f.noise(16, 1.3) + f.noise(30, 0.7)
    ball = np.clip((12 + lump - r) / 3.0, 0, 1)
    f.heat += ball * np.clip(1.75 + 0.4 * f.noise(14), 0.6, 3)
    f.soot += ball * (0.8 + 0.25 * f.noise(14))
    f.v += d / (r + 1) * ball * 4.5 * u + f.swirl(11, 1.3 * u) * ball
    frames = []
    total = 64
    for i in range(total):
        t = i / total
        # Verbrennung dehnt sich erst schnell aus, dann kaum noch
        burn = np.clip(f.heat - 0.45, 0, 1.4)
        f.step(1.0, 0.040 * u, 0.017 + 0.03 * t, 0.26, expand=np.clip(burn, 0, 1) * 0.95 * np.exp(-i / 4.2), drag=0.045 if i < 14 else 0.02, fade=0.012 + 0.05 * max(0, t - 0.45))
        f.soot += np.clip(f.heat - 0.2, 0, 0.6) * 0.03
        if i < 10:
            f.v += f.swirl(18, 0.75 * u) * np.clip(f.heat * 2, 0, 1)
        end = np.clip((1 - t) / 0.3, 0, 1)
        rgb, a = render(f, (0.045 + 0.05 * np.exp(-i / 5.0)) / u, 0.10 / u * end)
        frames.append(crop((rgb, a), 0.80, 0.02))
    sheet('explosion', frames, 8, 96 if FAST else 192)


def flamme():
    """Endlos-Schleife: brennt an einer Stelle"""
    n = 56 if FAST else 96
    f = Fluid(n, 3)
    u = n / 96
    c = np.array([n / 2, n * 0.16, n / 2])[:, None, None, None]
    d = f.grid - c
    r = np.sqrt((d[0] ** 2 + (d[1] * 1.5) ** 2 + d[2] ** 2)) / u
    loop, blend, warm = 32, 12, 34
    raw = []
    for i in range(warm + loop + blend):
        src = np.clip((11 + 2.2 * f.noise(7) - r) / 4, 0, 1)
        f.heat = np.maximum(f.heat, src * (1.05 + 0.2 * f.noise(9)))
        f.soot += src * 0.02
        f.v += f.swirl(8, 0.55 * u) * src
        f.step(1.0, 0.30 * u, 0.062, 0.36, drag=0.02, fade=0.12)
        # Oben raus, nicht unten wieder rein
        f.heat[:, -4:] = f.heat[:, :3] = 0
        f.v[:, :, -4:] *= 0.5
        if i >= warm:
            raw.append(crop(render(f, 0.14 / u, 0.03 / u), 0.74, -0.11))
    frames = []
    for i in range(loop):
        a, b = raw[i], raw[i + loop] if i < blend else None
        if b is None:
            frames.append(a)
        else:
            k = i / blend
            frames.append((a[0] * k + b[0] * (1 - k), a[1] * k + b[1] * (1 - k)))
    sheet('flamme', frames, 8, 80 if FAST else 160)


def rauch():
    """Kleine helle Staub- und Pulverwolke"""
    n = 56 if FAST else 88
    f = Fluid(n, 11)
    u = n / 88
    c = np.array([n / 2] * 3)[:, None, None, None]
    d = f.grid - c
    r = np.sqrt((d ** 2).sum(0)) / u
    ball = np.clip((7.5 + f.noise(7, 1.8) + f.noise(15, 1.1) - r) / 3, 0, 1)
    f.soot += ball * 2.2
    f.v += d / (r + 1) * ball * 3.5 * u + f.swirl(10, 1.6 * u) * ball
    frames = []
    for i in range(32):
        f.step(1.0, 0, 0.1, 0.3, expand=np.clip(f.soot, 0, 1) * 0.55 * np.exp(-i / 3.5), drag=0.07, fade=0.018)
        f.v += f.swirl(12, 0.12 * u) * np.clip(f.soot * 3, 0, 1)
        end = np.clip((1 - i / 32) / 0.7, 0, 1)
        rgb, a = render(f, 0, 0.14 / u * end, light=(1.0, 0.99, 0.97), albedo=0.95)
        frames.append(crop((rgb, a), 0.62))
    sheet('rauch', frames, 8, 64 if FAST else 128)


def blitz():
    """Mündungsfeuer von hinten gesehen, 8 verschiedene: 0-3 rund, 4-7 mit seitlichen Strahlen"""
    size = 128 if FAST else 256
    rng = np.random.default_rng(4)

    def cloud(m):
        a = np.zeros((size, size), np.float32)
        for k, g in ((m, 1.0), (m * 2, 0.55), (m * 4, 0.3), (m * 8, 0.16)):
            a += zoom(rng.standard_normal((k, k)).astype(np.float32), size / k, order=3, mode='nearest', grid_mode=True)[:size, :size] * g
        return a / a.std()
    y, x = np.mgrid[-1:1:size * 1j, -1:1:size * 1j].astype(np.float32)
    frames = []
    for i in range(8):
        px, py = x + cloud(4) * 0.05 * (0.3 + np.hypot(x, y)), y + cloud(4) * 0.05 * (0.3 + np.hypot(x, y))
        jets = [(rng.uniform(0, 6.28), rng.uniform(0.35, 0.62), rng.uniform(0.22, 0.40)) for _ in range(7)]
        if i >= 4:
            jets = [(a + rng.uniform(-0.12, 0.12), rng.uniform(0.78, 0.95), rng.uniform(0.20, 0.28)) for a in (0, 3.14, 0.8, 2.34, -1.57)] + jets[:3]
        puff = cloud(7)
        k = np.exp(-(np.hypot(px, py) / 0.24) ** 2) * 1.05
        for a, l, w in jets:
            along = (px * np.cos(a) + py * np.sin(a)) / l
            perp = np.abs(-px * np.sin(a) + py * np.cos(a)) / l
            body = np.exp(-(perp / (w * (0.22 + np.clip(along, 0, 1) * 0.75))) ** 2)
            k = np.maximum(k, body * np.clip(1 - along, 0, 1) ** 0.8 * np.clip(along * 6 + 1, 0, 1) * 0.82)
        r = np.hypot(px, py)
        k = np.clip(k * (1 + 0.26 * puff * np.clip(r * 3, 0, 1)) + np.exp(-(r / 0.11) ** 2) * 0.6, 0, 1.5)
        k *= np.clip((1 - np.hypot(x, y)) * 6, 0, 1)
        frames.append((fire_color(k) * 1.1, np.clip(k * 0.6, 0, 0.7)))
    # sheet() dreht nichts um, die Bilder sind schon richtig herum
    sheet('blitz', frames, 4, size)


if __name__ == '__main__':
    todo = [a for a in sys.argv[1:] if not a.startswith('-')] or ['explosion', 'flamme', 'rauch', 'blitz']
    for name in todo:
        t = time.time()
        globals()[name]()
        print(f'{name}: {time.time() - t:.0f} s', flush=True)
