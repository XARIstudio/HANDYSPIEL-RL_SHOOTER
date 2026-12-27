"""Schüsse, Explosion und Mechanik aus physikalischen Bausteinen (numpy), als MP3.

python blender/toene.py [Name ...]      Braucht: numpy, scipy, lameenc
"""
import os, sys
import numpy as np
from scipy.signal import butter, fftconvolve, sosfilt

SR = 44100
OUT = os.environ.get('SFX_OUT') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'assets', 'sfx')
rng = np.random.default_rng(5)


def T(sec):
    return np.arange(int(sec * SR)) / SR


def noise(sec):
    return rng.standard_normal(int(sec * SR))


def band(x, lo=None, hi=None, order=2):
    if lo and hi:
        s = butter(order, [lo, hi], 'band', fs=SR, output='sos')
    elif lo:
        s = butter(order, lo, 'high', fs=SR, output='sos')
    else:
        s = butter(order, hi, 'low', fs=SR, output='sos')
    return sosfilt(s, x, axis=0)


def put(buf, x, at, gain=1.0):
    i = int(at * SR)
    n = min(len(x), len(buf) - i)
    if n > 0:
        buf[i:i + n] += x[:n] * gain
    return buf


def attack(x, ms=0.3):
    n = max(1, int(ms / 1000 * SR))
    x[:n] *= np.linspace(0, 1, n)
    return x


# ---------- Raum ----------

def outdoor(sec, decay, bright, slap, seed):
    """Nachhall im Freien zwischen Häusern: einzelne Echos und ein dunkler werdender Ausklang"""
    r = np.random.default_rng(seed)
    n = int(sec * SR)
    ir = np.zeros((n, 2))
    t = np.arange(n) / SR
    for lo, hi, k in ((40, 250, 0.75), (250, 1200, 1.0), (1200, 4500, 1.9), (4500, 12000, 4.0)):
        w = band(r.standard_normal((n, 2)), lo, hi)
        w /= w.std()
        gain = {40: 0.16, 250: 0.62, 1200: 0.62 * bright, 4500: 0.34 * bright}[lo]
        build = 1 - np.exp(-t / 0.012)
        ir += w * (np.exp(-t * decay * k) * build * gain)[:, None] * 0.012
    # Echos von Wänden, jedes etwas dumpfer und verschmiert
    for i, (at, g) in enumerate(slap):
        m = int(0.02 * SR)
        s = r.standard_normal((m, 2)) * np.exp(-np.arange(m) / SR * 260)[:, None]
        s = band(s, 180, max(900, 5200 - i * 1100))
        pan = r.uniform(0.35, 1, 2)
        j = int(at * SR)
        if j + m < n:
            ir[j:j + m] += s * g * pan * 0.16
    return ir


def small_room(seed):
    r = np.random.default_rng(seed)
    n = int(0.22 * SR)
    t = np.arange(n) / SR
    return band(r.standard_normal((n, 2)), 300, 7000) * np.exp(-t * 34)[:, None] * 0.03


def wet(x, ir, mix):
    return np.stack([fftconvolve(x, ir[:, c]) for c in (0, 1)], 1) * mix


