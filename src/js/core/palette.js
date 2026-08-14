/**
 * palette.js — 256 colours, 32 ramps of 8, generated from 192 hex digits.
 * approximating Duel palette  https://lospec.com/palette-list/duel
 *
 * WHY THIS EXISTS. Shipping the palette as an image costs 1,764 B in the zip:
 * base64 of an already-compressed file is incompressible, and that is 13% of
 * the whole budget. This module replaces it for 361 B.

/**
 * The dark and light end of all 32 ramps, sampled from src/assets/palette.png:
 * one hex digit per channel, six per ramp, dark end first.
 *
 * Hex rather than base64 on purpose — sixteen symbols compress better than
 * sixty-four, and the decode is one parseInt.
 */
const RAMPS = '000fff655fed532fc70238df632fe4234cef021ac31237ef2339d9601fdf333eee'
  + '334ffa322db9312fcd0340dd432fea612ec9335dcf412fcf422d97220cc3620fe5'
  + '224fda2347b3322ea8344dfe0246cf546ff8222cbf22589b422fdc720feb';

/**
 * @param {number} [hueShift] rotate every ramp toward its neighbour, -1..1.
 *   The one dial worth keeping from the procedural version: it re-tints a whole
 *   game for nothing. 0 is the authored palette.
 * @returns {Uint8Array} 768 bytes, RGB per entry
 */
export function genPalette(hueShift = 0) {
  const p = new Uint8Array(768);
  const nib = i => parseInt(RAMPS[i], 16) * 17;
  for (let r = 0; r < 32; r++) {
    // A shift walks the ramp table rather than rotating a hue angle: these are
    // authored colours, and the nearest authored colour is a better answer than
    // a computed one.
    const src = (((r + Math.round(hueShift * 32)) % 32) + 32) % 32;
    for (let s = 0; s < 8; s++) {
      const t = s / 7;
      for (let k = 0; k < 3; k++) {
        const a = nib(src * 6 + k), b = nib(src * 6 + 3 + k);
        p[(r * 8 + s) * 3 + k] = a + (b - a) * t;
      }
    }
  }
  // Index 0 is the transparent entry by convention here, and every renderer
  // takes `lo: 1` so the quantiser never picks it. Forcing it black keeps a
  // stray index 0 from reading as a colour.
  p[0] = p[1] = p[2] = 0;
  return p;
}
