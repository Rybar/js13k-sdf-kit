/**
 * An ingot: a bevelled bar, rotated on two axes so it sits at an angle. 39
 * numbers.
 *
 * The two subtracted boxes are the bevel — cutting a rounded box away from the
 * top and bottom of a sharp one is cheaper than a primitive that has the
 * shape.
 */
export default [[
  1, 0, 0, 0, 0, 0.04, 0.02, 0.34, 0.5, 0.34, 0.02, 0, 0,
  33, 0, 0.62, 0, 0, 0, 0, 0.5, 0.22, 0.5, 0.15, 0.12, 0,
  33, 0, -0.62, 0, 0, 0, 0, 0.5, 0.22, 0.5, 0.15, 0.12, 0,
], [
  [0.90, 0.70, 0.20],   // 0 gold
], {yaw: 0.06, pitch: 0.09, scale: 1.7, spec: 0.35}];
