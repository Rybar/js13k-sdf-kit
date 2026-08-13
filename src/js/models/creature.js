/**
 * A creature: smooth-unioned capsules with a painted belly, and the reference
 * for what the format carries. 117 numbers.
 *
 * The last part is PAINT (64): a soft colour volume that lightens the belly
 * without touching the silhouette at all.
 *
 * `[parts, mats, view]`, parts stride 13:
 *   [kind, x, y, z, rx, ry, rz, a, b, c, round, blend, mat]
 * See src/js/core/sdf.js for what `a b c` mean per primitive. Add 32 to the
 * kind to SUBTRACT it, 64 to make it PAINT.
 */
export default [[
  0, 0, -0.1, 0, 0, 0, 0, 0, 0, 0, 0.42, 0, 1,
  0, 0, 0.42, 0, 0, 0, 0, 0, 0, 0, 0.30, 0.18, 1,
  2, -0.38, 0.02, 0, 0, 0, 0, -0.14, -0.22, 0, 0.11, 0.12, 1,
  2, 0.38, 0.02, 0, 0, 0, 0, 0.14, -0.22, 0, 0.11, 0.12, 1,
  2, -0.17, -0.52, 0, 0, 0, 0, 0, -0.16, 0, 0.12, 0.10, 1,
  2, 0.17, -0.52, 0, 0, 0, 0, 0, -0.16, 0, 0.12, 0.10, 1,
  0, -0.12, 0.48, 0.24, 0, 0, 0, 0, 0, 0, 0.07, 0, 0,
  0, 0.12, 0.48, 0.24, 0, 0, 0, 0, 0, 0, 0.07, 0, 0,
  64, 0, -0.18, 0.3, 0, 0, 0, 0, 0, 0, 0.26, 0.2, 2,
], [
  [0.85, 0.75, 0.55],   // 0 bone — the eyes
  [0.30, 0.55, 0.35],   // 1 moss — the body
  [0.55, 0.70, 0.45],   // 2 pale moss — the painted belly
], {yaw: 0.06, pitch: 0.09, scale: 1.7, spec: 0.35}];
