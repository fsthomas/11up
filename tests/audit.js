/*
 * Audits the tallies against an independent calculation.
 * Load into the running game from the browser console:
 *   await import('/tests/audit.js');  auditRules(5000);  await auditClicks(300)
 * auditClicks drives the real page, so do not run it during a game you care about.
 */
(function () {
    'use strict';

    function snapshot(g) {
        return {
            balls: g.slots.concat(g.spare).map(function (b) {
                return {spare: !!b.spare, row: b.row, col: b.col, num: b.num, selected: b.selected};
            }),
            score: g.score, elevens: g.elevens, rack: g.rack.slice()
        };
    }

    // Blocking worked out from geometry: a ball one row down and half a ball across overlaps.
    function free(s, b) {
        if (b.spare) return true;
        var x = function (o) { return o.col + (o.row % 2) / 2; };
        return !s.balls.some(function (o) {
            return !o.spare && o.num > 0 && o.row === b.row + 1 && Math.abs(x(o) - x(b)) === 0.5;
        });
    }

    function worth(b) { return b.spare ? 0 : 500 - 100 * b.row; }
    function sum(list, f) { return list.reduce(function (t, b) { return t + f(b); }, 0); }
    function num(b) { return b.num; }

    function drawBall(e) { e.balls[e.balls.length - 1].num = e.rack.length ? e.rack.pop() : 0; }

    /** What the published rules say should result; i is a ball index, or 'rack'. */
    function expected(before, i) {
        var e = JSON.parse(JSON.stringify(before)), spare = e.balls[e.balls.length - 1];
        if (i === 'rack') {
            if (!e.rack.length) return e;
            e.balls.forEach(function (b) { b.selected = false; });
            var open = e.balls.find(function (b) { return !b.spare && !b.num; });
            var old = spare.num;
            drawBall(e);
            if (open) { open.num = old; e.score -= worth(open); }
            else { e.rack.unshift(old); e.score -= 100; }
            return e;
        }
        var ball = e.balls[i];
        if (!ball.num || !free(e, ball)) return e;
        if (ball.selected) { ball.selected = false; return e; }
        var picked = e.balls.filter(function (b) { return b.selected; }).concat(ball), total = sum(picked, num);
        if (total > 11) return e;
        ball.selected = true;
        if (total < 11) return e;
        e.score += sum(picked, worth);
        e.elevens++;
        picked.forEach(function (b) { b.num = 0; b.selected = false; });
        if (!spare.num && e.balls.some(num)) drawBall(e);
        return e;
    }

    function compare(before, i, g, trail, report) {
        var want = expected(before, i), got = snapshot(g);
        var wantTotal = sum(want.balls.filter(function (b) { return b.selected; }), num);
        var checks = {
            selectedTotal: [wantTotal, g.current],
            score: [want.score - before.score, got.score - before.score],
            elevens: [want.elevens, got.elevens],
            balls: [JSON.stringify(want.balls), JSON.stringify(got.balls)],
            rack: [want.rack.join(), got.rack.join()]
        };
        report.actions++;
        Object.keys(checks).forEach(function (k) {
            if (checks[k][0] === checks[k][1]) return;
            var r = report.errors[k] || (report.errors[k] = {count: 0, first: null});
            r.count++;
            if (!r.first) r.first = {want: checks[k][0], got: checks[k][1], trail: trail.slice(-8)};
        });
    }

    function checkDeal(g, report) {
        var counts = {}, all = g.slots.map(num).concat(g.spare.num, g.rack);
        all.forEach(function (n) { counts[n] = (counts[n] || 0) + 1; });
        var ok = g.slots.length === 17 && g.rack.length === 32 && all.length === 50 && g.current === 0;
        for (var n = 1; n <= 10; n++) ok = ok && counts[n] === 5;
        report.deals++;
        if (!ok) report.badDeals++;
    }

    function label(g, i) {
        if (i === 'rack') return 'rack';
        var b = i < g.slots.length ? g.slots[i] : g.spare;
        return (b.spare ? 'spare ' : b.row + '-' + b.col + ' ') + b.num + (b.selected ? ' off' : '');
    }

    function newReport() { return {deals: 0, badDeals: 0, actions: 0, errors: {}}; }

    /** Random play straight against the rules. */
    window.auditRules = function (games) {
        var report = newReport(), quiet = {start: function () {}, stopAll: function () {}};
        for (var n = 0; n < games; n++) {
            var g = new ElevenUpGame({sound: quiet}), trail = [];
            g.start(0);
            checkDeal(g, report);
            for (var a = 0; a < 200 && g.phase === 'playing'; a++) {
                var i = Math.random() < 0.12 ? 'rack' : Math.floor(Math.random() * 18), before = snapshot(g);
                trail.push(label(g, i));
                if (i === 'rack') g.clickRack(); else g.pick(i < 17 ? g.slots[i] : g.spare);
                compare(before, i, g, trail, report);
            }
        }
        return report;
    };

    /** Random play through real pointer events on the canvas, one per drawn frame. */
    window.auditClicks = async function (clicks) {
        var g = elevenUp.game, canvas = document.getElementById('screen'), report = newReport(), trail = [];
        var frame = function () { return new Promise(requestAnimationFrame); };
        var fresh = async function () { g.start(performance.now()); checkDeal(g, report); await frame(); await frame(); };
        await fresh();
        for (var n = 0; n < clicks; n++) {
            if (g.phase !== 'playing') await fresh();
            g.startedAt = performance.now();        // hold the clock
            var i = Math.random() < 0.12 ? 'rack' : Math.floor(Math.random() * 18), x, y;
            if (i === 'rack') { x = 268.75; y = 390; }
            else if (i === 17) { x = 349.8; y = 380.85; }
            else {
                var s = g.slots[i];
                if (!s.num || !free(snapshot(g), s)) continue;
                x = 163 + 75.25 * (s.col + (s.row % 2) / 2); y = 136 + 37.625 * s.row;
            }
            var r = canvas.getBoundingClientRect(), before = snapshot(g);
            trail.push(label(g, i));
            ['pointermove', 'pointerdown', 'pointerup'].forEach(function (type) {
                canvas.dispatchEvent(new PointerEvent(type, {
                    bubbles: true, button: 0, pointerType: 'mouse',
                    clientX: r.left + x * r.width / 600, clientY: r.top + y * r.height / 440
                }));
            });
            compare(before, i, g, trail, report);
            await frame(); await frame();
        }
        g.start(performance.now());
        return report;
    };
})();
