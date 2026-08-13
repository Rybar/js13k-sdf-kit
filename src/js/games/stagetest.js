// @ts-check
/**
 * Minimal proof of the stage system (core/stage.js + tools/stagetool): a
 * moving rect with gravity and box ground collision, a parallaxed
 * background, and an object pickup. Mirrors the role worldtest.js plays for
 * the RetroBuffer world system — not the shipped default; point game.js's
 * import here to try it.
 *
 * The art is one SDF sheet (src/js/sheets/props.js), so the whole stage
 * carries no pixels: it is a list of ids, positions and parallax rates over
 * models that render at boot.
 */
import { stageBaker, drawStage, hitStage, eachObject, kvOf } from '../core/stage.js';
import { bakeFont } from '../core/font.js';
import stage from '../stages/test.js';

let ctx, W, H, keys, art, font;
let px, py, vy, onGround, loading;
let camx, camy;
let pickups; // [{ x, y, sx, sy, w, h, got }] built once from stage[3] at load

const PW = 12, PH = 20;
const GRAVITY = 0.0016, MOVE = 0.22, JUMP = 0.6, PROBE = 3;

export default {
  init(o) {
    ({ ctx, W, H, keys } = o);
    art = stageBaker(stage, o.pal);
    font = bakeFont('#cfd3da');
    loading = true;
    px = 20; py = 150; vy = 0; onGround = false;
    camx = 0; camy = 0;

    // The live pickup list comes from the stage's objects. A real game would
    // branch on more kv tags (enemy/gate/spawn/…); this proof needs one.
    pickups = [];
    eachObject(stage, (ix, x, y, k, id) => {
      if (kvOf(stage, ix, 'pickup')) {
        const t = art.srcs[k].rects, j = id * 4;
        pickups.push({ x, y, sx: t[j], sy: t[j + 1], w: t[j + 2], h: t[j + 3], got: false });
      }
    });
  },

  onClick() {},

  update(dt) {
    if (loading) {
      art.step(8);
      loading = !art.done();
      return;
    }

    const move = (keys.has('ArrowLeft') ? -1 : 0) + (keys.has('ArrowRight') ? 1 : 0);
    px += move * MOVE * dt;

    vy = Math.min(vy + GRAVITY * dt, 1.2);
    py += vy;

    // Ground probe: a thin box just past the feet. On a hit, snap to the
    // AABB's y0 — the box's top surface.
    const hit = hitStage(stage, px, py + PH, px + PW, py + PH + PROBE, 0);
    onGround = false;
    if (hit >= 0 && vy >= 0) {
      const surface = stage[2][hit + 2];
      if (py + PH >= surface) { py = surface - PH; vy = 0; onGround = true; }
    }
    if (onGround && keys.has('ArrowUp')) { vy = -JUMP; onGround = false; }

    camx = Math.max(0, px + PW / 2 - W / 2);
    for (const p of pickups)
      if (!p.got && px < p.x + p.w && p.x < px + PW && py < p.y + p.h && p.y < py + PH)
        p.got = true;
  },

  draw() {
    ctx.fillStyle = '#12141a';
    ctx.fillRect(0, 0, W, H);
    if (loading) {
      font.draw(ctx, 'baking sprites', 190, 126);
      ctx.fillStyle = '#556';
      ctx.fillRect(180, 140, 120, 8);
      ctx.fillStyle = '#fff';
      ctx.fillRect(180, 140, 120 * art.progress(), 8);
      return;
    }

    // Two calls with a depth split put the player between the background and
    // whatever should occlude it — the same bracket sceneUnder/sceneOver and
    // drawWorld use.
    drawStage(ctx, stage, art.srcs, camx, camy, W, H, 0, 120);

    ctx.fillStyle = '#e8e2d0';
    ctx.fillRect((px - camx) | 0, (py - camy) | 0, PW, PH);

    drawStage(ctx, stage, art.srcs, camx, camy, W, H, 120, 256);

    for (const p of pickups) {
      if (p.got) continue;
      ctx.drawImage(art.srcs[0].canvas, p.sx, p.sy, p.w, p.h,
        (p.x - camx) | 0, (p.y - camy) | 0, p.w, p.h);
    }

    font.draw(ctx, 'arrows move and jump', 8, 8);
    font.draw(ctx, `left ${pickups.filter(p => !p.got).length}`, 8, 19);
  },
};