def master(x, drive=1.0, peak=0.97):
    x = np.asarray(x, float)
    if x.ndim == 1:
        x = np.stack([x, x], 1)
    x = band(x, 28)
    x = x / (np.abs(x).max() + 1e-9)
    x = np.tanh(x * drive) / np.tanh(drive)
    # Ende sauber ausblenden, Stille abschneiden
    env = np.abs(x).max(1)
    last = np.nonzero(env > 0.0018)[0][-1] + 1
    x = x[:last]
    f = min(len(x) // 3, int(0.12 * SR))
    x[-f:] *= np.linspace(1, 0, f)[:, None] ** 2
    return x / np.abs(x).max() * peak


# ---------- Schuss ----------

def blast(ms, sharp):
    """Druckwelle: schlagartiger Anstieg, Abfall unter null, zurück (Friedlander)"""
    t = T(ms * 9 / 1000)
    x = t / (ms / 1000)
    return attack((1 - x) * np.exp(-sharp * x), 0.05)


def shot(p, seed):
    global rng
    rng = np.random.default_rng(seed)
    v = lambda a: 1 + rng.uniform(-a, a)
    n = int(p['len'] * SR)
    dry = np.zeros(n)
    t = np.arange(n) / SR
    # Knall des Geschosses kommt vor der Druckwelle
    if p['crack']:
        c = blast(0.22, 1.2)
        put(dry, c, 0, p['crack'])
        put(dry, -c, 0.0006, p['crack'] * 0.8)
        put(dry, band(noise(0.03), 2500, 14000) * np.exp(-T(0.03) * 260), 0.0002, p['crack'] * 0.55)
    b0 = p['delay']
    put(dry, blast(p['blast'] * v(0.06), 1.05), b0, 1.5)
    put(dry, blast(p['blast'] * 1.25, 1.2), b0 + 0.0042 * v(0.2), 0.75)  # vom Boden zurück
    # Austretendes Gas: laut, breit, wird schnell dumpfer
    for lo, hi, g, d in ((70, 220, 0.30, p['low']), (220, 700, 0.62, p['mid']), (700, 2400, 0.95, p['mid'] * 1.35), (2400, 7000, 0.80 * p['hiss'], p['high']), (7000, 15000, 0.42 * p['hiss'], p['high'] * 1.5)):
        w = band(noise(p['len']), lo, hi)
        w /= w.std()
        q = band(noise(p['len']), None, 90)
        rough = 1 + 0.3 * q / q.std()
        e = np.exp(-np.clip(t - b0, 0, None) * d) * (t >= b0)
        dry += w * e * np.clip(rough, 0.4, 1.7) * g * (0.34 + 0.8 * np.exp(-np.clip(t - b0, 0, None) * 230))
    # Druck im Bauch
    f = p['sub'] * (0.42 + 1.1 * np.exp(-t * 24))
    dry += np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * p['subd']) * p['subg'] * 0.38 * (1 - np.exp(-t * 900))
    # Das Mikrofon übersteuert kurz, das macht den Knall hart
    dry = np.tanh(dry * p['drive'])
    ir = outdoor(p['tail'], p['decay'] * v(0.05), p['bright'], [(a * v(0.03), g) for a, g in p['slap']], seed + 100)
    out = np.zeros((n + len(ir), 2))
    out[:n] += dry[:, None]
    w = wet(dry, ir, p['room'])
    out[:len(w)] += w[:len(out)]
    # Verschluss
    for at, name, g in p['mech']:
        m = MECH[name](seed + 7)
        put(out, m, at * v(0.05), g)
    return master(out, 1.5)


GUNS = {
    'pistol': dict(len=0.5, crack=0.0, delay=0.0004, blast=0.55, low=24, mid=34, high=62, hiss=1.0, sub=118, subd=22, subg=0.7, drive=1.5, tail=1.1, decay=7.5, bright=1.0, slap=[(0.021, 0.8), (0.047, 0.6), (0.118, 0.55), (0.21, 0.3)], room=0.62, mech=[(0.030, 'slide', 0.10), (0.066, 'slide2', 0.08)]),
    'rifle': dict(len=0.5, crack=1.0, delay=0.0012, blast=0.75, low=22, mid=32, high=52, hiss=1.25, sub=104, subd=20, subg=0.75, drive=1.8, tail=1.2, decay=6.6, bright=1.2, slap=[(0.018, 0.8), (0.055, 0.7), (0.13, 0.6), (0.25, 0.35)], room=0.60, mech=[(0.022, 'slide', 0.09), (0.052, 'slide2', 0.08)]),
    'shotgun': dict(len=0.8, crack=0.0, delay=0.0004, blast=1.5, low=12.5, mid=19, high=34, hiss=0.95, sub=74, subd=11, subg=1.15, drive=1.9, tail=1.9, decay=4.4, bright=0.8, slap=[(0.028, 0.9), (0.066, 0.8), (0.155, 0.7), (0.29, 0.5), (0.46, 0.25)], room=0.85, mech=[]),
    'sniper': dict(len=0.9, crack=1.5, delay=0.0018, blast=1.7, low=11, mid=17, high=30, hiss=1.2, sub=70, subd=9, subg=1.1, drive=2.1, tail=3.2, decay=2.5, bright=1.05, slap=[(0.035, 0.9), (0.09, 0.8), (0.19, 0.9), (0.37, 0.75), (0.62, 0.5), (0.98, 0.3)], room=0.95, mech=[]),
}


