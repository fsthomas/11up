/* Scenes, input and storage: ties the rules (game.js) to the original artwork (flash.js). */
(function () {
    'use strict';

    var STAGE_W = 600, STAGE_H = 440, FPS = 31;
    var BALL = 150, BALL_SCALE = 1.75, BALL_SIZE = 43 * BALL_SCALE;
    var GAME_OVER = 108, TABLE_CLEARED = 112;
    var MAX_SCORES = 10, NEW_SCORE_COLOR = '#ffcc00', STORE = '11up';

    var stage = document.getElementById('stage');
    var canvas = document.getElementById('screen');
    var nameInput = document.getElementById('player-name');
    var view = new Flash.Renderer(canvas);
    var sound = window.Sound11;
    var root = Flash.root;

    // ---- saved settings and scores (the SWF used a SharedObject plus getScores.php) ------

    var store = {name: '', volume: true, scores: []};
    try { Object.assign(store, JSON.parse(localStorage.getItem(STORE))); } catch (e) { /* first run or storage blocked */ }
    function save() { try { localStorage.setItem(STORE, JSON.stringify(store)); } catch (e) { /* storage blocked */ } }

    /** Files the score and returns its place in the list (0 = first), or -1 if it did not make it. */
    function addScore(score) {
        var entry = {name: store.name, score: score};
        store.scores.push(entry);
        store.scores.sort(function (a, b) { return b.score - a.score; });
        store.scores.length = Math.min(store.scores.length, MAX_SCORES);
        save();
        return store.scores.indexOf(entry);
    }

    // ---- live state of the placed symbols ------------------------------------------------

    var scene = 'title';
    var over = null;            // {frame, waiting} while the game-over timeline is up
    var clock = 0;              // counts Flash frames

    var game = new ElevenUpGame({
        sound: sound,
        onGameOver: function () { over = {frame: 1, waiting: false}; }
    });

    var volume = {kids: {mute_btn: {onRelease: function () { setVolume(!store.volume); }}}};
    function setVolume(on) {
        store.volume = on;
        volume.frame = on ? 1 : 2;
        sound.setVolume(on ? 1 : 0);
        save();
    }

    var title = {volume_mc: volume, play_btn: {onRelease: play}};

    var text = {score_txt: {}, elevens_txt: {}, round_txt: {}, current_txt: {}, ballsLeft_txt: {}};
    var timer = {};
    var spare = ballInstance(game.spare);
    var table = {
        volume_mc: volume,
        timer_mc: timer,
        spare_mc: spare,
        force_btn: {hidden: true},          // leftover off-stage cheat button
        rack_btn: {onRelease: function () { game.clickRack(); }},
        takeScore_btn: {onRelease: function () { game.takeScore(performance.now()); }}
    };
    Object.assign(table, text);

    var ballInstances = new Map();          // slot -> instance, so hover state survives redraws

    var scoresText = {nowrap: true, lineColors: {}};     // one line per score
    var overKids = {
        kill_btn: {cursor: 'default'},      // blocks clicks on the table behind
        playAgain_btn: {onRelease: function () { if (over && over.waiting) { over.waiting = false; over.frame = 30; } }},
        hiScore_mc: {kids: {scores_txt: scoresText, d2: {hidden: true}}}
    };

    function ballInstance(ball) {
        return {ball: ball, kids: {halo_mc: {}, action_btn: {onRelease: function () { game.pick(ball); }}}};
    }

    function syncBall(inst) {
        inst.frame = inst.ball.num + 1;     // frame 1 is empty, frame n+1 shows ball n
        inst.kids.halo_mc.frame = inst.ball.selected ? 2 : 1;
        inst.kids.action_btn.disabled = !game.canPick(inst.ball);      // no glow, no hand cursor
        return inst;
    }

    function play() {
        if (scene !== 'title') return;
        sound.stopAll();
        store.name = nameInput.value.trim();
        save();
        scene = 'game';
        nameInput.hidden = true;
        nameInput.blur();
        game.start(performance.now());
        sound.start('Break');
    }

    // ---- one Flash frame -----------------------------------------------------------------

    function step() {
        clock++;
        if (!over || over.waiting) return;
        over.frame++;
        if (over.frame === 20) {
            game.clearTable();
            scoresText.lineColors = {};
            scoresText.lineColors[addScore(game.score)] = NEW_SCORE_COLOR;
            scoresText.text = store.scores.map(function (s, i) {
                return (i + 1) + '.) ' + s.score + '  ' + s.name;
            }).join('\n');
        } else if (over.frame === 29) {
            over.waiting = true;
        } else if (over.frame > 52) {
            over = null;
            game.start(performance.now());
        }
    }

    // ---- drawing -------------------------------------------------------------------------

    /** Lifts the hovered ball, then selected ones, so neighbours don't cut into their halos. */
    function ballLayer(inst) {
        var btn = inst.kids.action_btn;
        return hover === btn && !btn.disabled ? 2 : inst.ball.selected ? 1 : 0;
    }

    function draw() {        view.begin();
        if (scene === 'title') {
            view.list(root[2], Flash.IDENTITY, null, title);
            return;
        }
        text.score_txt.text = game.score;
        text.elevens_txt.text = game.elevens;
        text.round_txt.text = game.roundLabel;
        text.current_txt.text = game.current;
        text.ballsLeft_txt.text = game.rack.length;
        timer.frame = game.timerFrame;
        syncBall(spare);
        view.list(root[15], Flash.IDENTITY, null, table);

        var balls = game.slots.map(function (slot, i) {
            var inst = ballInstances.get(i);
            if (!inst || inst.ball !== slot) ballInstances.set(i, inst = ballInstance(slot));
            var x = 163 + BALL_SIZE * (slot.col + (slot.row % 2) / 2);
            var y = 136 + BALL_SIZE / 2 * slot.row;
            syncBall(inst);
            return {inst: inst, m: [BALL_SCALE, 0, 0, BALL_SCALE, x, y], layer: ballLayer(inst)};
        });
        balls.sort(function (a, b) { return a.layer - b.layer; });      // stable: rows keep their order
        balls.forEach(function (b) { view.symbol(BALL, b.m, null, b.inst); });
        if (game.phase === 'cleared') {
            view.symbol(TABLE_CLEARED, Flash.IDENTITY, null, {kids: {d1: {frame: clock % 3 + 1}}});
        }
        if (over) {
            view.symbol(GAME_OVER, Flash.IDENTITY, null, {frame: over.frame, kids: overKids});
        }
    }

    // ---- input ---------------------------------------------------------------------------

    var hover = null, pressed = null;

    function point(e) {
        var r = canvas.getBoundingClientRect();
        return {x: (e.clientX - r.left) * STAGE_W / r.width, y: (e.clientY - r.top) * STAGE_H / r.height};
    }

    function track(e) {
        var p = point(e), hit = view.buttonAt(p.x, p.y);
        if (hover && hover !== hit) hover.state = 'up';
        hover = hit;
        // Like Flash, only the button that was pressed reacts until the pointer is released.
        if (hover) hover.state = pressed ? (pressed === hover ? 'down' : 'up') : 'over';
    }

    canvas.addEventListener('pointerdown', function (e) {
        if (e.button) return;
        track(e);
        pressed = hover;
        if (pressed) pressed.state = 'down';
    });

    window.addEventListener('pointermove', function (e) {
        if (e.target === canvas || pressed) track(e);
        else if (hover) { hover.state = 'up'; hover = null; }
    });

    window.addEventListener('pointerup', function (e) {
        var target = pressed;
        pressed = null;
        if (!target) return;
        track(e);
        if (hover === target && target.onRelease) target.onRelease();
        if (e.pointerType !== 'mouse' && hover) { hover.state = 'up'; hover = null; }
    });
    window.addEventListener('pointercancel', function () {
        if (pressed) pressed.state = 'up';
        pressed = null;
    });

    // Browsers only allow audio after a gesture.
    ['pointerdown', 'pointerup', 'keydown'].forEach(function (type) {
        window.addEventListener(type, sound.unlock, true);
    });

    nameInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') play(); });

    // ---- start ---------------------------------------------------------------------------

    function resize() {
        var r = stage.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
        canvas.width = Math.round(r.width * dpr);
        canvas.height = Math.round(r.height * dpr);
        view.scale = canvas.width / STAGE_W;
    }
    window.addEventListener('resize', resize);

    var last = 0, owed = 0;
    function frame(now) {
        owed = Math.min(owed + (now - last) * FPS / 1000, FPS);     // at most one second of catch-up
        last = now;
        for (; owed >= 1; owed--) step();
        // rAF timestamps can precede a click handled just before this frame, so use the live clock.
        if (scene === 'game') game.tick(performance.now());
        draw();
        canvas.style.cursor = hover && !hover.disabled ? hover.cursor || 'pointer' : 'default';
        requestAnimationFrame(frame);
    }

    nameInput.value = store.name;
    setVolume(store.volume !== false);
    sound.start('startUp', true);           // begins once audio is unlocked
    resize();
    Flash.load().then(function () { requestAnimationFrame(function (t) { last = t; frame(t); }); });

    window.elevenUp = {game: game, view: view, store: store};      // handy from the console
})();
