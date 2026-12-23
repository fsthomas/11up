"""Extracts vector art, fonts, timelines, sounds and bitmaps from 11up.swf.

usage: python extract_swf.py path/to/11up.swf path/to/output_dir

Writes <out>/js/assets.js (window.ELEVENUP_ASSETS: shapes, sprites, buttons, texts, fonts,
plus the bitmap and MP3 sounds as base64 so the game also runs from file://).
Standard library only.
"""
import base64
import json
import os
import struct
import sys
import zlib

raw = open(sys.argv[1], 'rb').read()
OUT = sys.argv[2]
d = raw[:8] + (zlib.decompress(raw[8:]) if raw[:1] == b'C' else raw[8:])

# Characters reachable from these are exported; everything else is Flash UI boilerplate.
ROOTS = {108, 112, 150}
ROOT_FRAMES = {1, 2, 15}


def u16(p): return struct.unpack_from('<H', d, p)[0]
def u32(p): return struct.unpack_from('<I', d, p)[0]


def cstr(p):
    e = d.index(b'\0', p)
    return d[p:e].decode('cp1252', 'replace'), e + 1


class Bits:
    def __init__(self, p): self.p, self.b = p, 0

    def u(self, n):
        v = 0
        for _ in range(n):
            v = v << 1 | (d[self.p] >> (7 - self.b)) & 1
            self.b += 1
            if self.b == 8: self.b = 0; self.p += 1
        return v

    def s(self, n):
        v = self.u(n)
        return v - (1 << n) if n and v >> (n - 1) else v

    def align(self):
        if self.b: self.b = 0; self.p += 1
        return self.p


def n2(v):
    v = round(v, 3)
    return int(v) if v == int(v) else v


def rect(p):
    b = Bits(p); n = b.u(5)
    r = [n2(b.s(n) / 20) for _ in range(4)]     # xmin xmax ymin ymax
    return r, b.align()


def matrix(p):
    b = Bits(p); sx = sy = 1; r0 = r1 = 0
    if b.u(1): n = b.u(5); sx = b.s(n) / 65536; sy = b.s(n) / 65536
    if b.u(1): n = b.u(5); r0 = b.s(n) / 65536; r1 = b.s(n) / 65536
    n = b.u(5); tx = b.s(n) / 20; ty = b.s(n) / 20
    return [round(v, 5) for v in (sx, r0, r1, sy, tx, ty)], b.align()


def cxform(p, alpha):
    b = Bits(p); add = b.u(1); mul = b.u(1); n = b.u(4); c = 4 if alpha else 3
    m = [256] * 4; a = [0] * 4
    if mul: m[:c] = [b.s(n) for _ in range(c)]
    if add: a[:c] = [b.s(n) for _ in range(c)]
    return [n2(v / 256) for v in m] + a, b.align()


def color(p, alpha):
    a = d[p + 3] / 255 if alpha else 1
    c = '#%02x%02x%02x' % tuple(d[p:p + 3]) if a == 1 else 'rgba(%d,%d,%d,%s)' % (*d[p:p + 3], n2(a))
    return c, p + (4 if alpha else 3)


def fill_styles(p, ver):
    n = d[p]; p += 1; out = []
    if n == 255 and ver >= 2: n = u16(p); p += 2
    for _ in range(n):
        t = d[p]; p += 1
        if t == 0:
            c, p = color(p, ver >= 3); out.append(c)
        elif t in (0x10, 0x12):
            m, p = matrix(p); k = d[p] & 15; p += 1; st = []
            for _ in range(k):
                r = d[p]; c, p = color(p + 1, ver >= 3); st.append([n2(r / 255), c])
            out.append({'g': 'lin' if t == 0x10 else 'rad', 'm': m, 's': st})
        elif t in (0x40, 0x41, 0x42, 0x43):
            i = u16(p); m, p = matrix(p + 2); out.append({'b': i, 'm': m})
        else: raise ValueError(f'fill type {t:#x}')
    return out, p