# ---------- Mechanik ----------

def ring(modes, sec, seed, spread=0.012):
    """Schwingendes Metall: viele Eigentöne, hohe klingen kürzer"""
    r = np.random.default_rng(seed)
    t = T(sec)
    x = np.zeros(len(t))
    for f, g, d in modes:
        x += np.sin(2 * np.pi * f * (1 + r.uniform(-spread, spread)) * t + r.uniform(0, 6)) * g * np.exp(-t * d * (0.8 + r.uniform(0, 0.4)))
    return x


def knock(seed, hz, size, bright, sec=0.14, ringing=1.0):
    """Zwei Metallteile schlagen aufeinander"""
    r = np.random.default_rng(seed)
    x = np.zeros(int(sec * SR))
    n = r.standard_normal(len(x))
    t = T(sec)
    x += band(n, 1400 * bright, min(15000, 8500 * bright)) * np.exp(-t * 420) * 1.3
    x += band(n, 300, 1500) * np.exp(-t * 150) * 1.0 * size
    modes = [(hz * k, g, d) for k, g, d in ((1, 0.30, 62), (1.58, 0.26, 80), (2.24, 0.22, 95), (2.92, 0.2, 110), (3.77, 0.17, 130), (5.1, 0.13, 160), (6.7, 0.1, 190), (8.3, 0.07, 230))]
    x += ring(modes, sec, seed) * ringing * 0.8
    x += np.sin(2 * np.pi * (95 + 60 * np.exp(-t * 60)) * t) * np.exp(-t * 48) * size * 0.75
    return attack(x, 0.12)


def scrape(seed, sec, lo, hi, shape='up'):
    """Metall gleitet auf Metall"""
    r = np.random.default_rng(seed)
    t = np.linspace(0, 1, int(sec * SR))
    n = band(r.standard_normal(len(t)), lo, hi)
    q = band(r.standard_normal(len(t)), None, 160)
    grit = 1 + 0.6 * q / q.std()
    e = {'up': t ** 1.4, 'down': (1 - t) ** 1.2, 'arc': np.sin(np.pi * t)}[shape]
    return n * np.clip(grit, 0.1, 2.4) * e * np.minimum(1, (1 - t) * 30)


def seq(sec, seed, *parts):
    x = np.zeros(int(sec * SR))
    for at, y, g in parts:
        put(x, y, at, g)
    return x


def roomy(x, seed, mix=1.0):
    w = wet(x, small_room(seed), mix)
    w[:len(x)] += x[:, None]
    return w


