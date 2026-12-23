"""AVM1 decompiler: prints structured pseudo-ActionScript for every script in a SWF."""
import sys, struct, json, zlib
d = open(sys.argv[1], 'rb').read()
if d[:1] == b'C': d = d[:8] + zlib.decompress(d[8:])
u16 = lambda p: struct.unpack_from('<H', d, p)[0]
s16 = lambda p: struct.unpack_from('<h', d, p)[0]
u32 = lambda p: struct.unpack_from('<I', d, p)[0]
def cstr(p):
    e = d.index(b'\0', p)
    return d[p:e].decode('cp1252', 'replace'), e + 1
BIN = {0x0A:'+',0x0B:'-',0x0C:'*',0x0D:'/',0x0E:'==',0x0F:'<',0x10:'&&',0x11:'||',0x13:'eq',0x21:'add',0x29:'lt',0x3F:'%',0x47:'+',0x48:'<',0x49:'==',0x60:'&',0x61:'|',0x62:'^',0x63:'<<',0x64:'>>',0x65:'>>>',0x66:'===',0x67:'>',0x68:'gt',0x54:'instanceof'}
PROPS = '_x _y _xscale _yscale _currentframe _totalframes _alpha _visible _width _height _rotation _target _framesloaded _name _droptarget _url _highquality _focusrect _soundbuftime _quality _xmouse _ymouse'.split()

class S(str): pass          # string literal
def q(v): return json.dumps(str(v)) if isinstance(v, S) else str(v)
def raw(v): return str(v)
def par(v):
    s = q(v)
    return '(' + s + ')' if ' ' in s and not isinstance(v, S) and not (s.startswith('(') and s.endswith(')')) else s

def parse(p, end):
    out = []
    while p < end:
        a = p; op = d[p]; p += 1; n = 0
        if op >= 0x80: n = u16(p); p += 2
        out.append((a, op, p, n)); p += n
        if op == 0x9B:  # function body inline; skip over it
            pass
    return out

