"""Werkzeugkasten für die Waffen: Formen, Materialien, Texturen backen, GLB schreiben.

Koordinaten wie im Spiel: x = nach vorne, y = oben, z = rechts, in Metern.
"""
import math, os
import bpy, bmesh
from mathutils import Matrix, Vector

M = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))  # Spiel -> Blender
parts = {}
_part = ['body']


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    parts.clear()
    part('body')


def part(name):
    _part[0] = name
    parts.setdefault(name, [])


def _mesh_ob(name, me):
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def _eval(ob):
    """Modifier anwenden"""
    dg = bpy.context.evaluated_depsgraph_get()
    dg.update()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    ob.modifiers.clear()
    old = ob.data
    ob.data = me
    if old.users == 0:
        bpy.data.meshes.remove(old)
    return ob


def _from_curve(cu):
    ob = _mesh_ob('c', cu)
    dg = bpy.context.evaluated_depsgraph_get()
    dg.update()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    bpy.data.objects.remove(ob)
    bpy.data.curves.remove(cu)
    return me


def fillet(pts, seg=6):
    """Punkte (x, y) oder (x, y, radius): Ecken mit Radius abrunden"""
    out, n = [], len(pts)
    for i, p in enumerate(pts):
        r = p[2] if len(p) > 2 else 0
        a, b, c = Vector(pts[i - 1][:2]), Vector(p[:2]), Vector(pts[(i + 1) % n][:2])
        if r <= 0:
            out.append(tuple(b))
            continue
        u, v = (a - b).normalized(), (c - b).normalized()
        ang = u.angle(v)
        if ang > 3.1:
            out.append(tuple(b))
            continue
        d = min(r / math.tan(ang / 2), (a - b).length * 0.49, (c - b).length * 0.49)
        r2 = d * math.tan(ang / 2)
        ctr = b + (u + v).normalized() * (r2 / math.sin(ang / 2))
        s, e = b + u * d - ctr, b + v * d - ctr
        a0, a1 = math.atan2(s.y, s.x), math.atan2(e.y, e.x)
        da = (a1 - a0 + math.pi) % (2 * math.pi) - math.pi
        k = max(2, int(seg * abs(da) / 1.57) + 1)
        for j in range(k + 1):
            t = a0 + da * j / k
            out.append((ctr.x + math.cos(t) * r2, ctr.y + math.sin(t) * r2))
    return out


def _prism(outline, holes, depth):
    """Fläche mit Löchern in der xy-Ebene, z von -depth/2 bis depth/2"""
    cu = bpy.data.curves.new('c', 'CURVE')
    cu.dimensions = '2D'
    cu.fill_mode = 'BOTH'
    cu.extrude = depth / 2
    for loop in [outline] + holes:
        sp = cu.splines.new('POLY')
        sp.points.add(len(loop) - 1)
        for q, p in zip(sp.points, loop):
            q.co = (p[0], p[1], 0, 1)
        sp.use_cyclic_u = True
    me = _from_curve(cu)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.dissolve_limit(bm, angle_limit=0.002, verts=bm.verts, edges=bm.edges)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    return _mesh_ob('p', me)


def _place(ob, m):
    ob.data.transform(M @ m)
    return ob


def _volume(ob):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    v = abs(bm.calc_volume())
    bm.free()
    return v


def _bevel(ob, width, seg):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=2e-6)
    bmesh.ops.dissolve_limit(bm, angle_limit=0.002, verts=bm.verts, edges=bm.edges)
    bm.to_mesh(ob.data)
    bm.free()
    md = ob.modifiers.new('v', 'BEVEL')
    md.width = width
    md.segments = seg
    md.limit_method = 'ANGLE'
    md.angle_limit = math.radians(38)
    md.use_clamp_overlap = False
    _eval(ob)


