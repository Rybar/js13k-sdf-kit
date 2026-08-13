/**
 * hero — a six-frame side-on walk on the creature model.
 *
 * `[model, view, w, h, frames, fps, mode, channels]`. A channel is
 * `[target, one value per frame]`. A NUMBER target is `part * 13 + column` into
 * the flat parts array; a STRING target is a view dial.
 *
 * The creature's rows are: 0 body, 1 head, 2 and 3 arms, 4 and 5 legs, 6 and 7
 * eyes, 8 the painted belly. Column 4 is `rx`, so a leg swing is one channel.
 * The legs lead and the arms counter-swing at half the amplitude, which is what
 * makes a walk read as a walk.
 *
 * THE SIX SAMPLES ARE OFF THE QUARTER POINTS on purpose. A sine sampled six
 * times from zero gives frame 0 and frame 2 the same value, and a walk that
 * repeats a pose reads as a stutter. Sampling a quarter step in avoids every
 * such pair.
 *
 * THE FRAME IS `fit clip`'s: 23x40 rather than the 40x40 it was authored at,
 * which is 42% fewer pixels to bake and to pack. One frame for all six poses,
 * because six frames each fitted to their own art would put the origin in six
 * different places and the character would shift under itself as it walked.
 *
 * 33 numbers, against 117 for one more copy of the model.
 */
import creature from '../models/creature.js';

export default [creature, { yaw: 0.25, scale: 1.0645, vx: 0 }, 23, 40, 6, 10, 0, [
  [56, 0.02, 0.06, 0.04, -0.02, -0.06, -0.04],      // part 4, col 4 (rx) — near leg
  [69, -0.02, -0.06, -0.04, 0.02, 0.06, 0.04],      // part 5, col 4 (rx) — far leg
  [30, -0.01, -0.03, -0.02, 0.01, 0.03, 0.02],      // part 2, col 4 (rx) — near arm
  [43, 0.01, 0.03, 0.02, -0.01, -0.03, -0.02],      // part 3, col 4 (rx) — far arm
  ['vy', -0.0048, -0.0448, -0.0048, -0.0048, -0.0448, -0.0048],   // the body dips at contact
]];

/**
 * The editor's copy: a NAMED export, so a game that imports the default only
 * never pays for it. Verified at 0 B (plans/sdf-anim.md section 13).
 *
 * EACH PIVOT SITS ON ITS OWN LIMB'S CENTRE, which is what makes the channels
 * above five rows instead of twenty-four. A pivot at the shoulder or the hip is
 * the anatomically right one and would swing the limb in an arc — but a group
 * turn writes all six columns of every member, so it would cost four rows a
 * limb whether or not they move. At 23x40 the difference is a pixel or two of
 * arc; at 168 numbers against 33 it is most of the clip. Move a pivot to the
 * joint if a bigger sprite ever makes the arc worth it — the byte counter in
 * the anim tab shows what it costs.
 */
export const rig = {
  groups: [
    { name: 'near leg', pivot: [-0.17, -0.52, 0], parts: [4] },
    { name: 'far leg', pivot: [0.17, -0.52, 0], parts: [5] },
    { name: 'near arm', pivot: [-0.38, 0.02, 0], parts: [2] },
    { name: 'far arm', pivot: [0.38, 0.02, 0], parts: [3] },
  ],
};