MECH = {
    'slide': lambda s: roomy(seq(0.12, s, (0, scrape(s, 0.022, 1800, 9000), 0.5), (0.016, knock(s, 1450, 0.6, 1.0, 0.1), 1)), s, 0.5),
    'slide2': lambda s: roomy(knock(s + 3, 1180, 0.9, 0.9, 0.12), s, 0.5),
    'dry': lambda s: roomy(seq(0.12, s, (0, knock(s, 2700, 0.12, 1.3, 0.05, 0.5), 0.8), (0.004, knock(s + 1, 1900, 0.2, 1.1, 0.06, 0.4), 0.6)), s, 0.7),
    'magOut': lambda s: roomy(seq(0.4, s, (0, knock(s, 2300, 0.15, 1.2, 0.05, 0.5), 0.7), (0.03, scrape(s, 0.13, 900, 6500, 'arc'), 0.55), (0.15, knock(s + 1, 620, 0.7, 0.6, 0.1, 0.5), 0.6)), s, 0.8),
    'magIn': lambda s: roomy(seq(0.42, s, (0, knock(s + 5, 900, 0.3, 0.6, 0.06, 0.4), 0.35), (0.02, scrape(s, 0.09, 800, 6000, 'up'), 0.5), (0.108, knock(s, 760, 1.2, 0.8, 0.14, 0.8), 1.1), (0.122, knock(s + 2, 2100, 0.2, 1.2, 0.07, 0.6), 0.7)), s, 0.8),
    'rackBack': lambda s: roomy(seq(0.32, s, (0, knock(s, 2000, 0.2, 1.1, 0.05, 0.5), 0.45), (0.008, scrape(s, 0.085, 1300, 9000, 'up'), 0.7), (0.090, knock(s + 1, 1380, 0.7, 1.0, 0.13, 0.9), 1)), s, 0.7),
    'rackFwd': lambda s: roomy(seq(0.32, s, (0, scrape(s, 0.05, 1500, 10000, 'up'), 0.6), (0.048, knock(s, 1050, 1.2, 1.0, 0.16, 1.0), 1.2), (0.060, knock(s + 2, 2450, 0.2, 1.3, 0.09, 0.7), 0.5)), s, 0.7),
    'pumpBack': lambda s: roomy(seq(0.36, s, (0, knock(s, 1700, 0.3, 0.9, 0.05, 0.4), 0.5), (0.006, scrape(s, 0.105, 700, 6500, 'up'), 0.95), (0.108, knock(s + 1, 820, 1.4, 0.85, 0.16, 0.8), 1.2), (0.118, knock(s + 4, 1500, 0.5, 1.0, 0.1, 0.8), 0.6)), s, 0.8),
    'pumpFwd': lambda s: roomy(seq(0.36, s, (0, scrape(s, 0.085, 800, 7000, 'up'), 0.95), (0.084, knock(s, 700, 1.7, 0.9, 0.18, 0.9), 1.4), (0.094, knock(s + 2, 1900, 0.3, 1.2, 0.1, 0.8), 0.7)), s, 0.8),
    'boltUp': lambda s: roomy(seq(0.44, s, (0, knock(s, 1650, 0.5, 1.1, 0.09, 0.8), 0.8), (0.055, scrape(s, 0.12, 1400, 9500, 'up'), 0.75), (0.172, knock(s + 1, 1250, 0.8, 1.0, 0.14, 1), 1)), s, 0.8),
    'boltDown': lambda s: roomy(seq(0.44, s, (0, scrape(s, 0.115, 1300, 9000, 'up'), 0.75), (0.112, knock(s, 980, 1.1, 1.0, 0.14, 1), 1.1), (0.185, knock(s + 2, 1550, 0.7, 1.1, 0.12, 0.9), 0.9)), s, 0.8),
    'shell': lambda s: roomy(seq(0.26, s, (0, knock(s, 1100, 0.25, 0.7, 0.05, 0.3), 0.4), (0.012, scrape(s, 0.07, 600, 4500, 'up'), 0.6), (0.080, knock(s + 1, 1500, 0.6, 0.9, 0.1, 0.6), 0.9)), s, 0.7),
    'draw': lambda s: roomy(seq(0.34, s, (0, band(np.random.default_rng(s).standard_normal(int(0.2 * SR)), 350, 4200) * np.sin(np.pi * np.linspace(0, 1, int(0.2 * SR))) ** 2, 0.35), (0.13, knock(s, 1300, 0.5, 0.9, 0.09, 0.6), 0.7), (0.155, knock(s + 1, 2300, 0.2, 1.1, 0.06, 0.5), 0.4)), s, 0.7),
}


def casing(seed, base=3900, dull=1.0):
    """Hülse fällt und hüpft ein paar Mal"""
    r = np.random.default_rng(seed)
    x = np.zeros(int(0.75 * SR))
    at, gap, g = 0.0, 0.17, 1.0
    while gap > 0.018:
        f = base * r.uniform(0.97, 1.04)
        y = ring([(f, 0.5, 40 * dull), (f * 1.52, 0.35, 48 * dull), (f * 2.13, 0.3, 60 * dull), (f * 2.9, 0.16, 85 * dull)], 0.16, int(r.integers(1e6)), 0.004)
        y += band(r.standard_normal(len(y)), 2500, 12000) * np.exp(-T(0.16) * 700) * 0.6
        put(x, attack(y, 0.1), at, g)
        at += gap * r.uniform(0.85, 1.1)
        gap *= 0.62
        g *= 0.62
    return roomy(x, seed, 0.6)