def line_styles(p, ver):
    n = d[p]; p += 1; out = []
    if n == 255 and ver >= 2: n = u16(p); p += 2
    for _ in range(n):
        w = u16(p) / 20; c, p = color(p + 2, ver >= 3); out.append([n2(w), c])
    return out, p


def shape_records(p, ver, fills, lines, font=False):
    """Returns ordered draw list: [{'f':fill,'p':path}|{'l':[w,color],'p':path}]"""
    b = Bits(p); nf = b.u(4); nl = b.u(4)
    x = y = 0; f0 = f1 = ln = 0; layers = []; fe = {}; le = {}

    def flush():
        nonlocal fe, le
        for i in sorted(fe):
            layers.append({'f': fills[i - 1] if fills else 0, 'p': join(fe[i])})
        for i in sorted(le): layers.append({'l': lines[i - 1], 'p': join(le[i], False)})
        fe = {}; le = {}

    def edge(e):
        if f0 != f1 or font:
            if f1: fe.setdefault(f1, []).append(e)
            if f0: fe.setdefault(f0, []).append((e[2], e[1], e[0]))
        if ln: le.setdefault(ln, []).append(e)

    while True:
        if b.u(1):
            if b.u(1):
                n = b.u(4) + 2; g = b.u(1); dx = dy = 0
                if g: dx = b.s(n); dy = b.s(n)
                elif b.u(1): dy = b.s(n)
                else: dx = b.s(n)
                s = (x, y); x += dx; y += dy; edge((s, None, (x, y)))
            else:
                n = b.u(4) + 2; s = (x, y)
                c = (x + b.s(n), y + b.s(n)); x = c[0] + b.s(n); y = c[1] + b.s(n)
                edge((s, c, (x, y)))
        else:
            fl = b.u(5)
            if not fl: break
            if fl & 1: n = b.u(5); x = b.s(n); y = b.s(n)
            if fl & 2: f0 = b.u(nf)
            if fl & 4: f1 = b.u(nf)
            if fl & 8: ln = b.u(nl)
            if fl & 16:
                flush(); q = b.align()
                fills, q = fill_styles(q, ver); lines, q = line_styles(q, ver)
                b = Bits(q); nf = b.u(4); nl = b.u(4)
    flush()
    return layers


SCALE = 20


def join(edges, close=True):
    """Chain loose edges into continuous sub-paths."""
    starts = {}
    for i, e in enumerate(edges): starts.setdefault(e[0], []).append(i)
    used = [False] * len(edges); out = []
    fmt = lambda pt: f'{n2(pt[0] / SCALE)} {n2(pt[1] / SCALE)}'
    for i in range(len(edges)):
        if used[i]: continue
        cur = i; begin = edges[i][0]; out.append('M' + fmt(begin))
        while cur is not None:
            used[cur] = True; _, c, e = edges[cur]
            out.append(f'Q{fmt(c)} {fmt(e)}' if c else 'L' + fmt(e))
            if close and e == begin: break
            cur = next((k for k in starts.get(e, []) if not used[k]), None)
        if close: out.append('Z')
    return ''.join(out)


chars = {}      # id -> dict
deps = {}


def place(p, l, state):
    """Apply PlaceObject2 to display list state {depth: entry}"""
    f = d[p]; depth = u16(p + 1); q = p + 3
    e = dict(state.get(depth, {})) if f & 1 else {}
    if f & 2: e['c'] = u16(q); q += 2
    if f & 4: e['m'], q = matrix(q)
    if f & 8: e['x'], q = cxform(q, True)
    if f & 16: e['r'] = u16(q); q += 2
    if f & 32: e['n'], q = cstr(q)
    if f & 64: e['k'] = u16(q); q += 2
    state[depth] = e


