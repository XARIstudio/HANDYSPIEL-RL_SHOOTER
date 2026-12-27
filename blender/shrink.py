"""Verkleinert Rauheits- und Reliefbild in einer GLB auf die Hälfte. Das spart viel Grafikspeicher am Handy.

python blender/shrink.py datei.glb ...
"""
import io, json, struct, sys
from PIL import Image


def shrink(path, limit=1024, quality=88):
    raw = open(path, 'rb').read()
    n = struct.unpack('<I', raw[12:16])[0]
    doc = json.loads(raw[20:20 + n])
    data = raw[20 + n + 8:]
    small = set()
    for m in doc['materials']:
        for ref in (m.get('normalTexture'), m.get('pbrMetallicRoughness', {}).get('metallicRoughnessTexture')):
            if ref:
                t = doc['textures'][ref['index']]
                small.add(t.get('extensions', {}).get('EXT_texture_webp', t).get('source'))
    views = doc['bufferViews']
    parts = [data[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']] for v in views]
    for i in small:
        v = doc['images'][i]['bufferView']
        im = Image.open(io.BytesIO(parts[v])).convert('RGB')
        if im.width > limit:
            b = io.BytesIO()
            im.resize((limit, limit), Image.LANCZOS).save(b, 'WEBP', quality=quality, method=6)
            parts[v] = b.getvalue()
    out = bytearray()
    for v, p in zip(views, parts):
        out += b'\0' * (-len(out) % 4)
        v['byteOffset'], v['byteLength'] = len(out), len(p)
        out += p
    out += b'\0' * (-len(out) % 4)
    doc['buffers'][0]['byteLength'] = len(out)
    js = json.dumps(doc, separators=(',', ':')).encode()
    js += b' ' * (-len(js) % 4)
    with open(path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, 12 + 8 + len(js) + 8 + len(out)))
        f.write(struct.pack('<I4s', len(js), b'JSON') + js)
        f.write(struct.pack('<I4s', len(out), b'BIN\0') + out)
    print(f'{path.split("/")[-1]}: {len(raw) // 1024} -> {(len(js) + len(out)) // 1024} KB')


if __name__ == '__main__':
    for p in sys.argv[1:]:
        shrink(p)