def _add(ob, mat, bev=0.0, cuts=(), seg=2, smooth=40):
    # Erst runden, dann ausschneiden. Die Kanten der Schnitte rundet das Backen.
    # Überschneidet sich das Netz dabei selbst, geht das Ausschneiden schief: kleiner runden.
    raw = ob.data.copy()
    for k in (1, 0.7, 0.45, 0.25, 0):
        if bev * k:
            _bevel(ob, bev * k, seg)
        full = _volume(ob)
        for c in cuts:
            md = ob.modifiers.new('b', 'BOOLEAN')
            md.object = c
            md.operation = 'DIFFERENCE'
            md.solver = 'EXACT'
            _eval(ob)
        if not cuts or 0.25 < _volume(ob) / full < 1.001:
            break
        ob.data = raw.copy()
    else:
        raise RuntimeError(f'Ausschneiden ging schief ({mat})')
    if k < 1:
        print(f'Hinweis: {mat} nur mit {bev * k * 1000:.1f} mm gerundet')
    for c in cuts:
        bpy.data.objects.remove(c)
    ob.data.materials.clear()
    ob.data.materials.append(material(mat))
    for f in ob.data.polygons:
        f.material_index = 0
    ob.data.shade_smooth()
    ob.data.set_sharp_from_angle(angle=math.radians(smooth))
    # Große Flächen sollen eben wirken, nur die Fasen runden
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bm.to_mesh(ob.data)
    bm.free()
    md = ob.modifiers.new('w', 'WEIGHTED_NORMAL')
    md.keep_sharp = True
    md.weight = 80
    _eval(ob)
    parts[_part[0]].append(ob)
    return ob


# ---------- Formen ----------

def poly(mat, pts, w, bev=0.0008, z=0, holes=(), cuts=(), seg=2):
    """Seitenansicht, w breit"""
    ob = _prism(fillet(pts), [fillet(h) for h in holes], w)
    return _add(_place(ob, Matrix.Translation((0, 0, z))), mat, bev, cuts, seg)


# Querschnitt (z, y) entlang x
_X = Matrix(((0, 0, 1, 0), (0, 1, 0, 0), (1, 0, 0, 0), (0, 0, 0, 1)))


def bar(mat, sec, x0, x1, bev=0.0008, holes=(), cuts=(), seg=2):
    ob = _prism(fillet(sec), [fillet(h) for h in holes], x1 - x0)
    ob.data.transform(Matrix.Translation(((x0 + x1) / 2, 0, 0)) @ _X)
    ob.data.flip_normals()
    return _add(_place(ob, Matrix()), mat, bev, cuts, seg)