def timeline(p, end, root=False):
    frames = []; state = {}; labels = {}
    while p < end:
        h = u16(p); p += 2; c, l = h >> 6, h & 63
        if l == 63: l = u32(p); p += 4
        if c == 26: place(p, l, state)
        elif c == 28: state.pop(u16(p), None)
        elif c == 43: labels[cstr(p)[0]] = len(frames) + 1
        elif c == 1: frames.append([dict(state[k], d=k) for k in sorted(state)])
        elif root: define(c, p, l)
        if c == 0: break
        p += l
    return {'frames': frames, 'labels': labels}


def define(c, p, l):
    global SCALE
    if c in (2, 22, 32):
        i = u16(p); ver = {2: 1, 22: 2, 32: 3}[c]
        r, q = rect(p + 2); fs, q = fill_styles(q, ver); ls, q = line_styles(q, ver)
        chars[i] = {'t': 'shape', 'r': r, 'l': shape_records(q, ver, fs, ls)}
    elif c == 39:
        chars[u16(p)] = dict(t='sprite', **timeline(p + 4, p + l))
    elif c == 34:
        i = u16(p); off = u16(p + 3); q = p + 5; st = {'up': [], 'over': [], 'down': [], 'hit': []}
        while d[q]:
            f = d[q]; ch = u16(q + 1); dep = u16(q + 3); m, q = matrix(q + 5); x, q = cxform(q, True)
            for bit, nm in enumerate(('up', 'over', 'down', 'hit')):
                if f >> bit & 1:
                    e = {'c': ch, 'm': m, 'd': dep}
                    if x != [1, 1, 1, 1, 0, 0, 0, 0]: e['x'] = x
                    st[nm].append(e)
        for v in st.values(): v.sort(key=lambda e: e['d'])
        chars[i] = dict(t='button', **st)
    elif c == 37:
        i = u16(p); r, q = rect(p + 2); f = d[q] | d[q + 1] << 8; q += 2; t = {'t': 'text', 'r': r}
        # low byte: HasText WordWrap Multiline Password ReadOnly HasTextColor HasMaxLength HasFont (msb..lsb)
        if f & 1: t['font'] = u16(q); t['size'] = u16(q + 2) / 20; q += 4
        if f & 4: t['color'], q = color(q, True)
        if f & 2: t['max'] = u16(q); q += 2
        if f & 0x2000:
            t['align'] = d[q]; t['ml'], t['mr'], t['indent'] = (u16(q + k) / 20 for k in (1, 3, 5))
            t['leading'] = struct.unpack_from('<h', d, q + 7)[0] / 20; q += 9
        t['var'], q = cstr(q)
        if f & 0x80: t['text'], q = cstr(q)
        t['flags'] = [nm for b, nm in ((8, 'readonly'), (0x20, 'multiline'), (0x40, 'wrap'), (0x200, 'html'), (0x800, 'border'), (0x1000, 'noselect'), (0x100, 'outlines')) if f & b]
        chars[i] = t
    elif c == 48:
        i = u16(p); f = d[p + 2]; nl = d[p + 4]; name = d[p + 5:p + 5 + nl].decode('latin1').rstrip('\0')
        q = p + 5 + nl; n = u16(q); q += 2; wide = f & 8; base = q
        w = 4 if wide else 2; rd = u32 if wide else u16
        offs = [rd(q + k * w) for k in range(n)]; codeoff = rd(q + n * w) if n else 0
        glyphs = {}; font = {'t': 'font', 'name': name, 'bold': bool(f & 1), 'italic': bool(f & 2)}
        if n:
            q = base + codeoff; codes = [u16(q + 2 * k) if f & 4 else d[q + k] for k in range(n)]; q += n * (2 if f & 4 else 1)
            adv = [0] * n
            if f & 0x80:
                font['ascent'], font['descent'] = u16(q) / 1024, u16(q + 2) / 1024; q += 6
                adv = [struct.unpack_from('<h', d, q + 2 * k)[0] for k in range(n)]
            SCALE = 1
            for k in range(n):
                if codes[k] < 256:
                    g = shape_records(base + offs[k], 1, None, None, True)
                    glyphs[chr(codes[k])] = [adv[k], ''.join(x['p'] for x in g)]
            SCALE = 20
        font['g'] = glyphs; chars[i] = font
    elif c == 14:
        i = u16(p); fl = d[p + 2]; sounds[i] = {'fmt': fl >> 4, 'rate': fl >> 2 & 3, 'stereo': fl & 1, 'n': u32(p + 3), 'data': d[p + 7:p + l]}
    elif c == 56:
        q = p + 2
        for _ in range(u16(p)):
            i = u16(q); s, q = cstr(q + 2); exports[i] = s
    elif c == 21:
        data = d[p + 2:p + l]
        if data[:4] == b'\xff\xd9\xff\xd8': data = data[4:]
        data = data.replace(b'\xff\xd9\xff\xd8', b'', 1)
        jpegs[u16(p)] = data
        chars[u16(p)] = {'t': 'bitmap'}