def explosion():
    global rng
    rng = np.random.default_rng(77)
    n = int(1.6 * SR)
    t = np.arange(n) / SR
    x = np.zeros(n)
    put(x, blast(4.5, 1.0), 0, 1.6)
    put(x, blast(7, 1.0), 0.011, 0.9)
    for lo, hi, g, d in ((35, 110, 0.42, 4.2), (110, 420, 0.85, 5.2), (420, 1600, 0.95, 7.5), (1600, 6000, 0.6, 13), (6000, 13000, 0.32, 24)):
        w = band(noise(1.6), lo, hi)
        w /= w.std()
        q = band(noise(1.6), None, 22)
        rumble = np.clip(1 + 0.4 * q / q.std(), 0.3, 1.9)
        x += w * np.exp(-t * d) * rumble * g * (0.3 + 0.7 * np.exp(-t * 60))
    x += np.sin(2 * np.pi * np.cumsum(30 + 62 * np.exp(-t * 9)) / SR) * np.exp(-t * 4.2) * 0.45
    x = np.tanh(x * 1.9)
    ir = outdoor(3.0, 2.3, 0.7, [(0.05, 0.8), (0.13, 0.8), (0.27, 0.7), (0.48, 0.5), (0.8, 0.3)], 9)
    out = np.zeros((n + len(ir), 2))
    out[:n] += x[:, None]
    w = wet(x, ir, 0.8)
    out[:len(w)] += w
    # Nachprasseln
    for _ in range(70):
        at = 0.12 + rng.exponential(0.5)
        if at > 2.2:
            continue
        k = band(noise(0.012), rng.uniform(900, 3000), rng.uniform(5000, 12000)) * np.exp(-T(0.012) * 500)
        put(out, k[:, None] * rng.uniform(0.3, 1, 2), at, 0.4 * np.exp(-at * 1.1))
    return master(out, 1.4)


def whoosh():
    global rng
    rng = np.random.default_rng(21)
    sec = 0.9
    t = np.linspace(0, 1, int(sec * SR))
    x = np.zeros((len(t), 2))
    for i, f in enumerate((180, 420, 900, 1900, 3800)):
        c = 0.30 + 0.03 * i
        e = np.exp(-(((t - c) / (0.20 - 0.018 * i)) ** 2))
        x += np.stack([band(noise(sec), f * 0.7, f * 1.5) for _ in range(2)], 1) * (e * (1.3 - i * 0.17))[:, None]
    q = band(noise(sec), None, 28)
    flutter = 1 + 0.4 * q / q.std()
    return master(x * np.clip(flutter, 0.2, 2)[:, None], 1.3)


def body_hit(seed, head=False):
    """Einschlag: dumpfer Schlag mit trockenem Klatschen, beim Kopf heller"""
    r = np.random.default_rng(seed)
    t = T(0.22)
    n = r.standard_normal(len(t))
    x = band(n, 700, 4200) * np.exp(-t * 75) * 1.9 + band(n, 160, 700) * np.exp(-t * 46) * 1.7
    x += np.sin(2 * np.pi * (80 + 110 * np.exp(-t * 70)) * t) * np.exp(-t * 34) * 0.4
    if head:
        x = x * 0.6 + ring([(2450, 0.5, 17), (3920, 0.32, 22), (6150, 0.2, 30)], 0.22, seed) * 0.8
    return master(roomy(attack(x, 0.2), seed, 0.6), 1.6)


