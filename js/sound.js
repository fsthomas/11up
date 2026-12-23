/* Web Audio playback of the MP3s embedded in the SWF, with gapless loops. */
(function () {
    'use strict';

    var defs = window.ELEVENUP_ASSETS.sounds;
    var Ctx = window.AudioContext || window.webkitAudioContext;
    var ctx = null, master = null, buffers = {}, playing = [], volume = 1;
    var wanted = null;      // loop requested before the browser let us make noise

    function unlock() {
        if (!Ctx) return;
        if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
        ctx = new Ctx();
        master = ctx.createGain();
        master.gain.value = volume;
        master.connect(ctx.destination);
        Object.keys(defs).forEach(function (name) {
            var bin = atob(defs[name].mp3), bytes = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            ctx.decodeAudioData(bytes.buffer, function (buf) {
                buffers[name] = buf;
                if (wanted === name) start(name, true);
            }, function (err) { console.warn('Could not decode sound', name, err); });
        });
    }

    function start(name, loop) {
        if (loop) wanted = name;
        var buf = buffers[name];
        if (!buf) return;
        var src = ctx.createBufferSource();
        // Skip the MP3 encoder delay; some decoders already trim it.
        var begin = Math.max(0, Math.min(defs[name].start, buf.duration - defs[name].dur));
        src.buffer = buf;
        src.connect(master);
        if (loop) {
            src.loop = true;
            src.loopStart = begin;
            src.loopEnd = begin + defs[name].dur;
            src.start(0, begin);
        } else {
            src.start(0, begin, defs[name].dur);
        }
        playing.push(src);
        src.onended = function () { playing = playing.filter(function (s) { return s !== src; }); };
    }

    /** Flash's Sound.stop() silences every sound on the timeline, not just its own. */
    function stopAll() {
        wanted = null;
        playing.forEach(function (s) { s.stop(); });
        playing = [];
    }

    window.Sound11 = {
        unlock: unlock,
        start: start,
        stopAll: stopAll,
        setVolume: function (v) { volume = v; if (master) master.gain.value = v; },
        debug: function () { return {state: ctx && ctx.state, decoded: Object.keys(buffers), playing: playing.length}; }
    };
})();