sounds, exports, jpegs = {}, {}, {}
nb = d[8] >> 3
root = timeline(8 + (5 + 4 * nb + 7) // 8 + 4, len(d), True)

keep = set()


def visit(i):
    if i in keep or i not in chars: return
    keep.add(i); c = chars[i]
    if c['t'] == 'sprite': [visit(e['c']) for f in c['frames'] for e in f]
    elif c['t'] == 'button': [visit(e['c']) for s in ('up', 'over', 'down', 'hit') for e in c[s]]
    elif c['t'] == 'text' and 'font' in c: visit(c['font'])
    elif c['t'] == 'shape': [visit(l['f']['b']) for l in c['l'] if isinstance(l.get('f'), dict) and 'b' in l['f']]


for i in ROOTS: visit(i)
for f in ROOT_FRAMES: [visit(e['c']) for e in root['frames'][f - 1]]
root['frames'] = {f: root['frames'][f - 1] for f in ROOT_FRAMES}

def b64(b): return base64.b64encode(b).decode()


os.makedirs(os.path.join(OUT, 'js'), exist_ok=True)
for i in jpegs:
    if i in keep: chars[i]['src'] = 'data:image/jpeg;base64,' + b64(jpegs[i])
snd = {}
for i, s in sounds.items():
    assert s['fmt'] == 2, 'only MP3 sounds are supported'
    seek = struct.unpack_from('<h', s['data'])[0]       # encoder delay to skip, in samples
    rate = (5512, 11025, 22050, 44100)[s['rate']]
    snd[exports[i]] = {'start': round(seek / rate, 5), 'dur': round(s['n'] / rate, 5), 'mp3': b64(s['data'][2:])}
with open(os.path.join(OUT, 'js', 'assets.js'), 'w', encoding='utf-8') as fh:
    fh.write('// Generated from 11up.swf by tools/extract_swf.py. Do not edit.\nwindow.ELEVENUP_ASSETS = ')
    json.dump({'root': root, 'chars': {i: chars[i] for i in sorted(keep)}, 'sounds': snd}, fh, separators=(',', ':'))
    fh.write(';\n')
if '-v' in sys.argv:
    for f, es in root['frames'].items():
        print('ROOT', f)
        for e in es: print('  ', e, chars.get(e['c'], {}).get('t'))
    for i in sorted(keep):
        c = chars[i]
        if c['t'] == 'shape': print(i, 'shape', c['r'], [str(l.get('f', l.get('l')))[:90] for l in c['l']][:5])
        elif c['t'] == 'font': print(i, 'font', c['name'], c['bold'], len(c['g']), c.get('ascent'), c.get('descent'))
        elif c['t'] == 'sprite':
            print(i, 'sprite', len(c['frames']), c['labels'])
            if len(c['frames']) < 4: [print('     ', e) for f in c['frames'] for e in f]
        else: print(i, c)