def sting(level):
    """Kurzer dunkler Schlag mit Ton für Ansagen, je höher die Stufe desto größer"""
    r = np.random.default_rng(40 + level)
    sec = 1.1 + level * 0.25
    t = T(sec)
    x = np.zeros((len(t), 2))
    hits = [0, 0.13, 0.26, 0.39][:level]
    for i, at in enumerate(hits):
        big = i == len(hits) - 1
        s = T(sec - at)
        thump = np.sin(2 * np.pi * np.cumsum(46 + 120 * np.exp(-s * 34)) / SR) * np.exp(-s * (5.5 if big else 13))
        tick = band(r.standard_normal(len(s)), 1200, 7000) * np.exp(-s * 80)
        put(x, np.stack([thump * 0.24 + tick * 0.9] * 2, 1), at, 1.0 if big else 0.6)
        if big:
            root = 110 * 2 ** ((level - 1) / 6)
            for k, g in ((1, 0.14), (1.5, 0.14), (2, 0.3), (3, 0.32), (4, 0.34), (6, 0.22), (8, 0.15)):
                for c, det in ((0, 0.9985), (1, 1.0015)):
                    y = np.sin(2 * np.pi * root * k * det * s) + 0.35 * np.sin(4 * np.pi * root * k * det * s)
                    y *= (1 - np.exp(-s * 50)) * np.exp(-s * (2.6 + k * 0.5)) * g * 0.8
                    x[int(at * SR):int(at * SR) + len(y), c] += y
    ir = outdoor(1.2, 5, 0.8, [], 60)
    y = np.stack([fftconvolve(x[:, c], ir[:, c]) for c in (0, 1)], 1) * 0.5
    y[:len(x)] += x
    return master(y, 1.5)


def zap():
    """Blitz: Knistern läuft voraus, dann ein harter Riss mit kurzem Donner"""
    global rng
    rng = np.random.default_rng(91)
    sec = 1.0
    t = T(sec)
    x = np.zeros(len(t))
    # Riss: viele kleine Entladungen dicht hintereinander
    for i in range(90):
        at = 0.004 + rng.exponential(0.045)
        k = band(noise(0.006), rng.uniform(900, 2600), rng.uniform(6000, 13000)) * np.exp(-T(0.006) * 620)
        put(x, k, at, rng.uniform(0.5, 2.2) * np.exp(-at * 9))
    x += band(noise(sec), 500, 5200) * np.exp(-t * 26) * 1.1
    # Strom brummt unsauber
    hum = np.sign(np.sin(2 * np.pi * 100 * t + 2.2 * np.sin(2 * np.pi * 47 * t))) * np.clip(band(noise(sec), None, 40) * 9, 0, 1)
    x += band(hum, 250, 5000) * np.exp(-t * 9) * 0.55
    low = band(noise(sec), 60, 340)
    x += low / low.std() * np.exp(-t * 8) * 0.42
    x = np.tanh(x * 1.7)
    ir = outdoor(1.6, 4.2, 1.0, [(0.06, 0.6), (0.14, 0.5), (0.3, 0.3)], 12)
    out = np.zeros((len(x) + len(ir), 2))
    out[:len(x)] += x[:, None]
    w = wet(x, ir, 0.55)
    out[:len(w)] += w
    return master(out, 1.4)


def crackle():
    """Knistern in der Hand"""
    global rng
    rng = np.random.default_rng(92)
    x = np.zeros((int(0.5 * SR), 2))
    for _ in range(26):
        k = band(noise(0.005), rng.uniform(1400, 3500), 12000) * np.exp(-T(0.005) * 800)
        put(x, k[:, None] * rng.uniform(0.3, 1, 2), rng.uniform(0, 0.42), rng.uniform(0.3, 1.2))
    return master(x, 1.2)


