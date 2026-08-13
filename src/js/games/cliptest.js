// @ts-check
/**
 * The minimal proof that a CLIP is just sheet rows.
 *
 * `clipSheet(HERO)` is concatenated onto the ordinary sheet, so the six walk
 * frames bake in the same pass as the props and are drawn by the same one-line
 * `drawImage`. The game owns the ids: the clip starts where the sheet file
 * ends, which is why adding a frame can never move a prop's id.
 *
 * Arrow keys walk. The clip is baked at `yaw: 0.25`, which faces LEFT, so
 * walking right is the flipped one — `ctx.scale(-1, 1)` rather than a second
 * baked facing set, because the clip is frames only (plans/sdf-anim.md
 * section 15).
 */
import { sheetBaker } from '../core/sdfsheet.js';
import { clipSheet } from '../core/sdfanim.js';
import { bakeFont } from '../core/font.js';
import SHEET from '../sheets/props.js';
import HERO from '../clips/hero.js';

// The clip's first sprite id, and the two numbers the game needs from it.
// Read the size off the clip rather than repeating it: `fit clip` changes both
// numbers whenever the poses change, and a game holding its own copy would put
// the feet through the floor the first time it did.
const HERO0 = SHEET.length, HW = HERO[2], HH = HERO[3], FRAMES = HERO[4], FPS = HERO[5];
const CRATE = 8, POTION = 9, INGOT = 10;
const PROP = 32, SPEED = 0.08, GROUND = 190;

let ctx, W, H, keys, baker, rects, sheet, font;
let px, flip, walk, loading;

/** Draw sprite `id` with its top-left at (x, y). */
function sprite(id, x, y) {
  const t = rects, i = id * 4;
  ctx.drawImage(sheet, t[i], t[i + 1], t[i + 2], t[i + 3], x | 0, y | 0, t[i + 2], t[i + 3]);
}

export default {
  init(o) {
    ({ ctx, W, H, keys } = o);
    baker = sheetBaker([...SHEET, ...clipSheet(HERO)], o.pal);
    rects = baker.rects;
    sheet = baker.canvas;
    font = bakeFont('#cfd3da');
    loading = true;
    px = W / 2;
    flip = 1;
    walk = 0;
  },

  onClick() {},

  update(dt) {
    if (loading) {
      baker.step(8);
      loading = !baker.done();
      return;
    }
    const mx = (keys.has('ArrowLeft') ? -1 : 0) + (keys.has('ArrowRight') ? 1 : 0);
    if (mx) {
      px += mx * SPEED * dt;
      // The baked art faces left, so it is the RIGHT walk that gets mirrored.
      flip = -mx;
      // The clock advances only while walking, so the clip stops on the frame
      // it reached rather than snapping back to a pose nothing asked for.
      walk += dt;
    }
    px = Math.max(0, Math.min(W - HW, px));
  },

  draw() {
    ctx.fillStyle = '#23262c';
    ctx.fillRect(0, 0, W, H);
    if (loading) {
      font.draw(ctx, 'baking sprites', 200, 126);
      ctx.fillStyle = '#556';
      ctx.fillRect(180, 140, 120, 8);
      ctx.fillStyle = '#fff';
      ctx.fillRect(180, 140, 120 * baker.progress(), 8);
      return;
    }
    ctx.fillStyle = '#1a1c20';
    ctx.fillRect(0, GROUND + HH - 4, W, H);

    sprite(CRATE, 90, GROUND + HH - PROP);
    sprite(POTION, 300, GROUND + HH - PROP);
    sprite(INGOT, 380, GROUND + HH - PROP);

    // The whole run time of the animation: pick a frame, draw a sprite.
    const id = HERO0 + ((walk * FPS / 1000) | 0) % FRAMES;
    if (flip < 0) {
      ctx.save();
      ctx.translate((px | 0) + HW, 0);
      ctx.scale(-1, 1);
      sprite(id, 0, GROUND);
      ctx.restore();
    } else {
      sprite(id, px, GROUND);
    }

    font.draw(ctx, `arrows walk - ${FRAMES} baked frames of one model`, 8, 8);
  },
};