def run(p, end, ind, out, pool, stack=None):
    stack = [] if stack is None else stack
    pend = {}; closes = {}; regs = {}
    skip_pop = False
    I = lambda: '    ' * ind[0]
    def pop(): return stack.pop() if stack else 'UNDERFLOW'
    def args():
        n = pop()
        try: n = int(float(n))
        except: return '??%s' % n
        return ', '.join(q(pop()) for _ in range(n))
    def emit(s): out.append(I() + s)
    def member(o, m):
        if isinstance(m, S) and str(m).replace('_','a').replace('$','a').isalnum() and not str(m)[0].isdigit(): return f'{par(o)}.{m}'
        return f'{par(o)}[{q(m)}]'
    while p <= end:
        for (op_, lhs) in reversed(pend.pop(p, [])):
            stack.append(f'({q(lhs)} {op_} {q(pop())})')
        for kind in closes.pop(p, []):
            ind[0] -= 1; emit('}')
        if p >= end: break
        a = p; op = d[p]; p += 1; n = 0
        if op >= 0x80: n = u16(p); p += 2
        b = p; p += n
        if op == 0: emit('// end') if p < end - 1 else None
        elif op == 0x88:
            c = u16(b); x = b + 2; pool.clear()
            for _ in range(c): s, x = cstr(x); pool.append(s)
        elif op == 0x96:
            x = b
            while x < b + n:
                t = d[x]; x += 1
                if t == 0: s, x = cstr(x); stack.append(S(s))
                elif t == 1: stack.append('%g' % struct.unpack_from('<f', d, x)[0]); x += 4
                elif t == 2: stack.append('null')
                elif t == 3: stack.append('undefined')
                elif t == 4: stack.append(regs.get(d[x], 'r%d' % d[x])); x += 1
                elif t == 5: stack.append('true' if d[x] else 'false'); x += 1
                elif t == 6:
                    v = struct.unpack('<d', d[x+4:x+8] + d[x:x+4])[0]; stack.append('%d' % v if v == int(v) else repr(v)); x += 8
                elif t == 7: stack.append(str(struct.unpack_from('<i', d, x)[0])); x += 4
                elif t == 8: stack.append(S(pool[d[x]])); x += 1
                elif t == 9: stack.append(S(pool[u16(x)])); x += 2
        elif op == 0x17:
            if skip_pop: skip_pop = False; stack and stack.pop()
            else:
                v = pop()
                if v != 'UNDERFLOW': emit(q(v) + ';')
        elif op in BIN: y = pop(); x = pop(); stack.append(f'({q(x)} {BIN[op]} {q(y)})')
        elif op == 0x12:
            v = pop(); stack.append('!' + par(v))
        elif op == 0x1C: stack.append(raw(pop()))
        elif op == 0x1D: v = pop(); emit(f'{raw(pop())} = {q(v)};')
        elif op == 0x3C: v = pop(); emit(f'var {raw(pop())} = {q(v)};')
        elif op == 0x41: emit(f'var {raw(pop())};')
        elif op == 0x4E: m = pop(); stack.append(member(pop(), m))
        elif op == 0x4F: v = pop(); m = pop(); emit(f'{member(pop(), m)} = {q(v)};')
        elif op == 0x3D: f = pop(); stack.append(f'{raw(f)}({args()})')
        elif op == 0x52:
            m = pop(); o = pop()
            f = par(o) if m in ('', 'undefined') else member(o, m)
            stack.append(f'{f}({args()})')
        elif op == 0x40: f = pop(); stack.append(f'new {raw(f)}({args()})')
        elif op == 0x53: m = pop(); o = pop(); stack.append(f'new {member(o, m)}({args()})')
        elif op == 0x42: stack.append(f'[{args()}]')
        elif op == 0x43:
            c = int(pop()); prs = []
            for _ in range(c): v = pop(); prs.append(f'{raw(pop())}: {q(v)}')
            stack.append('{' + ', '.join(reversed(prs)) + '}')
        elif op == 0x3E: emit(f'return {q(pop())};')
        elif op == 0x50: stack.append(f'({q(pop())} + 1)')
        elif op == 0x51: stack.append(f'({q(pop())} - 1)')
        elif op == 0x4C: v = pop(); stack += [v, v]; last_dup = p
        elif op == 0x4D: y = pop(); x = pop(); stack += [y, x]
        elif op == 0x44: stack.append(f'typeof {par(pop())}')
        elif op == 0x4A: stack.append(f'Number({q(pop())})')
        elif op == 0x4B: stack.append(f'String({q(pop())})')
        elif op == 0x18: stack.append(f'int({q(pop())})')
        elif op == 0x30: stack.append(f'random({q(pop())})')
        elif op == 0x34: stack.append('getTimer()')
        elif op == 0x3A: m = pop(); stack.append(f'delete {member(pop(), m)}')
        elif op == 0x3B: stack.append(f'delete {raw(pop())}')
        elif op == 0x46: stack.append(f'ENUM({raw(pop())})')
        elif op == 0x55: stack.append(f'ENUM({q(pop())})')
        elif op == 0x22: i = pop(); t = pop(); stack.append(f'{raw(t)}.{PROPS[int(i)] if str(i).isdigit() else i}')
        elif op == 0x23: v = pop(); i = pop(); emit(f'{raw(pop())}.{PROPS[int(i)] if str(i).isdigit() else i} = {q(v)};')
        elif op == 0x24: dp = pop(); t = pop(); emit(f'duplicateMovieClip({q(pop())}, {q(t)}, {q(dp)});')
        elif op == 0x25: emit(f'removeMovieClip({q(pop())});')
        elif op == 0x26: emit(f'trace({q(pop())});')
        elif op == 0x87:
            r = d[b]; v = stack[-1] if stack else '?'
            emit(f'r{r} = {q(v)};')
            if stack: stack[-1] = f'r{r}'
        elif op == 0x06: emit('play();')
        elif op == 0x07: emit('stop();')
        elif op == 0x04: emit('nextFrame();')
        elif op == 0x05: emit('prevFrame();')
        elif op == 0x09: emit('stopAllSounds();')
        elif op == 0x81: emit(f'gotoFrame({u16(b) + 1});')
        elif op == 0x8C: emit(f'gotoLabel({cstr(b)[0]!r});')
        elif op == 0x9F: emit(f'gotoAnd{"Play" if d[b] & 1 else "Stop"}({q(pop())});')
        elif op == 0x83: u, x = cstr(b); emit(f'getURL({u!r}, {cstr(x)[0]!r});')
        elif op == 0x9A: t = pop(); emit(f'getURL2({q(pop())}, {q(t)}, flags={d[b]});')
        elif op == 0x8B: emit(f'tellTarget({cstr(b)[0]!r});')
        elif op == 0x20: emit(f'tellTarget({q(pop())});')
        elif op == 0x69: x = pop(); emit(f'{q(pop())} extends {q(x)};')
        elif op in (0x9B, 0x8E):
            name, x = cstr(b); c = u16(x); x += 2
            if op == 0x8E: x += 3
            ps = []
            for _ in range(c):
                r = 0
                if op == 0x8E: r = d[x]; x += 1
                s, x = cstr(x); ps.append(s + (f'/*r{r}*/' if r else ''))
            sz = u16(x)
            sub = []; run(p, p + sz, [ind[0] + 1], sub, pool)
            body = '\n'.join(sub)
            txt = f'function {name}({", ".join(ps)}) {{\n{body}\n{I()}}}'
            p += sz
            if name: out.append(I() + txt)
            else: stack.append(txt)
        elif op == 0x94:
            sz = u16(b); emit(f'with ({q(pop())}) {{'); sub = []; run(p, p + sz, [ind[0] + 1], sub, pool); out += sub; emit('}'); p += sz
        elif op == 0x9D:
            t = p + s16(b); c = pop()
            top_is_dup = bool(stack) and (c == stack[-1] or c == '!' + par(stack[-1]))
            if top_is_dup and d[p] == 0x17 and t > p:
                neg = c != stack[-1]
                pend.setdefault(t, []).append(('&&' if neg else '||', stack[-1])); skip_pop = True
            elif t > p and t <= end:
                cs = q(c); cs = cs[1:] if cs.startswith('!') else '!' + par(c)
                emit(f'if ({cs}) {{   // @{a}, else -> {t}'); ind[0] += 1; closes.setdefault(t, []).append('if')
            else: emit(f'if ({q(c)}) goto {t};')
        elif op == 0x99:
            t = p + s16(b)
            if t > p and p in closes and closes[p]:
                closes[p].pop();
                if not closes[p]: del closes[p]
                ind[0] -= 1; emit('} else {'); ind[0] += 1; closes.setdefault(t, []).append('else')
            elif t <= a: emit(f'continue; // loop back to {t}')
            else: emit(f'goto {t};')
        else: emit(f'/* op {op:02x} n={n} {d[b:p]!r} */')
    for v in stack:
        if v != 'UNDERFLOW': emit(f'// left on stack: {q(v)}')