def ice(kind):
    """throw: Splitter zischt los, hit: Eis zerspringt, freeze: Eis wächst und knackt"""
    global rng
    rng = np.random.default_rng({'throw': 101, 'hit': 102, 'freeze': 103}[kind])
    sec = {'throw': 0.5, 'hit': 0.7, 'freeze': 1.3}[kind]
    t = T(sec)
    x = np.zeros(len(t))
    glass = lambda f, d, g, s: ring([(f, g, d), (f * 1.71, g * 0.7, d * 1.3), (f * 2.63, g * 0.5, d * 1.7)], s, int(rng.integers(1e6)), 0.02)
    if kind == 'throw':
        q = np.linspace(0, 1, len(t))
        x += band(noise(sec), 1200, 7000) * np.exp(-(((q - 0.25) / 0.16) ** 2)) * 0.9 + band(noise(sec), 350, 1200) * np.exp(-(((q - 0.3) / 0.2) ** 2))
        for i in range(5):
            put(x, glass(rng.uniform(1700, 3600), 26, 0.22, 0.2), 0.01 + i * 0.03)
    elif kind == 'hit':
        x += band(noise(sec), 700, 8000) * np.exp(-t * 60) * 1.7 + band(noise(sec), 150, 700) * np.exp(-t * 38) * 1.5
        for _ in range(34):
            at = rng.exponential(0.11)
            put(x, glass(rng.uniform(1300, 5200), rng.uniform(25, 60), 0.34, 0.16), at, np.exp(-at * 5))
    else:
        grow = band(noise(sec), 900, 5200)
        x += grow / grow.std() * np.sin(np.pi * np.minimum(1, t / 0.9)) * 0.10
        for _ in range(46):
            at = rng.uniform(0, 0.95) ** 1.3
            k = band(noise(0.02), rng.uniform(500, 1600), rng.uniform(3500, 8000)) * np.exp(-T(0.02) * 260)
            put(x, k, at, rng.uniform(0.3, 1.3))
        for i in range(6):
            put(x, glass(rng.uniform(1100, 2600), 18, 0.13, 0.3), 0.1 + i * 0.14)
    return master(roomy(attack(x, 0.3), 104, 0.8), 1.4)


def plate(seed, hard):
    """Schlag auf dickes Polycarbonat: dumpf, mit wenig Klang"""
    r = np.random.default_rng(seed)
    t = T(0.4)
    n = r.standard_normal(len(t))
    x = band(n, 900, 5000) * np.exp(-t * 120) * 1.4 * hard + band(n, 180, 800) * np.exp(-t * 42) * 1.5
    x += ring([(235, 0.5, 20), (412, 0.42, 25), (690, 0.35, 32), (1180, 0.25, 46), (1930, 0.16, 70)], 0.4, seed, 0.01) * 0.9
    return master(roomy(attack(x, 0.2), seed, 0.6), 1.5)


def shield(up):
    parts_ = [(0, scrape(5, 0.10, 500, 4200, 'arc'), 0.6), (0.11, knock(6, 640, 0.35, 0.8, 0.2, 0.9), 1.3), (0.135, knock(7, 1250, 0.5, 1.0, 0.1, 0.7), 0.6)]
    if not up:
        r = np.random.default_rng(8)
        parts_ = [(0, knock(9, 620, 0.4, 0.9, 0.2, 0.7), 1.4)] + [(float(r.exponential(0.09)), knock(20 + i, float(r.uniform(900, 2600)), 0.2, 1.2, 0.08, 0.5), float(r.uniform(0.2, 0.7))) for i in range(14)]
    return master(roomy(seq(0.7, 3, *parts_), 8, 0.8), 1.4)


def clink():
    """Granate schlägt auf und rollt"""
    x = seq(0.9, 4, (0, knock(41, 1650, 0.2, 0.9, 0.16, 1.0), 1.2), (0.21, knock(42, 1720, 0.15, 0.9, 0.14, 0.9), 0.7), (0.34, knock(43, 1600, 0.1, 0.9, 0.12, 0.8), 0.45), (0.42, knock(44, 1690, 0.1, 0.9, 0.12, 0.8), 0.3), (0.46, scrape(45, 0.36, 300, 2600, 'down'), 0.22))
    return master(roomy(x, 46, 0.8), 1.3)


