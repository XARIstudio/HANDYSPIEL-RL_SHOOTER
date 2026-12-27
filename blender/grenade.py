"""Handgranate: glatter Stahlkörper mit Naht, Zünder, Sicherungsbügel (lever) und Splint mit Ring (pin). Erfundenes Modell."""
import math
from lib import *


def build():
    part('body')
    # Körper: zwei Halbschalen, dazwischen eine Rille
    R, H = 0.0318, 0.0335
    prof = []
    for i in range(0, 41):
        a = math.pi * i / 40
        y, r = -math.cos(a) * H, math.sin(a) ** 0.86 * R
        if y > 0.0275:
            break
        if abs(y) < 0.0013:
            r -= 0.0009
        prof.append((y, max(r, 0)))
    lathe('olive', [(-H, 0.0)] + prof[1:] + [(0.0278, 0.0125)], n=72, axis='y', smooth=30)
    lathe('olive', [(-0.0016, R - 0.0004), (-0.0013, R + 0.0006), (0.0013, R + 0.0006), (0.0016, R - 0.0004)], n=72, axis='y')
    # Hals und Zünderkopf
    lathe('phos', [(0.0262, 0.0128), (0.0270, 0.0136), (0.0300, 0.0136), (0.0308, 0.0128)], n=6, axis='y', smooth=20)
    rod('alu', 0.0305, 0.0425, 0.0098, axis='y', c=0.0007)
    lathe('alu', [(0.0330, 0.0098), (0.0334, 0.0106), (0.0344, 0.0106), (0.0348, 0.0098)], n=48, axis='y')
    box('alu', 0.0010, 0.0452, 0, 0.0215, 0.0082, 0.0128, 0.0014)
    for s in (-1, 1):
        box('alu', 0.0105, 0.0480, s * 0.0056, 0.0085, 0.0090, 0.0020, 0.0006)
    rod('steel', -0.0082, 0.0082, 0.0015, 0.0118, 0.0495, axis='z', c=0.0003, n=20)
    # Helle Beschriftung ohne echte Bezeichnung
    text('paint', 'RL-5', -0.0105, 0.0085, 0.0312, 0.0062, 1)

    part('lever')
    # Bügel: Blech liegt oben auf und läuft außen am Körper entlang
    top = [(0.0135, 0.0528), (0.0020, 0.0532), (-0.0100, 0.0524), (-0.0180, 0.0478), (-0.0262, 0.0372), (-0.0325, 0.0232), (-0.0352, 0.0080), (-0.0350, -0.0080), (-0.0322, -0.0205)]
    t = 0.0011
    inner = []
    for i, p in enumerate(top):
        a, b = top[max(0, i - 1)], top[min(len(top) - 1, i + 1)]
        dx, dy = b[0] - a[0], b[1] - a[1]
        n = math.hypot(dx, dy)
        inner.append((p[0] - dy / n * t, p[1] + dx / n * t))
    poly('olive', [(x, y, 0.004 if 0 < i < len(top) - 1 else 0) for i, (x, y) in enumerate(top)] + [(x, y, 0.004 if 0 < i < len(top) - 1 else 0) for i, (x, y) in reversed(list(enumerate(inner)))], 0.0112, 0.0003, seg=2)
    # Umgebogene Kanten machen das Blech steif
    for s in (-1, 1):
        poly('olive', [(0.0135, 0.0530), (-0.0100, 0.0527), (-0.0182, 0.0480), (-0.0215, 0.0438), (-0.0190, 0.0428), (-0.0160, 0.0458), (-0.0090, 0.0492), (0.0135, 0.0492)], 0.0009, 0.0002, s * 0.0058)

    part('pin')
    rod('steel', -0.0125, 0.0120, 0.0011, -0.0030, 0.0458, axis='z', c=0.0002, n=16)
    # Ring hängt rechts am Splint
    k = 0.0118
    pts = [(-0.0030 + math.cos(a) * k, 0.0458 - k + math.sin(a) * k, 0.0128 + (1 - math.sin(a)) * 0.0012) for a in [2 * math.pi * i / 16 + math.pi / 2 for i in range(17)]]
    wire('steel', pts, 0.00095, 12)
    # Aufgebogene Enden links
    wire('steel', [(-0.0030, 0.0458, -0.0120), (-0.0050, 0.0452, -0.0140), (-0.0085, 0.0440, -0.0146)], 0.0007, 8)
