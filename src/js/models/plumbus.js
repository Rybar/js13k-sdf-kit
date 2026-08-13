/**
 * A plumbus. Everyone has one at home.
 *
 * A tall fleshy body with a wide rounded grumbo on top, a groove cut round the
 * waist, a flared base, two nubs hanging off the left underside and a tail
 * that sweeps out to the right.
 *
 * `[parts, mats, view]`, parts stride 13:
 *   [kind, x, y, z, rx, ry, rz, a, b, c, round, blend, mat]
 */
export default [[
  // the body: a tall egg, then a wider dome melted onto its top
  8, 0, 0.02, 0, 0, 0, 0, 0.255, 0.44, 0.24, 0, 0, 0,
  0, 0, 0.30, 0, 0, 0, 0, 0, 0, 0, 0.275, 0.13, 0,
  // the flared base
  8, 0, -0.36, 0, 0, 0, 0, 0.265, 0.17, 0.25, 0, 0.13, 0,
  // nubs: cones with the narrow end DOWN (a is the bottom radius). rz leans
  // the fat end back INTO the base, which is what makes them read as attached
  5, -0.18, -0.60, 0.10, 0, 0, -0.05, 0.015, 0.15, 0.08, 0.02, 0.07, 0,
  5, -0.16, -0.63, -0.09, 0, 0, -0.065, 0.015, 0.13, 0.07, 0.02, 0.07, 0,
  // tail: two cones, the second continuing the sweep out to the right
  5, 0.20, -0.52, 0, 0, 0, 0.075, 0.05, 0.22, 0.105, 0.03, 0.13, 0,
  5, 0.449, -0.775, 0, 0, 0, 0.19, 0.008, 0.16, 0.05, 0.02, 0.06, 0,
  // the waist groove, cut last so it bites everything above it
  35, 0, 0.03, 0, 0, 0, 0, 0.26, 0, 0, 0.055, 0.03, 1,
  // a little shadow bedded into the groove
  64, 0, 0.0, 0, 0, 0, 0, 0, 0, 0, 0.20, 0.06, 1,
], [
  [0.92, 0.68, 0.62],   // 0 flesh
  [0.74, 0.46, 0.44],   // 1 the groove and the shadow in it
], {yaw: 0.06, pitch: 0.10, scale: 1.75, spec: 0.35, ao: 1, exposure: 1.15, vy: -0.14}];
