/**
 * A crate: one box with two plank grooves CUT out of it. 39 numbers.
 *
 * 33 is 1 + 32 — a box, subtracted. Occlusion is what makes the grooves read
 * as geometry rather than as painted lines.
 */
export default [[
  1, 0, 0, 0, 0, 0, 0, 0.5, 0.5, 0.5, 0.06, 0, 0,
  33, 0, 0.12, 0, 0, 0, 0, 0.56, 0.03, 0.56, 0.01, 0.02, 0,
  33, 0, -0.2, 0, 0, 0, 0, 0.56, 0.03, 0.56, 0.01, 0.02, 0,
], [
  [0.65, 0.25, 0.20],   // 0 rust
], {yaw: 0.06, pitch: 0.09, scale: 1.7, spec: 0.35}];
