/**
 * Render every model in src/js/models/, time it, and write contact sheets to
 * .artifacts/sdf/.
 *
 *   npm run sdf-shots
 *
 * Node only: the runtime has no DOM dependency, and this harness exists partly
 * to keep proving that.
 */
import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import SDF from '../../src/js/core/sdf.js';
import { genPalette } from '../../src/js/core/palette.js';
import creature from '../../src/js/models/creature.js';
import crate from '../../src/js/models/crate.js';
import potion from '../../src/js/models/potion.js';
import ingot from '../../src/js/models/ingot.js';

// By name, because the harness walks MODELS below.
const props = { creature, crate, potion, ingot };
import { pngPalette, writePNG } from '../shared/nodeutil.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const OUT = join(ROOT, '.artifacts', 'sdf');
mkdirSync(OUT, { recursive: true });

const W = 96, H = 96;
const MODELS = ['creature', 'crate', 'potion', 'ingot'];
const imagePal = pngPalette(join(ROOT, 'src', 'assets', 'palette.png'));
const genPal = genPalette();

const sheet = (file, list, pal, cols = list.length) => {
  const rows = Math.ceil(list.length / cols);
  const out = new Uint8ClampedArray(W * cols * H * rows * 4);
  list.forEach((col, i) => {
    const cx = (i % cols) * W, cy = Math.floor(i / cols) * H;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const c = col[y * W + x], o = (((cy + y) * W * cols) + cx + x) * 4;
      out[o] = pal[c * 3];
      out[o + 1] = pal[c * 3 + 1];
      out[o + 2] = pal[c * 3 + 2];
      out[o + 3] = c ? 255 : 40;
    }
  });
  writePNG(file, W * cols, H * rows, out);
};

const s = new SDF(W, H, imagePal, { lo: 1, rampSize: 8 });
const time = (m, view) => {
  for (let i = 0; i < 3; i++) s.render(m[0], m[1], view || m[2]);
  const t = performance.now();
  for (let i = 0; i < 5; i++) s.render(m[0], m[1], view || m[2]);
  return (performance.now() - t) / 5;
};

const shots = [];
for (const name of MODELS) {
  const m = props[name];
  const ms = time(m);
  console.log(`${name.padEnd(9)} ${ms.toFixed(1).padStart(5)} ms  ${String(s.px).padStart(5)} px  ` +
    `${m[0].length / 13} parts  ${m[0].length} numbers`);
  shots.push(Uint8Array.from(s.col));
}
sheet(join(OUT, 'models.png'), shots, imagePal);

// Eight yaws of one model: the same numbers, eight sprites. Most of the
// argument for this renderer is in this one image.
const turn = [];
for (let i = 0; i < 8; i++) {
  const m = props.creature;
  s.render(m[0], m[1], { ...m[2], yaw: i / 8 });
  turn.push(Uint8Array.from(s.col));
}
sheet(join(OUT, 'turn.png'), turn, imagePal);

// The authored palette against the generated one. If these are hard to tell
// apart, the palette image is 1,764 B the zip does not need.
const cmp = [];
for (const pal of [imagePal, genPal]) {
  const r = new SDF(W, H, pal, { lo: 1, rampSize: 8 });
  for (const name of MODELS) {
    const m = props[name];
    r.render(m[0], m[1], m[2]);
    cmp.push(Uint8Array.from(r.col));
  }
}
// Both rows drawn through their OWN palette, which is the honest comparison.
{
  const cols = MODELS.length;
  const out = new Uint8ClampedArray(W * cols * H * 2 * 4);
  cmp.forEach((col, i) => {
    const pal = i < cols ? imagePal : genPal;
    const cx = (i % cols) * W, cy = Math.floor(i / cols) * H;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const c = col[y * W + x], o = (((cy + y) * W * cols) + cx + x) * 4;
      out[o] = pal[c * 3];
      out[o + 1] = pal[c * 3 + 1];
      out[o + 2] = pal[c * 3 + 2];
      out[o + 3] = c ? 255 : 40;
    }
  });
  writePNG(join(OUT, 'palette-compare.png'), W * cols, H * 2, out);
}

// --- scaling ------------------------------------------------------------------
console.log('\nsize (8-part model):');
for (const n of [48, 64, 96, 128, 192, 256]) {
  const r = new SDF(n, n, imagePal, { lo: 1, rampSize: 8 });
  const m = props.creature;
  for (let i = 0; i < 3; i++) r.render(m[0], m[1], m[2]);
  const t0 = performance.now();
  for (let i = 0; i < 5; i++) r.render(m[0], m[1], m[2]);
  console.log(`  ${String(n).padStart(3)}x${n}  ${((performance.now() - t0) / 5).toFixed(1).padStart(5)} ms`);
}

// --- size ---------------------------------------------------------------------
const bytes = files => {
  const src = files.map(f => readFileSync(join(ROOT, f), 'utf8')).join('\n');
  let min = src;
  try {
    min = execFileSync(join(ROOT, 'node_modules', '.bin', 'terser'),
      ['-m', '-c', 'passes=3,unsafe=true', '--module'], { input: src, encoding: 'utf8' });
  } catch { /* raw */ }
  return [min.length, gzipSync(Buffer.from(min), { level: 9 }).length];
};
for (const [label, files] of [
  ['quant.js', ['src/js/core/quant.js']],
  ['sdf.js', ['src/js/core/sdf.js']],
  ['palette.js', ['src/js/core/palette.js']],
  ['all three', ['src/js/core/quant.js', 'src/js/core/sdf.js', 'src/js/core/palette.js']],
]) {
  const [t, g] = bytes(files);
  console.log(`${label.padEnd(12)} ${String(t).padStart(6)} B terser  ${String(g).padStart(5)} B gzip`);
}
console.log(`\nwrote ${OUT.replace(ROOT + '/', '')}/{models,turn,palette-compare}.png`);
