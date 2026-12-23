/*
 * Minimal canvas renderer for the symbols extracted from the SWF.
 *
 * An "instance" describes the live state of a placed symbol:
 *   {frame, state, text, nowrap, lineColors, hidden, disabled, onRelease, cursor, kids: {instanceName: instance}}
 * Unnamed children are addressed as "d<depth>".
 */
(function () {
    'use strict';

    var A = window.ELEVENUP_ASSETS;
    var IDENTITY = [1, 0, 0, 1, 0, 0];
    var paths = {};
    var images = {};

    function path(p) { return paths[p] || (paths[p] = new Path2D(p)); }

    function mul(a, b) {        // a then nested b
        return [
            a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
            a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
            a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]
        ];
    }

    // Colour transforms are [4 multipliers, 4 offsets] in rgba order.
    function mulColor(a, b) {
        if (!a) return b;
        if (!b) return a;
        var r = [];
        for (var i = 0; i < 4; i++) { r[i] = a[i] * b[i]; r[i + 4] = a[i] * b[i + 4] + a[i + 4]; }
        return r;
    }

    function tint(css, x) {
        if (!x) return css;
        var c = css[0] === '#'
            ? [1, 3, 5].map(function (i) { return parseInt(css.substr(i, 2), 16); }).concat(1)
            : css.match(/[\d.]+/g).map(Number);
        var out = c.map(function (v, i) {
            return i < 3 ? Math.round(Math.min(255, Math.max(0, v * x[i] + x[i + 4])))
                         : Math.min(1, Math.max(0, v * x[3] + x[7] / 255));
        });
        return 'rgba(' + out.join(',') + ')';
    }

    function load() {
        return Promise.all(Object.keys(A.chars).filter(function (id) {
            return A.chars[id].t === 'bitmap';
        }).map(function (id) {
            var img = images[id] = new Image();
            img.src = A.chars[id].src;
            return img.decode();
        }));
    }

    function Renderer(canvas) {
        this.ctx = canvas.getContext('2d');
        this.scale = 1;
        this.buttons = [];      // rebuilt every frame, back to front
    }

    var R = Renderer.prototype;

    R.begin = function () {
        this.buttons = [];
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.ctx.fillStyle = '#000';
        this.ctx.fillRect(0, 0, this.ctx.canvas.width, this.ctx.canvas.height);
    };

    R.setMatrix = function (m) {
        var s = this.scale;
        this.ctx.setTransform(m[0] * s, m[1] * s, m[2] * s, m[3] * s, m[4] * s, m[5] * s);
    };

    /** Draws a display list; kids maps instance names to live state. */
    R.list = function (entries, m, x, kids) {
        var clipUntil = 0;
        for (var i = 0; i < entries.length; i++) {
            var e = entries[i];
            if (clipUntil && e.d > clipUntil) { this.ctx.restore(); clipUntil = 0; }
            var em = mul(m, e.m || IDENTITY);
            if (e.k) {
                this.ctx.save();
                this.setMatrix(em);
                this.ctx.clip(path(A.chars[e.c].l.map(function (l) { return l.p; }).join('')), 'evenodd');
                clipUntil = e.k;
                continue;
            }
            this.symbol(e.c, em, mulColor(x, e.x), (kids && kids[e.n || 'd' + e.d]) || {});
        }
        if (clipUntil) this.ctx.restore();
    };

    R.symbol = function (id, m, x, inst) {
        var c = A.chars[id];
        if (inst.hidden) return;
        if (c.t === 'shape') this.shape(c, m, x);
        else if (c.t === 'text') this.text(c, m, x, inst);
        else if (c.t === 'sprite') this.list(c.frames[(inst.frame || 1) - 1], m, x, inst.kids);
        else if (c.t === 'button') {
            this.buttons.push({hit: c.hit, m: m, inst: inst});
            this.list(c[!inst.disabled && inst.state || 'up'], m, x);
        }
    };

    R.shape = function (c, m, x) {
        var ctx = this.ctx;
        this.setMatrix(m);
        for (var i = 0; i < c.l.length; i++) {
            var layer = c.l[i], p = path(layer.p);
            if (layer.l) {
                ctx.lineWidth = layer.l[0];
                ctx.lineCap = ctx.lineJoin = 'round';
                ctx.strokeStyle = tint(layer.l[1], x);
                ctx.stroke(p);
            } else if (typeof layer.f === 'string') {
                ctx.fillStyle = tint(layer.f, x);
                ctx.fill(p, 'evenodd');
            } else if (layer.f.b) {
                this.bitmap(layer.f, p, x);
            } else {
                this.gradient(layer.f, p, x);
            }
        }
    };

    R.gradient = function (f, p, x) {
        // SWF gradients are defined on a square reaching 819.2px either side of the origin.
        var ctx = this.ctx, g = f.g === 'rad'
            ? ctx.createRadialGradient(0, 0, 0, 0, 0, 819.2)
            : ctx.createLinearGradient(-819.2, 0, 819.2, 0);
        f.s.forEach(function (s) { g.addColorStop(s[0], tint(s[1], x)); });
        ctx.save();
        ctx.clip(p, 'evenodd');
        ctx.transform.apply(ctx, f.m);
        ctx.fillStyle = g;
        ctx.fillRect(-1e5, -1e5, 2e5, 2e5);
        ctx.restore();
    };

    R.bitmap = function (f, p, x) {
        var ctx = this.ctx;
        ctx.save();
        ctx.clip(p, 'evenodd');
        ctx.transform(f.m[0] / 20, f.m[1] / 20, f.m[2] / 20, f.m[3] / 20, f.m[4], f.m[5]);
        ctx.drawImage(images[f.b], 0, 0);
        ctx.restore();
        if (x) {                // the game only ever darkens the bitmap uniformly
            ctx.fillStyle = 'rgba(0,0,0,' + (1 - x[0]) + ')';
            ctx.fill(p, 'evenodd');
        }
    };

    // ---- text --------------------------------------------------------------------------

    function lineHeight(c) {
        var f = A.chars[c.font];
        return ((f.ascent || 0.9) + (f.descent || 0.2)) * c.size + c.leading;
    }

    function measure(c, s) {
        var g = A.chars[c.font].g, w = 0;
        for (var i = 0; i < s.length; i++) if (g[s[i]]) w += g[s[i]][0];
        return w * c.size / 1024;
    }

    /** Splits text into [{words|text, justify}] lines, wrapping if the field asks for it. */
    function layout(c, text, nowrap) {
        var lines = [], max = c.r[1] - c.r[0] - 4;
        text.split(/\r\n|\r|\n/).forEach(function (para) {
            if (nowrap || c.flags.indexOf('wrap') < 0) { lines.push({s: para}); return; }
            var cur = '';
            para.trim().split(' ').forEach(function (word) {
                var next = cur ? cur + ' ' + word : word;
                if (cur && measure(c, next) > max) { lines.push({s: cur, justify: true}); cur = word; }
                else cur = next;
            });
            lines.push({s: cur});
        });
        return lines;
    }

    R.text = function (c, m, x, inst) {
        var text = inst.text !== undefined ? String(inst.text) : c.text || '';
        var font = A.chars[c.font], ctx = this.ctx;
        if (!text) return;
        this.setMatrix(m);
        ctx.fillStyle = tint(c.color, x);
        if (!Object.keys(font.g).length) {      // device font (_sans)
            ctx.font = (font.bold ? 'bold ' : '') + c.size + 'px Arial, Helvetica, sans-serif';
            ctx.textBaseline = 'top';
            ctx.fillText(text.trim(), c.r[0] + 2, c.r[2] + 3);
            return;
        }
        if (inst.layoutFor !== text) { inst.layoutFor = text; inst.lines = layout(c, text, inst.nowrap); }
        var lh = lineHeight(c), k = c.size / 1024, inner = c.r[1] - c.r[0] - 4;

        for (var i = 0; i < inst.lines.length; i++) {
            var line = inst.lines[i], w = measure(c, line.s), gap = 0;
            var y = c.r[2] + 2 + font.ascent * c.size + i * lh;
            var px = c.r[0] + 2;
            ctx.fillStyle = tint((inst.lineColors && inst.lineColors[i]) || c.color, x);
            if (c.align === 1) px += inner - w;
            else if (c.align === 2) px += (inner - w) / 2;
            else if (c.align === 3 && line.justify) gap = (inner - w) / (line.s.split(' ').length - 1);
            for (var j = 0; j < line.s.length; j++) {
                var g = font.g[line.s[j]];
                if (!g) continue;
                if (g[1]) {
                    this.setMatrix(mul(m, [k, 0, 0, k, px, y]));
                    ctx.fill(path(g[1]), 'evenodd');
                }
                px += g[0] * k + (line.s[j] === ' ' ? gap : 0);
            }
        }
    };

    // ---- hit testing -------------------------------------------------------------------

    /** Topmost button instance under a stage coordinate. */
    R.buttonAt = function (sx, sy) {
        for (var i = this.buttons.length - 1; i >= 0; i--) {
            var b = this.buttons[i];
            for (var j = 0; j < b.hit.length; j++) {
                this.setMatrix(mul(b.m, b.hit[j].m));
                var layers = A.chars[b.hit[j].c].l || [];
                for (var k = 0; k < layers.length; k++) {
                    if (layers[k].f && this.ctx.isPointInPath(path(layers[k].p), sx * this.scale, sy * this.scale, 'evenodd')) return b.inst;
                }
            }
        }
        return null;
    };

    window.Flash = {Renderer: Renderer, load: load, root: A.root.frames, chars: A.chars, IDENTITY: IDENTITY};
})();
