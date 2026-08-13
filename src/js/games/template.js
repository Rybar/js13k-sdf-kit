// @ts-check
/**
 * The blank starting point. Copy it, point ENTRY or game.js's import at the
 * copy, and build.
 *
 * `init` receives what game.js makes: the 2D context, the canvas size, the
 * held-key Set, the canvas itself, and the generated 256-colour palette that
 * the SDF bakers quantise into.
 */

let ctx, W, H, keys;

export default {
  init(o) {
    ({ ctx, W, H, keys } = o);
  },

  /** The first click. It is also the audio unlock — see game.js. */
  onClick() {},

  update(dt) {},

  draw() {
    ctx.fillStyle = '#1a1c20';
    ctx.fillRect(0, 0, W, H);
  },
};
