/**
 * game.js — the entry point. Canvas only: no indexed framebuffer, no palette
 * image.
 *
 * The whole visual stack is: generate a palette, bake SDF models into one
 * offscreen canvas, and draw sub-rects of it with `drawImage` onto a small
 * canvas that CSS scales up. The palettised look survives because the pixels
 * were quantised when they were BAKED, not because anything enforces it at
 * draw time — which is the entire reason an indexed framebuffer is not here.
 *
 * Point ENTRY at another module to build a different game:
 *
 *   ENTRY=./src/js/game.js npm run build
 */
import { genPalette } from './core/palette.js';
import { audioCtx } from './core/utils.js';
import Game from './games/sdfcanvas.js';

const W = 480, H = 270;

document.body.style = 'margin:0;background:#000;overflow:hidden;height:100vh';

const canvas = document.createElement('canvas');
canvas.width = W;
canvas.height = H;
// The low-resolution look, in two lines: never resample, and scale by whole
// numbers so a pixel stays a square.
canvas.style.imageRendering = 'pixelated';
const fit = () => {
  const s = Math.max(1, Math.min(innerWidth / W, innerHeight / H) | 0);
  canvas.style.width = W * s + 'px';
  canvas.style.height = H * s + 'px';
};
onresize = fit;
fit();
// The canvas goes into the section index.html centers. A canvas appended to
// the flex BODY sits beside the full-width section and pushes half the game
// off screen.
document.getElementById('game').append(canvas);

const ctx = canvas.getContext('2d');
ctx.imageSmoothingEnabled = false;

// Keys: a Set is the whole input system a prototype needs.
const keys = new Set();
onkeydown = e => keys.add(e.key);
onkeyup = e => keys.delete(e.key);

// The click that leaves the loading screen is also the audio unlock. Browsers
// only honour resume() during user activation, so a resume() from the rAF loop
// silently leaves the context suspended — this handler is the one place it
// counts. audioCtx is undefined until initAudio() runs.
onclick = () => {
  audioCtx?.resume();
  Game.onClick();
};

// `canvas` rides along for mouse-aim games: reading it back off the DOM as
// ctx.canvas breaks in MINIFY — `canvas` is on the crunch-props allowlist,
// so the access gets mangled while the context's real property does not.
Game.init({ ctx, W, H, keys, canvas, pal: genPalette() });

let last = performance.now();
const loop = now => {
  const dt = now - last;
  last = now;
  Game.update(dt);
  Game.draw();
  requestAnimationFrame(loop);
};
requestAnimationFrame(loop);
