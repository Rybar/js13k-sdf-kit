// @ts-check
/**
 * The same vertical slice as sdftest.js, with no indexed framebuffer: sprites
 * are baked into one offscreen canvas and drawn with `drawImage`.
 *
 * Boots through src/js/game.js. sdftest.js is the same slice through
 * RetroBuffer — same models, same eight facings, same bake-at-load — so the
 * only variable is whether the frame goes through an indexed buffer.
 *
 * The sprite list is a SHEET FILE (src/js/sheets/props.js), authored in the
 * sdftool. Ids are its positions, so the constants below name the ids the
 * game cares about rather than the game building the list itself.
 */
import { sheetBaker } from '../core/sdfsheet.js';
import { bakeFont } from '../core/font.js';
import SHEET from '../sheets/props.js';
import { initAudio, playSound, soundsReady, totalSounds } from '../core/utils.js';
import MusicPlayer from '../core/musicplayer.js';
import tada from '../sounds/tada.js';
import song from '../sounds/song.js';

// Numeric indices, never string keys: a key written as a runtime string and
// read back as static property access gets renamed by the MINIFY build's
// property mangler while the stored key does not, which reads as silent
// undefineds in dist and works fine in dev (CLAUDE.md's rule; it silenced all
// audio in the built demo once).
const TADA = 0, SONG = 1;

let ctx, W, H, keys, baker, rects, sheet, bank, font;
let px, py, facing, walk, loading, started;
let props;

// Sprite ids into SHEET: eight facings of one model, then the props. The
// facings are ids 0..7 in yaw order, which is what lets a facing be an index.
const FACINGS = 8;
const CRATE = 8, POTION = 9, INGOT = 10;
const SPRITE = 40, PROP = 32;
const SPEED = 0.09;

/** Draw sprite `id` with its top-left at (x, y). One call, GPU-side. */
function sprite(id, x, y) {
  const t = rects, i = id * 4;
  ctx.drawImage(sheet, t[i], t[i + 1], t[i + 2], t[i + 3], x | 0, y | 0, t[i + 2], t[i + 3]);
}

export default {
  init(o) {
    ({ ctx, W, H, keys } = o);
    baker = sheetBaker(SHEET, o.pal);
    rects = baker.rects;
    sheet = baker.canvas;
    // The glyph strip bakes once, in one colour. A second colour is a second
    // bakeFont() and another 95x9 canvas, which is cheaper than tinting at
    // draw time — and the whole point of a pixel font is that its pixels are
    // decided, not filtered.
    font = bakeFont('#cfd3da');
    // Sounds render in the background while the sprites bake — both are
    // "generate the asset at boot", and they overlap for free.
    bank = initAudio([tada, song], MusicPlayer);
    loading = true;
    started = false;
    px = W / 2;
    py = H / 2;
    facing = 0;
    walk = 0;
    props = [
      { id: CRATE, x: 90, y: 70 }, { id: POTION, x: 300, y: 60 },
      { id: INGOT, x: 380, y: 170 }, { id: CRATE, x: 150, y: 190 },
      { id: INGOT, x: 60, y: 160 },
    ];
  },

  /** Both assets are done, and the player has clicked: start the song and play. */
  onClick() {
    if (loading || started) return;
    started = true;
    playSound(bank[SONG], 1, 0, 0.35, true);
  },

  update(dt) {
    if (loading) {
      // The bake IS the loading screen: 8 ms a frame, and the render is
      // identical however the work is split. The sounds render on their own
      // timers in the gaps between those slices, so the two finish together
      // for free — and the screen is not done until BOTH are, which is what
      // makes bank[SONG] safe to play the moment the player clicks.
      baker.step(8);
      loading = !(baker.done() && soundsReady >= totalSounds);
      return;
    }
    // Nothing moves until the click. That click is the audio unlock (see
    // game.js) — the one gesture a browser lets resume() run inside.
    if (!started) return;

    const mx = (keys.has('ArrowLeft') ? -1 : 0) + (keys.has('ArrowRight') ? 1 : 0);
    const my = (keys.has('ArrowUp') ? -1 : 0) + (keys.has('ArrowDown') ? 1 : 0);

    if (mx || my) {
      const l = Math.hypot(mx, my);
      px += (mx / l) * SPEED * dt;
      py += (my / l) * SPEED * dt;
      // Screen direction to a facing: atan2 in turns, snapped to eight. The
      // model faces +Z at yaw 0, which is INTO the screen, so something
      // walking down-screen faces you — hence the half-turn offset.
      facing = Math.round((Math.atan2(mx, -my) / (Math.PI * 2) + 0.5) * FACINGS) & (FACINGS - 1);
      walk += dt;
    } else {
      walk = 0;
    }
    px = Math.max(0, Math.min(W - SPRITE, px));
    py = Math.max(0, Math.min(H - SPRITE, py));

    // Walk over a prop to collect it — something has to make a noise, or the
    // audio is not really in the build.
    for (let i = props.length; i--;) {
      const p = props[i];
      if (Math.abs(p.x + PROP / 2 - px - SPRITE / 2) < 20
        && Math.abs(p.y + PROP / 2 - py - SPRITE / 2) < 20) {
        props.splice(i, 1);
        playSound(bank[TADA], 1, 0, 0.5);
      }
    }
  },

  draw() {
    if (loading || !started) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
      if (loading) {
        // One bar for two jobs: the sprite bake and the sound render are the
        // same kind of work, and the player has no reason to see them apart.
        font.draw(ctx, 'baking sprites and sounds', 180, 126);
        ctx.fillStyle = '#556';
        ctx.fillRect(180, 140, 120, 8);
        ctx.fillStyle = '#fff';
        ctx.fillRect(180, 140, 120 * (baker.progress() + soundsReady / totalSounds) / 2, 8);
      } else {
        font.draw(ctx, 'click to start', 190, 140);
      }
      return;
    }

    // Ground: two greys of the generated palette, banded.
    ctx.fillStyle = '#23262c';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#1a1c20';
    for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 2);

    // Depth sort by feet — the one line that makes a sheet of sprites read as
    // a scene.
    const all = props.map(p => ({ ...p, s: PROP }))
      .concat([{ id: facing, x: px, y: py, s: SPRITE }])
      .sort((a, b) => (a.y + a.s) - (b.y + b.s));

    for (const o of all) {
      // A shadow, and the honest answer to "where did the blend modes go":
      // globalAlpha is one property, and it is the browser's compositor doing
      // the work. The pixels it produces are NOT palette colours, which is a
      // deliberate trade for a shadow and would be the wrong one for a sprite.
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = '#000';
      ctx.beginPath();
      ctx.ellipse(o.x + o.s / 2, o.y + o.s - 5, o.s / 3, o.s / 9, 0, 0, 7);
      ctx.fill();
      ctx.globalAlpha = 1;
      const bob = o.id === facing && walk && Math.sin(walk / 90) > 0 ? -1 : 0;
      sprite(o.id, o.x, o.y + bob);
    }

    font.draw(ctx, 'arrows move - 8 facings from one model', 8, 8);
    font.draw(ctx, `props left ${props.length}`, 8, 19);
  },
};
