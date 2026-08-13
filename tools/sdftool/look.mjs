/**
 * A/B the look dials.
 *
 *   node tools/sdftool/look.mjs <set>
 *
 * sets: exposure · spec · ao · outline · shadow · light · fog · all
 *
 * Writes a contact sheet per set to .artifacts/sdf/look-<set>.png, one column
 * per setting, and prints the millisecond cost of each. The point is to decide
 * defaults from a picture and a number rather than from a preference.
 */
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import SDF from '../../src/js/core/sdf.js';
import { genPalette } from '../../src/js/core/palette.js';
import creature from '../../src/js/models/creature.js';
import crate from '../../src/js/models/crate.js';
import { writePNG } from '../shared/nodeutil.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const OUT = join(ROOT, '.artifacts', 'sdf');
mkdirSync(OUT, { recursive: true });

const pal = genPalette();
const W = 112, H = 112;
const s = new SDF(W, H, pal, { lo: 1, rampSize: 8 });

// A light material and a dark one, because the dials that clip only clip on
// the light one and the dials that crush only crush on the dark one.
const LIGHT = [[0.82, 0.78, 0.7]];
const SUBJECTS = [
  ['creature', creature[0], creature[1]],
  ['crate', crate[0], crate[1]],
  ['pale', creature[0], LIGHT],
];

const BASE = { yaw: 0.06, pitch: 0.09, scale: 1.7 };

const SETS = {
  exposure: [['dim', { exposure: 0.8 }], ['default', {}], ['hot', { exposure: 1.25 }]],
  spec: [['none', { spec: 0 }], ['0.2', { spec: 0.2 }], ['0.35', { spec: 0.35 }], ['0.6', { spec: 0.6 }]],
  ao: [['off', { ao: 0 }], ['0.5', { ao: 0.5 }], ['1', { ao: 1 }], ['1.6', { ao: 1.6 }]],
  outline: [['off', { outline: 0 }], ['1 step', { outline: 1 }], ['2 steps', { outline: 2 }],
    ['3 steps', { outline: 3 }]],
  shadow: [['off', { shadow: 0 }], ['on', { shadow: 1 }]],
  // The second light, from the wrap fill it defaults to, out to the two things
  // steering it buys: a cool fill under a warm key, and a rim.
  light: [
    ['default', {}],
    ['warm key', { lr: 1, lg: 0.86, lb: 0.66 }],
    ['cool fill', { lr: 1, lg: 0.86, lb: 0.66, l2i: 0.22, l2r: 0.55, l2g: 0.7, l2b: 1 }],
    ['rim', { li: 0.6, l2i: 0.5, l2w: 0, l2x: 0.9, l2y: 0.3, l2z: 0.5, l2r: 1, l2g: 0.9, l2b: 0.75 }],
  ],
  // Depth haze. The last column is what a background sprite on a stage would
  // bake with, which is the whole reason `fog` is a per-sprite dial.
  fog: [
    ['off', { fog: 0 }],
    ['0.3 dark', { fog: 0.3 }],
    ['0.5 blue', { fog: 0.5, fogr: 0.35, fogg: 0.5, fogb: 0.8 }],
    ['0.9 blue', { fog: 0.9, fogr: 0.35, fogg: 0.5, fogb: 0.8 }],
  ],
};

const set = process.argv[2] || 'all';
const runs = set === 'all' ? Object.keys(SETS) : [set];
if (!runs.every(r => SETS[r])) {
  console.error(`unknown set: ${set}\nsets: ${Object.keys(SETS).join(' · ')} · all`);
  process.exit(1);
}

for (const name of runs) {
  const variants = SETS[name];
  const cells = [];
  console.log(`\n${name}`);
  for (const [subject, parts, mats] of SUBJECTS) {
    const times = [];
    for (const [, o] of variants) {
      const view = { ...BASE, spec: 0.35, ...o };
      for (let i = 0; i < 2; i++) s.render(parts, mats, view);
      const t0 = performance.now();
      for (let i = 0; i < 5; i++) s.render(parts, mats, view);
      times.push((performance.now() - t0) / 5);
      cells.push(Uint8Array.from(s.col));
    }
    console.log(`  ${subject.padEnd(9)} ${variants.map(([l], i) =>
      `${l} ${times[i].toFixed(1)}ms`).join('   ')}`);
  }
  const cols = variants.length;
  const rows = SUBJECTS.length;
  const out = new Uint8ClampedArray(W * cols * H * rows * 4);
  cells.forEach((col, i) => {
    const cx = (i % cols) * W, cy = Math.floor(i / cols) * H;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const c = col[y * W + x], o = (((cy + y) * W * cols) + cx + x) * 4;
      out[o] = pal[c * 3];
      out[o + 1] = pal[c * 3 + 1];
      out[o + 2] = pal[c * 3 + 2];
      out[o + 3] = c ? 255 : 40;
    }
  });
  writePNG(join(OUT, `look-${name}.png`), W * cols, H * rows, out);
  console.log(`  -> .artifacts/sdf/look-${name}.png  (columns: ${variants.map(v => v[0]).join(', ')})`);
}