def flag(kind):
    """Drei klare Signale: genommen (steigt), erobert (Akkord), verloren (fällt)"""
    notes = {'Taken': [(0, 392, 1), (0.12, 587, 1)], 'Score': [(0, 392, 0.8), (0.12, 494, 0.8), (0.24, 587, 0.9), (0.38, 784, 1.2)], 'Lost': [(0, 523, 1), (0.16, 370, 1.1)]}[kind]
    sec = 1.5
    x = np.zeros(int(sec * SR))
    for at, f, g in notes:
        s = T(0.9)
        y = sum(np.sin(2 * np.pi * f * k * s + 0.4 * np.sin(2 * np.pi * 5 * s)) * a * np.exp(-s * (3.5 + k)) for k, a in ((1, 0.7), (2, 0.45), (3, 0.28), (4, 0.14)))
        put(x, y * (1 - np.exp(-s * 120)), at, g)
    ir = outdoor(1.2, 5, 0.8, [], 61)
    out = wet(x, ir, 0.4)
    out[:len(x)] += x[:, None]
    return master(out, 1.3)


def all_sounds():
    out = {}
    for g, p in GUNS.items():
        for i in range(4 if g == 'rifle' else 3):
            out[f'{g}{i + 1}'] = lambda p=p, i=i, g=g: shot(p, 1000 * (i + 1) + len(g))
    for k, f in MECH.items():
        if k not in ('slide', 'slide2'):
            out[k] = lambda f=f: master(f(31), 1.4)
    for i in range(3):
        out[f'casing{i + 1}'] = lambda i=i: master(casing(50 + i), 1.1)
    out['hull'] = lambda: master(casing(60, 1500, 2.6), 1.2)
    out['explosion'] = explosion
    out['whoosh'] = whoosh
    out['hit1'], out['hit2'] = (lambda: body_hit(70)), (lambda: body_hit(71))
    out['head'] = lambda: body_hit(72, True)
    out['zap'], out['crackle'] = zap, crackle
    out['iceThrow'], out['iceHit'], out['freeze'] = (lambda: ice('throw')), (lambda: ice('hit')), (lambda: ice('freeze'))
    out['plate1'], out['plate2'] = (lambda: plate(81, 1.0)), (lambda: plate(82, 0.8))
    out['shieldUp'], out['shieldDown'] = (lambda: shield(True)), (lambda: shield(False))
    out['pinPull'] = lambda: master(roomy(seq(0.3, 9, (0, scrape(9, 0.07, 1800, 9000, 'up'), 0.6), (0.07, knock(47, 2900, 0.15, 1.3, 0.12, 1.0), 1.0), (0.12, knock(48, 3300, 0.1, 1.3, 0.1, 0.9), 0.5)), 9, 0.6), 1.2)
    out['clink'] = clink
    for k in ('Taken', 'Score', 'Lost'):
        out[f'flag{k}'] = lambda k=k: flag(k)
    for i in (1, 2, 3, 4):
        out[f'sting{i}'] = lambda i=i: sting(i)
    return out


if __name__ == '__main__':
    import lameenc
    os.makedirs(OUT, exist_ok=True)
    total = 0
    for name, f in all_sounds().items():
        if len(sys.argv) > 1 and name not in sys.argv[1:]:
            continue
        x = f()
        e = lameenc.Encoder()
        e.silence()
        e.set_bit_rate(128 if x.shape[0] > 0.6 * SR else 112)
        e.set_in_sample_rate(SR)
        e.set_channels(2)
        e.set_quality(2)
        data = e.encode((np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes()) + e.flush()
        open(os.path.join(OUT, name + '.mp3'), 'wb').write(data)
        total += len(data)
        # Kennwerte zum Prüfen ohne Ohren
        m = x.mean(1)
        sp = np.abs(np.fft.rfft(m)) ** 2
        fr = np.fft.rfftfreq(len(m), 1 / SR)
        c = np.cumsum(sp) / sp.sum()
        en = np.cumsum(m ** 2) / (m ** 2).sum()
        print(f'{name:10s} {len(m) / SR:4.2f} s  {len(data) // 1024:3d} KB  Spitze bei {np.abs(m).argmax() / SR * 1000:5.1f} ms  Median {fr[np.searchsorted(c, .5)]:5.0f} Hz  90% unter {fr[np.searchsorted(c, .9)]:5.0f} Hz  80% Energie nach {np.searchsorted(en, .8) / SR * 1000:4.0f} ms  RMS50 {np.sqrt((m[:2205] ** 2).mean()):.2f}')
    print(f'zusammen {total // 1024} KB')
