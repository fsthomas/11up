# 11up (JavaScript)

A plain JavaScript/canvas port of `11up.swf`. Open `index.html`; there is no build step and nothing to install.

| File | What it is |
| --- | --- |
| `js/game.js` | The rules, ported from the ActionScript. No drawing code. |
| `js/main.js` | Scenes, input, saved name/volume/scores (localStorage). |
| `js/flash.js` | Small canvas renderer for the SWF's shapes, timelines, buttons and fonts. |
| `js/sound.js` | Web Audio playback of the SWF's sounds. |
| `js/assets.js` | Generated: vector art, fonts, bitmap and sounds pulled from the SWF. |
| `tools/extract_swf.py` | Regenerates `assets.js`: `python tools/extract_swf.py ../11up.swf .` |
| `tools/decompile_swf.py` | Prints the SWF's ActionScript: `python tools/decompile_swf.py ../11up.swf` |
| `tests/audit.js` | Checks every tally against an independent calculation; usage is in the file. |
| `decompiled.as.txt` | Output of the above, for reference. |

In `decompiled.as.txt`, `if (...) { ... continue; // loop back }` is a `for`/`while` loop, and nested
`if (!(x === n))` chains with extra `} else {` lines are `switch` statements.

## Differences from the original

- High scores are kept in the browser instead of being sent to `getScores.php`.
- Being muted no longer erases your saved name and volume setting on the next visit.
- The list shows the top 10 (not 25), without a scroll bar, and highlights a score you just set.
- Only balls you can currently click glow on hover; the original lit up every ball.
- Only the balls you clear score. The original also paid out balls you had unselected, or dropped by clicking the rack.
- Clicking the rack while the table is full costs 100 points and puts the ball at the bottom of the rack. The original threw it away for free.
- Clearing the table stops the clock at once. In the original it ran on behind the bonus screen, eating into the time bonus.
- There is no preloader.