def _box(x, y, z, lx, ly, lz, rot=0, rx=0, ry=0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    me = bpy.data.meshes.new('b')
    bm.to_mesh(me)
    bm.free()
    ob = _mesh_ob('b', me)
    m = Matrix.Translation((x, y, z)) @ Matrix.Rotation(math.radians(rot), 4, 'Z') @ Matrix.Rotation(math.radians(ry), 4, 'Y') @ Matrix.Rotation(math.radians(rx), 4, 'X') @ Matrix.Diagonal((lx, ly, lz, 1))
    return _place(ob, m)


def box(mat, x, y, z, lx, ly, lz, bev=0.0006, rot=0, rx=0, ry=0, cuts=(), seg=2):
    return _add(_box(x, y, z, lx, ly, lz, rot, rx, ry), mat, bev, cuts, seg)


def _slot(x, y, z, lx, ly, lz, r=None):
    """Langloch durch die Seite"""
    r = min(lx, ly) / 2 * 0.98 if r is None else r
    a, b = lx / 2, ly / 2
    ob = _prism(fillet([(x - a, y - b, r), (x + a, y - b, r), (x + a, y + b, r), (x - a, y + b, r)], 5), [], lz)
    return _place(ob, Matrix.Translation((0, 0, z)))


def _slot_top(x, y, z, lx, ly, lz):
    """Langloch von oben"""
    r = min(lx, lz) / 2 * 0.98
    a, b = lx / 2, lz / 2
    ob = _prism(fillet([(-a, -b, r), (a, -b, r), (a, b, r), (-a, b, r)], 5), [], ly)
    return _place(ob, Matrix.Translation((x, y, z)) @ Matrix.Rotation(math.radians(90), 4, 'X'))


def join_cut(cuts):
    """Viele Schnittkörper, die sich nicht berühren, zu einem zusammenfassen"""
    bm = bmesh.new()
    for c in cuts:
        bm.from_mesh(c.data)
        bpy.data.objects.remove(c)
    me = bpy.data.meshes.new('n')
    bm.to_mesh(me)
    bm.free()
    return _mesh_ob('n', me)


def _cut_poly(pts, w, z=0):
    return _place(_prism(fillet(pts), [], w), Matrix.Translation((0, 0, z)))


def _rev(prof, y, z, n, teeth, axis):
    """Drehteil: prof = [(entlang, radius)]"""
    bm = bmesh.new()
    rings = []
    for a, r in prof:
        if r <= 1e-6:
            rings.append([bm.verts.new((a, 0, 0))])
            continue
        ring = []
        for i in range(n):
            t = 2 * math.pi * i / n
            q = r - (teeth[1] if teeth and i % 4 in (2, 3) else 0)
            ring.append(bm.verts.new((a, q * math.cos(t), q * math.sin(t))))
        rings.append(ring)
    for p, q in zip(rings, rings[1:]):
        for i in range(n):
            j = (i + 1) % n
            f = [p[i % len(p)], p[j % len(p)], q[j % len(q)], q[i % len(q)]]
            f = list(dict.fromkeys(f))
            if len(f) > 2:
                bm.faces.new(f)
    for r in (rings[0], rings[-1]):
        if len(r) > 2:
            bm.faces.new(r)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new('r')
    bm.to_mesh(me)
    bm.free()
    m = {'x': Matrix.Translation((0, y, z)), 'y': Matrix.Translation((y, 0, z)) @ Matrix.Rotation(math.radians(90), 4, 'Z'), 'z': Matrix.Translation((y, z, 0)) @ Matrix.Rotation(math.radians(-90), 4, 'Y')}[axis]
    return _place(_mesh_ob('r', me), m)


def lathe(mat, prof, y=0, z=0, n=48, teeth=None, axis='x', cuts=(), bev=0, smooth=32):
    """axis x: (y, z) ist die Achse. axis y/z: die beiden Werte sind x und die andere Lage."""
    return _add(_rev(prof, y, z, n, teeth, axis), mat, bev, cuts, 2, smooth)


def rod(mat, a, b, r, y=0, z=0, axis='x', c=0.0004, n=40, cuts=(), teeth=None):
    """Stange mit gefasten Enden"""
    return lathe(mat, [(a, r - c), (a + c, r), (b - c, r), (b, r - c)], y, z, n, teeth, axis, cuts)


def pipe(mat, a, b, r, ri, y=0, z=0, axis='x', c=0.0005, n=40, cuts=(), depth=None):
    """Rohr, vorne offen (Bohrung depth tief, sonst durchgehend sichtbar dunkel)"""
    d = depth or min(0.02, b - a)
    return lathe(mat, [(a, r - c), (a + c, r), (b - c, r), (b, r - c), (b, ri + c / 2), (b - c, ri), (b - d, ri), (b - d, 0)], y, z, n, None, axis, cuts)


def loft(mat, st, n=32, sub=1, caps=True, cuts=(), smooth=60):
    """Haut über Querschnitte: (x, y, Winkel, halbe Tiefe vorne, hinten, halbe Breite, Exponent)"""
    bm = bmesh.new()
    rings = []
    for x, y, ang, f, b, w, e in st:
        u = Vector((math.cos(math.radians(ang)), math.sin(math.radians(ang)), 0))
        ring = []
        for i in range(n):
            t = 2 * math.pi * i / n
            c, s = math.cos(t), math.sin(t)
            k = f if c > 0 else b
            p = Vector((x, y, 0)) + u * (math.copysign(abs(c) ** (2 / e), c) * k)
            p.z = math.copysign(abs(s) ** (2 / e), s) * w
            ring.append(bm.verts.new(p))
        rings.append(ring)
    for p, q in zip(rings, rings[1:]):
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((p[i], p[j], q[j], q[i]))
    if caps:
        for r in (rings[0], rings[-1]):
            bm.faces.new(r)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new('l')
    bm.to_mesh(me)
    bm.free()
    ob = _place(_mesh_ob('l', me), Matrix())
    if sub:
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        cl = bm.edges.layers.float.new('crease_edge') if 'crease_edge' not in bm.edges.layers.float else bm.edges.layers.float['crease_edge']
        for f in bm.faces:
            if len(f.verts) > 4:
                for e in f.edges:
                    e[cl] = 0.75
        bm.to_mesh(ob.data)
        bm.free()
        md = ob.modifiers.new('s', 'SUBSURF')
        md.levels = md.render_levels = sub
        _eval(ob)
    return _add(ob, mat, 0, cuts, 2, smooth)


def wire(mat, pts, r, n=16):
    """Gebogene Stange durch Punkte"""
    cu = bpy.data.curves.new('w', 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = r
    cu.bevel_resolution = n // 4
    cu.use_fill_caps = True
    sp = cu.splines.new('BEZIER')
    sp.bezier_points.add(len(pts) - 1)
    for b, p in zip(sp.bezier_points, pts):
        b.co = p
        b.handle_left_type = b.handle_right_type = 'AUTO'
    cu.resolution_u = 8
    me = _from_curve(cu)
    return _add(_place(_mesh_ob('w', me), Matrix()), mat)


def ball(mat, x, y, z, r):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=28, v_segments=18, radius=r)
    me = bpy.data.meshes.new('s')
    bm.to_mesh(me)
    bm.free()
    return _add(_place(_mesh_ob('s', me), Matrix.Translation((x, y, z))), mat)


def rail(mat, x0, x1, y, w=0.0212, z=0):
    """Schiene mit echten Quernuten, y = Unterkante"""
    pitch = 0.01001
    n = int((x1 - x0) / pitch)
    cuts = [_box(x0 + 0.0052 + i * pitch, y + 0.0062, z, 0.0052, 0.0060, 0.04) for i in range(n)]
    h = w / 2
    sec = [(z - h + 0.0028, y), (z + h - 0.0028, y), (z + h - 0.0028, y + 0.0030), (z + h, y + 0.0056), (z + h - 0.0026, y + 0.0086), (z - h + 0.0026, y + 0.0086), (z - h, y + 0.0056), (z - h + 0.0028, y + 0.0030)]
    return bar(mat, sec, x0, x1, 0.0003, cuts=[join_cut(cuts)], seg=1)


def screw(mat, x, y, z, r, side, h=0.0014, kind='hex'):
    """Schraubenkopf auf der Seite (side = +1 rechts, -1 links)"""
    a, b = sorted((z, z + side * h))
    c = _rev([(z + side * h * 0.25, r * 0.52), (z + side * h * 2, r * 0.52)] if side > 0 else [(z + side * h * 2, r * 0.52), (z + side * h * 0.25, r * 0.52)], x, y, 6, None, 'z') if kind == 'hex' else _box(x, y, z + side * h, r * 2.4, r * 0.28, h * 1.2, 25)
    e = min(0.0004, h * 0.4)
    prof = [(a, r), (b - e, r), (b, r - e)] if side > 0 else [(a, r - e), (a + e, r), (b, r)]
    return lathe(mat, prof, x, y, 28, None, 'z', [c])


def text(mat, s, x, y, z, size, side=-1, rot=0):
    """Feine Schrift auf der Seite"""
    cu = bpy.data.curves.new('t', 'FONT')
    cu.body = s
    cu.size = size
    cu.resolution_u = 2
    cu.extrude = 0.00004
    cu.space_character = 1.12
    me = _from_curve(cu)
    m = Matrix.Translation((x, y, z)) @ Matrix.Rotation(math.radians(rot), 4, 'Z')
    if side < 0:
        m = m @ Matrix.Rotation(math.pi, 4, 'Y')
    return _add(_place(_mesh_ob('t', me), m), mat)


# ---------- Materialien ----------
# farbe, abgeriebene farbe, metall, rauheit, abrieb 0..1, körnung (Höhe in mm), sonderform
MATS = {
    'slide': ((0.028, 0.029, 0.032), (0.36, 0.36, 0.37), 0.75, 0.40, 0.55, 0.010, None),
    'alu': ((0.030, 0.031, 0.033), (0.42, 0.42, 0.43), 0.55, 0.47, 0.55, 0.016, None),
    'phos': ((0.040, 0.041, 0.043), (0.30, 0.30, 0.31), 0.70, 0.52, 0.45, 0.018, None),
    'blued': ((0.030, 0.034, 0.045), (0.40, 0.40, 0.41), 0.92, 0.27, 0.50, 0.004, None),
    'steel': ((0.46, 0.46, 0.47), (0.62, 0.62, 0.63), 1.0, 0.30, 0.35, 0.004, 'brushed'),
    'polymer': ((0.020, 0.020, 0.021), (0.060, 0.060, 0.061), 0.0, 0.56, 0.35, 0.030, None),
    'stipple': ((0.017, 0.017, 0.018), (0.050, 0.050, 0.050), 0.0, 0.66, 0.40, 0.0, 'stipple'),
    'rubber': ((0.014, 0.014, 0.014), (0.045, 0.045, 0.045), 0.0, 0.80, 0.25, 0.040, None),
    'sand': ((0.165, 0.120, 0.072), (0.36, 0.28, 0.18), 0.0, 0.58, 0.35, 0.030, None),
    'sandgrip': ((0.150, 0.108, 0.064), (0.34, 0.26, 0.17), 0.0, 0.66, 0.40, 0.0, 'stipple'),
    'olive': ((0.062, 0.068, 0.040), (0.24, 0.24, 0.22), 0.10, 0.60, 0.55, 0.030, None),
    'wood': ((0.150, 0.058, 0.022), (0.230, 0.105, 0.045), 0.0, 0.33, 0.35, 0.0, 'wood'),
    'brass': ((0.60, 0.40, 0.14), (0.75, 0.56, 0.26), 1.0, 0.27, 0.40, 0.003, None),
    'red': ((0.30, 0.020, 0.014), (0.42, 0.09, 0.07), 0.0, 0.40, 0.30, 0.010, None),
    'paint': ((0.55, 0.55, 0.53), (0.30, 0.30, 0.30), 0.0, 0.60, 0.30, 0.0, None),
    'dark': ((0.004, 0.004, 0.004), (0.004, 0.004, 0.004), 0.0, 0.90, 0.0, 0.0, None),
}
# Bleiben eigene Materialien und werden im Spiel ersetzt
PLAIN = {'glass': (0.1, 0.16, 0.24), 'dot': (1, 0.05, 0.03), 'tritium': (0.6, 1, 0.5)}


def material(name):
    mat = bpy.data.materials.get(name)
    if mat:
        return mat
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    if name in PLAIN:
        mat.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (*PLAIN[name], 1)
        return mat
    base, worn, metal, rough, wear, grain, special = MATS[name]
    t = mat.node_tree
    N, L = t.nodes, t.links
    N.clear()

    def node(kind, **kw):
        n = N.new(kind)
        for k, v in kw.items():
            if hasattr(n, k):
                setattr(n, k, v)
            else:
                n.inputs[k].default_value = v
        return n

    def math_(op, a, b=0.0, clamp=False):
        n = node('ShaderNodeMath', operation=op, use_clamp=clamp)
        for i, v in enumerate((a, b)):
            if isinstance(v, (int, float)):
                n.inputs[i].default_value = v
            else:
                L.new(v, n.inputs[i])
        return n.outputs[0]

    def ramp(v, lo, hi):
        n = node('ShaderNodeMapRange', interpolation_type='SMOOTHSTEP')
        L.new(v, n.inputs['Value'])
        n.inputs['From Min'].default_value = lo
        n.inputs['From Max'].default_value = hi
        return n.outputs[0]

    def mix(f, a, b):
        n = node('ShaderNodeMix', data_type='RGBA')
        L.new(f, n.inputs[0]) if not isinstance(f, (int, float)) else setattr(n.inputs[0], 'default_value', f)
        for i, v in ((6, a), (7, b)):
            if isinstance(v, tuple):
                n.inputs[i].default_value = (*v, 1)
            else:
                L.new(v, n.inputs[i])
        return n.outputs[2]

    pos = node('ShaderNodeNewGeometry')

    def noise(scale, detail=4.0, stretch=None, dist=0.0):
        n = node('ShaderNodeTexNoise')
        n.inputs['Scale'].default_value = scale
        n.inputs['Detail'].default_value = detail
        n.inputs['Distortion'].default_value = dist
        if stretch:
            m = node('ShaderNodeVectorMath', operation='MULTIPLY')
            L.new(pos.outputs['Position'], m.inputs[0])
            m.inputs[1].default_value = stretch
            L.new(m.outputs[0], n.inputs['Vector'])
        else:
            L.new(pos.outputs['Position'], n.inputs['Vector'])
        return n.outputs[0]

    # Kanten finden: abgerundete gegen echte Normale
    bev = node('ShaderNodeBevel', samples=8)
    bev.inputs['Radius'].default_value = 0.0011
    dot = node('ShaderNodeVectorMath', operation='DOT_PRODUCT')
    L.new(bev.outputs[0], dot.inputs[0])
    L.new(pos.outputs['Normal'], dot.inputs[1])
    edge = ramp(math_('SUBTRACT', 1.0, dot.outputs['Value']), 0.008, 0.10)
    ao_wide = node('ShaderNodeAmbientOcclusion', samples=16)
    ao_wide.inputs['Distance'].default_value = 0.035
    ao = ao_wide.outputs['AO']
    outside = ramp(ao, 0.45, 0.85)  # In Ecken reibt nichts ab

    patchy = ramp(noise(95, 6), 0.42, 0.66)
    fine = ramp(noise(620, 3), 0.40, 0.62)
    scratch = ramp(noise(60, 2, (6, 60, 14), 0.4), 0.735, 0.765)
    scratch2 = ramp(noise(48, 2, (40, 7, 9), 0.6), 0.745, 0.77)
    worn_f = math_('MULTIPLY', math_('MULTIPLY', edge, outside), math_('ADD', math_('MULTIPLY', patchy, 0.85), math_('MULTIPLY', fine, 0.25)))
    marks = math_('MULTIPLY', math_('MULTIPLY', math_('MAXIMUM', scratch, scratch2), 0.32), ramp(noise(22, 2), 0.45, 0.65))
    worn_f = math_('MULTIPLY', math_('MAXIMUM', worn_f, marks), wear * 1.9, True)
    cloudy = noise(28, 6)

    vary = mix(ramp(cloudy, 0.3, 0.7), tuple(c * 0.82 for c in base), tuple(c * 1.2 for c in base))
    height = None
    r_add = 0.0
    if special == 'wood':
        ring = noise(52, 5, (0.13, 4.6, 4.6), 0.55)
        pore = ramp(noise(190, 3, (0.05, 7, 7)), 0.54, 0.70)
        vary = mix(ramp(ring, 0.34, 0.66), (0.070, 0.026, 0.011), (0.205, 0.088, 0.036))
        vary = mix(math_('MULTIPLY', pore, 0.55), vary, (0.028, 0.010, 0.005))
        height = math_('MULTIPLY', pore, -0.03)
    elif special == 'brushed':
        r_add = math_('MULTIPLY', math_('SUBTRACT', noise(500, 2, (0.05, 1, 1)), 0.5), 0.25)
        height = math_('MULTIPLY', noise(700, 2, (0.04, 1, 1)), 0.004)
    elif special == 'stipple':
        v = node('ShaderNodeTexVoronoi', feature='F1')
        v.inputs['Scale'].default_value = 720
        v.inputs['Randomness'].default_value = 0.55
        L.new(pos.outputs['Position'], v.inputs['Vector'])
        dome = ramp(v.outputs['Distance'], 0.62, 0.12)
        height = math_('MULTIPLY', dome, 0.22)
        vary = mix(math_('MULTIPLY', dome, 0.6), vary, tuple(c * 1.7 for c in base))
    if grain:
        g = math_('MULTIPLY', noise(1500, 2), grain)
        height = g if height is None else math_('ADD', height, g)

    col = mix(worn_f, vary, worn)
    # Staub und Fett in den Ecken
    dirt = math_('MULTIPLY', math_('SUBTRACT', 1.0, ramp(ao, 0.15, 0.7)), math_('ADD', 0.25, math_('MULTIPLY', patchy, 0.5)))
    if name != 'dark':
        col = mix(math_('MULTIPLY', dirt, 0.35), col, (0.050, 0.043, 0.034))
    smudge = math_('MULTIPLY', math_('SUBTRACT', cloudy, 0.5), 0.34)
    r = math_('ADD', math_('ADD', rough, smudge), math_('MULTIPLY', dirt, 0.18))
    if not isinstance(r_add, float):
        r = math_('ADD', r, r_add)
    r = math_('SUBTRACT', r, math_('MULTIPLY', worn_f, 0.12), True)
    mt = math_('ADD', metal, math_('MULTIPLY', worn_f, (1 - metal) if metal > 0.05 else 0.0), True)

    em_c = node('ShaderNodeEmission', name='em_color')
    L.new(col, em_c.inputs[0])
    cmb = node('ShaderNodeCombineColor')
    ao2 = node('ShaderNodeAmbientOcclusion', samples=24)
    ao2.inputs['Distance'].default_value = 0.05
    L.new(math_('POWER', ao2.outputs['AO'], 1.15), cmb.inputs[0])
    L.new(r, cmb.inputs[1])
    L.new(mt, cmb.inputs[2])
    em_o = node('ShaderNodeEmission', name='em_orm')
    L.new(cmb.outputs[0], em_o.inputs[0])
    bs = node('ShaderNodeBsdfPrincipled', name='bsdf')
    if height is not None:
        bp = node('ShaderNodeBump')
        bp.inputs['Distance'].default_value = 0.001
        bp.inputs['Strength'].default_value = 1
        L.new(height, bp.inputs['Height'])
        L.new(bev.outputs[0], bp.inputs['Normal'])
        L.new(bp.outputs[0], bs.inputs['Normal'])
    else:
        L.new(bev.outputs[0], bs.inputs['Normal'])
    node('ShaderNodeOutputMaterial', name='out')
    node('ShaderNodeTexImage', name='bake')
    return mat


# ---------- Backen und Export ----------

def bake_and_export(name, size, out, quality=84):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.use_denoising = False
    sc.view_settings.view_transform = 'Standard'
    sc.render.bake.margin = max(4, size // 256)

    # Teile zusammenfassen
    obs = []
    for pname, lst in parts.items():
        if not lst:
            continue
        bpy.ops.object.select_all(action='DESELECT')
        for o in lst:
            o.select_set(True)
        bpy.context.view_layer.objects.active = lst[0]
        if len(lst) > 1:
            bpy.ops.object.join()
        o = bpy.context.view_layer.objects.active
        o.name = o.data.name = pname
        obs.append(o)

    bpy.ops.object.select_all(action='DESELECT')
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(50), island_margin=0.0, area_weight=0.0, scale_to_bounds=False)
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(margin=2.5 / size, rotate=True, shape_method='AABB')
    bpy.ops.object.mode_set(mode='OBJECT')

    mats = {s.material for o in obs for s in o.material_slots if s.material}
    baked = [m for m in mats if m.name not in PLAIN]
    img = {}
    for key, space in (('color', 'sRGB'), ('orm', 'Non-Color'), ('normal', 'Non-Color')):
        im = bpy.data.images.new(f'{name}_{key}', size, size, alpha=False)
        im.colorspace_settings.name = space
        img[key] = im
        for m in mats:
            t = m.node_tree
            tex = t.nodes.get('bake') or t.nodes.new('ShaderNodeTexImage')
            tex.name = 'bake'
            tex.image = im
            t.nodes.active = tex
            if m in baked:
                src = {'color': 'em_color', 'orm': 'em_orm', 'normal': 'bsdf'}[key]
                t.links.new(t.nodes[src].outputs[0], t.nodes['out'].inputs['Surface'])
        sc.cycles.samples = {'color': 6, 'orm': 8, 'normal': 6}[key]
        bpy.ops.object.bake(type='NORMAL' if key == 'normal' else 'EMIT', use_clear=True)
        im.pack()

    final = bpy.data.materials.new(name)
    final.use_nodes = True
    t = final.node_tree
    bs = t.nodes['Principled BSDF']

    def tex(key):
        n = t.nodes.new('ShaderNodeTexImage')
        n.image = img[key]
        return n.outputs[0]
    t.links.new(tex('color'), bs.inputs['Base Color'])
    sp = t.nodes.new('ShaderNodeSeparateColor')
    t.links.new(tex('orm'), sp.inputs[0])
    t.links.new(sp.outputs[1], bs.inputs['Roughness'])
    t.links.new(sp.outputs[2], bs.inputs['Metallic'])
    nm = t.nodes.new('ShaderNodeNormalMap')
    t.links.new(tex('normal'), nm.inputs['Color'])
    t.links.new(nm.outputs[0], bs.inputs['Normal'])
    for o in obs:
        for s in o.material_slots:
            if s.material in baked:
                s.material = final
        # doppelte Einträge zusammenlegen, sonst gibt es unnötig viele Zeichenaufrufe
        bpy.ops.object.select_all(action='DESELECT')
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        names = [s.material.name for s in o.material_slots]
        first = [names.index(n) for n in names]
        idx = [first[p.material_index] for p in o.data.polygons]
        o.data.polygons.foreach_set('material_index', idx)
        bpy.ops.object.material_slot_remove_unused()
    bpy.ops.object.select_all(action='SELECT')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=True, export_image_format='WEBP', export_image_quality=quality, export_tangents=False, export_animations=False, export_skins=False, export_morph=False)
    tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in obs)
    print(f'{name}: {tris} Dreiecke, {os.path.getsize(out) // 1024} KB, Teile {[o.name for o in obs]}')