def script(title, p, end):
    out = []; run(p, end, [1], out, [])
    if out: print(f'\n######## {title}'); print('\n'.join(out))

def matrix_len(p):
    b = int.from_bytes(d[p:p+32], 'big'); T = 256; o = 0
    def g(n):
        nonlocal o
        v = (b >> (T - o - n)) & ((1 << n) - 1); o += n; return v
    for _ in range(2):
        if g(1): n = g(5); g(n); g(n)
    n = g(5); g(n); g(n)
    return p + (o + 7) // 8
def cx_len(p):
    b = int.from_bytes(d[p:p+16], 'big'); f = b >> 126; n = (b >> 122) & 15
    return p + (6 + n * 4 * bin(f).count('1') + 7) // 8

def walk(p, end, ctx):
    fr = 1
    while p < end:
        h = u16(p); p += 2; c, l = h >> 6, h & 63
        if l == 63: l = u32(p); p += 4
        if c == 12: script(f'{ctx} frame {fr} DoAction', p, p + l)
        elif c == 59: script(f'{ctx} DoInitAction sprite {u16(p)}', p + 2, p + l)
        elif c == 39: walk(p + 4, p + l, f'sprite {u16(p)}')
        elif c == 34:
            bid = u16(p); off = u16(p + 3)
            x = p + 3 + off
            while off:
                sz = u16(x); cond = u16(x + 2)
                names = [nm for i, nm in enumerate('rollOver rollOut press release dragOut dragOver releaseOutside dragOverRelease dragOutIdle'.split()) if cond >> i & 1]
                e = x + sz if sz else p + l
                script(f'button {bid} on({",".join(names)}) key={cond >> 9}', x + 4, e)
                if not sz: break
                x += sz
        elif c == 26 and d[p] & 0x80:
            f = d[p]; x = p + 3; nm = ''; ch = None
            if f & 2: ch = u16(x); x += 2
            if f & 4: x = matrix_len(x)
            if f & 8: x = cx_len(x)
            if f & 16: x += 2
            if f & 32: nm, x = cstr(x)
            if f & 64: x += 2
            x += 2; wide = d[3] >= 6; x += 4 if wide else 2
            while True:
                ev = u32(x) if wide else u16(x); x += 4 if wide else 2
                if not ev: break
                sz = u32(x); x += 4
                script(f'{ctx} frame {fr} onClipEvent({ev:#x}) char={ch} name={nm}', x, x + sz); x += sz
        if c == 1: fr += 1
        p += l
        if c == 0: break
nb = d[8] >> 3
walk(8 + (5 + 4 * nb + 7) // 8 + 4, len(d), '_root')
