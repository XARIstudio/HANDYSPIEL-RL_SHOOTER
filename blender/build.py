"""Baut die Waffen: python blender/build.py [Name ...] [--size 2048] [--out Ordner]

Braucht die Python-Module „bpy“ und „pillow“ (pip install bpy pillow) oder Blender selbst:
blender -b -P blender/build.py -- pistol
"""
import importlib, os, sys, time

here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, here)
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
size, out, names = 2048, os.path.join(here, '..', 'src', 'assets', 'models'), []
while argv:
    a = argv.pop(0)
    if a == '--size':
        size = int(argv.pop(0))
    elif a == '--out':
        out = argv.pop(0)
    else:
        names.append(a)
import lib
from shrink import shrink

for n in names or ['pistol', 'rifle', 'shotgun', 'sniper', 'grenade']:
    t = time.time()
    lib.reset()
    importlib.import_module(n).build()
    print(f'{n}: Form fertig nach {time.time() - t:.1f} s', flush=True)
    path = os.path.abspath(os.path.join(out, n + '.glb'))
    lib.bake_and_export(n, size, path)
    shrink(path)
    print(f'{n}: fertig nach {time.time() - t:.1f} s', flush=True)
