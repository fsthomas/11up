/*
 * 11up game rules, ported from the ActionScript in 11up.swf.
 * No drawing or DOM here: the view reads this object's fields and calls its methods.
 */
(function () {
    'use strict';

    var TARGET = 11;
    var RACKS = 5;                  // the rack holds 5 shuffled sets of balls 1-10
    var ROUND_SECONDS = 60;
    var TABLE_CLEARED = 10000;
    var FULL_TABLE_COST = 100;      // rack clicked with no open spot: same price as the cheapest row
    var PER_ELEVEN = 1000;
    var PER_SECOND_LEFT = 100;
    var BONUS_ROUND_AT = 75000;
    var TALLY_MS = 500;
    var CLEARED_SCREEN_MS = 6500;
    var TIMER_FRAMES = 31;

    // x = ball, . = no slot. Odd rows sit half a ball to the right.
    var TABLE = ['.x.x.', 'xxxx.', 'xxxxx', 'xxxx.', '.x.x.'];

    function Game(opts) {
        this.sound = opts.sound;            // {start(name, loop), stopAll()}
        this.onGameOver = opts.onGameOver || function () {};
        this.random = opts.random || Math.random;
        this.phase = 'idle';                // idle | playing | cleared | elevens | seconds | over
        this.slots = [];
        this.spare = {spare: true, num: 0, points: 0, selected: false};
        this.rack = [];
        this.selected = [];
        this.score = this.elevens = this.current = 0;
        this.roundLabel = '';
        this.timerFrame = 1;
    }

    var P = Game.prototype;

    P.start = function (now) {
        this.score = 0;
        this.elevens = 0;
        this.round = 1;
        this.roundLabel = '1';
        this.extraRoundPlayed = false;
        this.initRound(now);
    };

    P.initRound = function (now) {
        this.current = 0;
        this.selected = [];
        this.startedAt = this.now = now;
        this.timerFrame = 1;
        this.phase = 'playing';
        this.rack = this.buildRack();
        this.slots = [];
        for (var row = 0; row < TABLE.length; row++) {
            for (var col = 0; col < TABLE[row].length; col++) {
                if (TABLE[row][col] !== 'x') continue;
                this.slots.push({row: row, col: col, points: 500 - row * 100, num: this.rack.pop(), selected: false});
            }
        }
        this.spare.num = 0;
        this.nextSpare();
        this.sound.start('in-gameRiff', true);
    };

    P.buildRack = function () {
        var rack = [];
        for (var r = 0; r < RACKS; r++) {
            var set = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
            while (set.length) rack.push(set.splice(Math.floor(this.random() * set.length), 1)[0]);
        }
        return rack;
    };

    P.slotAt = function (row, col) {
        return this.slots.find(function (s) { return s.row === row && s.col === col; });
    };

    /** A ball is free when neither of the two balls overlapping it from the row below remains. */
    P.isFree = function (ball) {
        if (ball.spare) return true;
        var a = this.slotAt(ball.row + 1, ball.col);
        var b = this.slotAt(ball.row + 1, ball.row % 2 ? ball.col + 1 : ball.col - 1);
        return !(a && a.num) && !(b && b.num);
    };

    /** Would clicking this ball do anything? Free balls that would overshoot 11 do not count. */
    P.canPick = function (ball) {
        if (this.phase !== 'playing' || ball.num < 1 || !this.isFree(ball)) return false;
        if (!ball.spare && this.slots.indexOf(ball) < 0) return false;      // left over from the last deal
        return ball.selected || this.current + ball.num <= TARGET;
    };

    P.pick = function (ball) {
        if (!this.canPick(ball)) return;

        if (ball.selected) {
            ball.selected = false;
            this.selected.splice(this.selected.indexOf(ball), 1);
            this.current -= ball.num;
            return;
        }

        ball.selected = true;
        this.selected.push(ball);
        this.current += ball.num;
        if (this.current < TARGET) return;

        // Eleven! Only the balls being cleared score. (The SWF also paid out any ball unpicked since the last one.)
        this.score += this.selected.reduce(function (sum, b) { return sum + b.points; }, 0);
        this.elevens++;
        this.selected.forEach(function (b) { b.num = 0; b.selected = false; });
        this.selected = [];
        this.current = 0;
        this.sound.start('Break');
        if (!this.slots.some(function (s) { return s.num > 0; })) this.tableCleared();
        else if (this.spare.num === 0) this.nextSpare();
    };

    /** Rack clicked: the current ball goes up on the table (at a cost) and a new one is drawn. */
    P.clickRack = function () {
        if (this.phase !== 'playing' || !this.rack.length) return;
        this.sound.start('Break');
        this.nextSpare();
    };

    P.nextSpare = function () {
        this.selected.forEach(function (b) { b.selected = false; });
        this.selected = [];
        this.current = 0;

        var old = this.spare.num;
        this.spare.num = this.rack.length ? this.rack.pop() : 0;
        if (!old) return;

        // The old ball takes the highest open spot, or goes to the bottom of the rack if the table
        // is full. (The SWF threw it away, free of charge.)
        var open = this.slots.find(function (s) { return s.num === 0; });
        if (open) {
            open.num = old;
            this.score -= open.points;
        } else {
            this.rack.unshift(old);
            this.score -= FULL_TABLE_COST;
        }
    };

    P.secondsElapsed = function (now) { return (now - this.startedAt) / 1000; };

    P.tableCleared = function () {
        this.sound.stopAll();
        this.phase = 'cleared';
        this.secondsLeft = Math.floor(ROUND_SECONDS - this.secondsElapsed(this.now));     // stop the clock here
        this.sound.start('Bonus');
        this.nextAt = null;             // scheduled by the next tick
        this.wait = CLEARED_SCREEN_MS;
    };

    P.takeScore = function (now) {
        if (this.phase === 'playing') this.beginTally(Math.floor(ROUND_SECONDS - this.secondsElapsed(now)));
    };

    P.beginTally = function (secondsLeft) {
        this.sound.stopAll();
        this.secondsLeft = secondsLeft;
        this.phase = 'elevens';
        this.sound.start('calculatingScore');
        this.nextAt = null;
        this.wait = TALLY_MS;
    };

    /** Call every frame with a millisecond clock. */
    P.tick = function (now) {
        this.now = now;
        if (this.phase === 'playing') {
            var t = this.secondsElapsed(now);
            if (t >= ROUND_SECONDS) {
                this.timerFrame = TIMER_FRAMES;
                this.beginTally(0);
            } else {
                this.timerFrame = Math.max(1, Math.ceil(t / ROUND_SECONDS * TIMER_FRAMES));
            }
            return;
        }
        if (this.phase === 'idle' || this.phase === 'over') return;
        if (this.nextAt === null) this.nextAt = now + this.wait;
        if (now < this.nextAt) return;
        this.nextAt = now + this.wait;

        if (this.phase === 'cleared') {
            this.score += TABLE_CLEARED;
            this.beginTally(this.secondsLeft);
            this.sound.start('Ching');
        } else if (this.phase === 'elevens') {
            if (this.elevens > 0) {
                this.elevens--;
                this.score += PER_ELEVEN;
                this.sound.start('Ching');
            } else {
                this.phase = 'seconds';
            }
        } else if (this.phase === 'seconds') {
            if (this.secondsLeft > 0) {
                this.sound.start('Ching');
                this.score += PER_SECOND_LEFT * this.secondsLeft;
                this.secondsLeft = 0;
                this.timerFrame = 1;
            }
            this.nextRound(now);
        }
    };

    P.nextRound = function (now) {
        this.round++;
        if (this.round < 3) {
            this.roundLabel = String(this.round);
            this.initRound(now);
        } else if (!this.extraRoundPlayed && this.score >= BONUS_ROUND_AT) {
            this.extraRoundPlayed = true;
            this.round = 2;
            this.roundLabel = 'Bonus';
            this.initRound(now);
        } else {
            this.phase = 'over';
            this.sound.start('gameOver');
            this.onGameOver(this.score);
        }
    };

    P.clearTable = function () {
        this.slots.forEach(function (s) { s.num = 0; });
        this.spare.num = 0;
    };

    window.ElevenUpGame = Game;
})();
