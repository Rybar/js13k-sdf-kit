# SDF assets — models, sheets and clips in a game

This is the **game-side** guide to the SDF stack. It tells you how to bake art
at boot and draw it. `tools/sdftool/README.md` is the **editor** reference: it
tells you how to author the files this guide consumes.

Terms used here:

- **SDF** — signed distance field. A function that returns the distance from a
  point to a surface. The renderer marches rays through it.
- **Model** — one asset, as a list of primitives. `src/js/models/<name>.js`.
- **Sheet** — the list of sprites a game bakes. `src/js/sheets/<name>.js`.
- **Clip** — one model posed over time. `src/js/clips/<name>.js`.
- **Bake** — render a model to pixels, once, at boot.
- **View** — the render dials: camera angles, scale, lights, fog.

---

## 1. What the stack does

The art is not pixels on disk. It is numbers.

1. `core/palette.js` generates 256 colours from 96 bytes.
2. `core/sdf.js` marches each model into palette indices.
3. `core/sdfsheet.js` bakes the sprites into **one offscreen canvas** and
   returns a rect table.
4. The game draws sub-rects of that canvas with `ctx.drawImage`.

The palettised look lives in the baked pixels. No indexed framebuffer runs at
draw time. This is why the canvas boot needs no palette image and no
framebuffer.

The cost profile is the point:

| asset | source size |
|---|---|
| a crate model | 30 numbers |
| a creature model | 80 numbers |
| an eight-facing set | 8 rows of one number, over one model |
| a six-frame walk | 33 numbers |
| a forty-piece rubble field | 26 numbers |

A model is view-independent. You get a new facing, a new pose or a hazy
background copy from a few numbers, never from a second sprite.

You pay for this in **time at boot**, not in bytes. See section 8.

---

## 2. The three file kinds

### A model — `src/js/models/crate.js`

```js
export default [[
  0, 0, -0.1, 0, 0, 0, 0, 0, 0, 0, 0.42, 0, 1,
  2, 0.38, 0.02, 0, 0, 0, 0, 0.14, -0.22, 0, 0.11, 0.12, 1,
], [
  [0.3, 0.55, 0.35],
], {yaw: 0.06, pitch: 0.09, scale: 1.7, spec: 0.35}];
```

The default export is `[parts, materials, view]`. Parts are flat, stride 13.
The game imports this array and passes it on. It never reads inside it.

### A sheet — `src/js/sheets/props.js`

```js
import creature from '../models/creature.js';
import crate from '../models/crate.js';

export default [
  [creature, {yaw: 0}, 40, 40],       // sprite id 0
  [creature, {yaw: 0.125}, 40, 40],   // id 1
  [crate, {}, 32, 32],                // id 2
  0,                                  // id 3 — tombstone
];
```

A row is `[model, view, w, h]`. **The sprite id is the row index.** A `0` is a
tombstone: the slot renders nothing and keeps the ids after it in place.

The row's view holds only the dials this sprite **overrides**. Everything else
comes from the model's own view. That is why eight facings are eight rows of
one number.

### A clip — `src/js/clips/hero.js`

```js
import creature from '../models/creature.js';

export default [creature, {yaw: 0.25, scale: 1.0645}, 23, 40, 6, 10, 0, [
  [56, 0.02, 0.06, 0.04, -0.02, -0.06, -0.04],   // part 4, column 4 (rx)
  ['vy', 0, -0.04, 0, 0, -0.04, 0],              // a view dial
]];

export const rig = {groups: [...]};              // editor only; costs 0 B
```

The export is `[model, view, w, h, frames, fps, mode, channels]`. The first
four values are a sheet row. A channel is `[target, one value per frame]`:

- a **number** target is `part * 13 + column` into the flat parts array;
- a **string** target is a view dial by name.

A spinning coin is one `yaw` channel, not six posed models.

`rig` is a **named** export. The game imports the default only, so rollup drops
`rig` and it costs the zip nothing.

---

## 3. Quick start — bake a sheet and draw it

The boot in `src/js/game.js` hands your game module a context, a size, a key
set and the generated palette. Bake in `init`, step the bake in `update`, draw
in `draw`.

```js
import { sheetBaker } from '../core/sdfsheet.js';
import { bakeFont } from '../core/font.js';
import SHEET from '../sheets/props.js';

const CRATE = 8, POTION = 9;          // ids into SHEET, named once

let ctx, W, H, keys, baker, rects, sheet, font, loading;

/** Draw sprite `id` with its top-left at (x, y). */
function sprite(id, x, y) {
  const t = rects, i = id * 4;
  ctx.drawImage(sheet, t[i], t[i + 1], t[i + 2], t[i + 3],
    x | 0, y | 0, t[i + 2], t[i + 3]);
}

export default {
  init(o) {
    ({ ctx, W, H, keys } = o);
    baker = sheetBaker(SHEET, o.pal);
    rects = baker.rects;              // ready immediately, before any pixels
    sheet = baker.canvas;
    font = bakeFont('#cfd3da');
    loading = true;
  },

  onClick() {},

  update(dt) {
    if (loading) {
      baker.step(8);                  // 8 ms of marching per frame
      loading = !baker.done();
      return;
    }
    // game logic
  },

  draw() {
    if (loading) {
      font.draw(ctx, 'baking sprites', 200, 126);
      ctx.fillStyle = '#fff';
      ctx.fillRect(180, 140, 120 * baker.progress(), 8);
      return;
    }
    sprite(CRATE, 90, 120);
    sprite(POTION, 300, 120);
  },
};
```

**The bake is the loading screen.** `step(ms)` marches for at most `ms`
milliseconds and returns. The render is identical however you split it, so a
frame budget changes nothing about the pixels.

`src/js/games/sdfcanvas.js` is this pattern in full, with sounds rendering in
the same loading screen.

---

## 4. Sheets in a game

### Read every size from the rect table

`baker.rects` is an `Int16Array`, stride 4: `[x, y, w, h]` per sprite id.

Take the width and height from the rect, never from a constant. The sdftool's
**fit** crops a sprite to its art and rewrites `w` and `h`. A game holding its
own copy of the size breaks the next time an asset is fitted. Sprites in a
fitted set are not all the same size.

A tombstone, or an id past the end, gives a rect of width 0. Test `t[i + 2]`
before you draw if the id can be either.

### Name the ids

Sprite ids are positional and permanent. Declare them as constants at the top
of the game module:

```js
const FACINGS = 8;
const CRATE = 8, POTION = 9, INGOT = 10;
```

Do not build the sheet list in the game. The sheet file is the list, and the
sdftool owns it.

### Facings from one model

Eight facings are ids 0..7 in yaw order, so a facing is an index:

```js
// The model faces +Z at yaw 0, which is INTO the screen. Something walking
// down-screen faces the player, hence the half-turn offset.
facing = Math.round((Math.atan2(mx, -my) / (Math.PI * 2) + 0.5) * FACINGS)
  & (FACINGS - 1);
sprite(facing, px, py);
```

### Mirroring instead of baking a second set

A horizontal flip is a transform, not a second bake. The sprites have hard
alpha, so nothing about the pixels changes:

```js
ctx.save();
ctx.translate((x | 0) + w, 0);
ctx.scale(-1, 1);
sprite(id, 0, y);
ctx.restore();
```

### Depth sorting

Sprites are drawn in call order. Sort by the feet to make a page of sprites
read as a scene:

```js
all.sort((a, b) => (a.y + a.h) - (b.y + b.h));
```

### One sheet or several

`sheetBaker(sheet, pal, sheetW = 512, opts = {})`. The sheet is shelf-packed at
boot from the sizes in the file. **The layout is not stored anywhere.** Nothing
outside the game needs to know where sprite 7 landed.

`sheetW` only changes the packing. It never changes an id.

---

## 5. Clips in a game

A clip becomes ordinary sheet rows. `clipSheet(clip)` expands the dense channel
table into one row per frame. Nothing downstream learns that animation exists:
a frame is a sprite id.

```js
import { sheetBaker } from '../core/sdfsheet.js';
import { clipSheet } from '../core/sdfanim.js';
import SHEET from '../sheets/props.js';
import HERO from '../clips/hero.js';

// The clip's ids start where the sheet file ends.
const HERO0 = SHEET.length;
const HW = HERO[2], HH = HERO[3], FRAMES = HERO[4], FPS = HERO[5];

baker = sheetBaker([...SHEET, ...clipSheet(HERO)], o.pal);
```

**The game owns the ids.** They are made at boot, after the sheet, so adding a
frame to a clip can never move a prop's id.

Read `w`, `h`, `frames` and `fps` off the clip array, as above. `fit clip`
changes the size whenever the poses change.

### Pick a frame

No player ships. The frame at time `t` milliseconds is arithmetic:

```js
// mode 0 — loop
const id = HERO0 + ((t * FPS / 1000) | 0) % FRAMES;

// mode 1 — pingpong
const k = ((t * FPS / 1000) | 0) % (FRAMES * 2 - 2);
const id = HERO0 + (k < FRAMES ? k : FRAMES * 2 - 2 - k);

// mode 2 — once
const id = HERO0 + Math.min((t * FPS / 1000) | 0, FRAMES - 1);
```

`mode` is `clip[6]`: `0` loop, `1` pingpong, `2` once. The runtime does not
read `fps` or `mode`. They are there so the game does not repeat the numbers.

Advance the clock only while the action runs. Then the clip stops on the frame
it reached:

```js
if (moving) walk += dt;               // do not reset to 0 on stop
```

### Several clips

Concatenate them all in one bake, and hold each start id:

```js
const WALK0 = SHEET.length;
const IDLE0 = WALK0 + WALK[4];
baker = sheetBaker([...SHEET, ...clipSheet(WALK), ...clipSheet(IDLE)], o.pal);
```

### What a clip cannot do

A stage cannot stamp a clip frame. Clip ids are made at boot by the game, and a
stage file is authored before boot. **Animated actors are drawn by the game**,
over the stage.

`src/js/games/cliptest.js` is the whole pattern in 100 lines.

---

## 6. Stages built on sheets

`core/stage.js` is the large-world runtime. A stage file carries no pixels. It
carries sheet data, sprite ids, positions, parallax rates and collision boxes.

```js
import { stageBaker, drawStage, hitStage, eachObject, kvOf } from '../core/stage.js';
import stage from '../stages/test.js';

art = stageBaker(stage, o.pal);       // bakes every sheet the stage uses
// ... art.step(8) from the loading screen, exactly as sheetBaker

drawStage(ctx, stage, art.srcs, camx, camy, W, H, 0, 128);   // behind
drawActors();
drawStage(ctx, stage, art.srcs, camx, camy, W, H, 128);      // in front
```

The depth window is how actors get occluded. Stamps are stored sorted by depth,
so `drawStage` is one linear pass.

Collision and objects are plain scans:

```js
if (hitStage(stage, x0, y0, x1, y1) >= 0) { /* solid */ }

eachObject(stage, (ix, x, y, k, id) => {
  if (kvOf(stage, ix, 'pickup')) { /* build a live list at load */ }
});
```

`art.srcs[k].rects` is the rect table of sheet `k`, so an object can be drawn
by the game with the same `drawImage` a stamp uses.

See `src/js/games/stagetest.js` and `tools/stagetool/README.md`.

---

## 7. The view — what a row may override

A view is a plain object of dials. The renderer merges three of them, in this
order: **the model's own view**, then the sheet row's or clip's view, then a
clip channel's per-frame value.

| dial | what it does | default |
|---|---|---|
| `yaw`, `pitch` | camera, in **turns** | 0 |
| `scale` | world units across the **short** axis | 3 |
| `vx`, `vy` | the world point the centre of the frame looks at | 0 |
| `lx`, `ly`, `lz` | key light **direction** | 0.6, 0.7, -0.4 |
| `lr`, `lg`, `lb`, `li` | key colour and strength | 1, 1, 1, 0.74 |
| `lw` | key wrap: 0 lambert, 1 half-lambert | 0 |
| `l2x`, `l2y`, `l2z` | fill direction. Unset means opposite the key | follows key |
| `l2r`, `l2g`, `l2b`, `l2i`, `l2w` | the same five for the fill | 1, 1, 1, 0.1, 1 |
| `amb` | ambient — the term neither light reaches | 0.16 |
| `fog` | depth haze, 0..1, applied **before** the dither | 0 |
| `fogr`, `fogg`, `fogb` | fog colour | 0 |
| `ao` | occlusion strength | 1 |
| `spec` | highlight strength, screened in | 0 |
| `exposure` | overall gain | 1 |
| `outline` | darken the silhouette by N ramp steps | 0 |
| `shadow` | cast a soft shadow ray. Costs 45% more time | 0 |
| `bg` | background palette index | 0 |

Notes that matter when you author:

- Both lights are **directions**. A directional light costs nothing per pixel.
- **Do not aim a light per sprite on a facing set.** The key then jumps as the
  character turns. Aim it on the model. Per-sprite light dials are for props:
  a lamp lit by its own flame, one model baked under two skies.
- `fog` and its colour are per-sprite dials on purpose. One model bakes clear
  for the foreground and hazy for the parallax layer behind it.
- **Do not override the renderer's dither settings from a game.** The defaults
  are what the sdftool previews with. A game that changes them ships art that
  does not match what you authored.

The sdftool's sheet panel offers `yaw`, `pitch`, `scale`, `vx`, `vy`, `spec`,
`ao`, the ten light dials, and `fog` with its three colours. A clip channel's
string target must be one of those names.

---

## 8. Cost — time, not bytes

Marching is the price of the format. Measure it before you fill a sheet.

- Cost is **linear in pixels** and **linear in part count**.
- About **1.6 ms per part** for a 96×96 sprite.
- A whole creature picture: **39.8 ms at 160×160**, **96.1 ms at 240×240**.
- A 40-instance scatter adds roughly 64 ms per sprite. An eight-facing set of
  it adds half a second to the boot bake.

Four ways to spend less:

1. **Fit your sprites.** `fit` crops a frame to its art. The eleven sprites in
   `props.js` go from 15,872 to 11,984 pixels — 24.5% less sheet and 24.5%
   less bake. Use **fit set** on a facing set and **fit clip** on a clip, never
   the per-sprite fit, or the origin moves between frames.
2. **Bake small.** Sprite size is a sheet number, independent of the preview
   size you author at.
3. **Keep `shadow` at 0.** Occlusion already implies contact at sprite sizes.
4. **Watch the part count.** The server refuses a model that expands past 256
   parts. A scatter is cheap in bytes and expensive in milliseconds.

`sheetBaker` is resumable **mid-sprite**, so a large sprite cannot stall a
frame. Rect tables exist before any pixel does, so you may measure, cull and
hit-test during the bake.

---

## 9. Gotchas

- **Index 0 is transparent.** `sheetBaker` passes `lo: 1` so dark pixels cannot
  dither into holes. Keep that if you pass your own `opts`.
- **Never hardcode a sprite size.** Read `rects`. See section 4.
- **Never mix runtime-string keys with static property access** on one object.
  The build's property mangler renames the static access and not the stored
  string. Use numeric indices:
  ```js
  const TADA = 0, SONG = 1;         // not bank.tada
  ```
- **Do not read `ctx.canvas`** in engine code. `canvas` is on the property
  crunch allowlist, so the access is renamed and comes back undefined in the
  built game while dev works. Pass the size in.
- **Do not declare implicit globals.** Sloppy-mode leaks cannot be mangled.
- **A clip and a static sheet row may share one model.** `clipSheet` copies the
  parts array per frame and never touches the model.
- **A hand-written stage must be sorted by depth**, or `drawStage` drops
  stamps.

---

## 10. Authoring workflow

```
npm run tools          # one server for every editor
                       #   sdftool:   http://localhost:8787/sdf
                       #   stagetool: http://localhost:8787/stage
npm start              # dev build + server at https://localhost:3000
npm run sdf-shots      # render every model in src/js/models/ to .artifacts/sdf/
npm test -- sdftool    # the sdftool and SDF runtime suites
npm run build          # the shipping build
npm run build:zipSize  # the zip size and what is left of 13,312 bytes
```

The loop:

1. Build the asset on the sdftool's **model** tab. Save it. The file it writes
   **is** the array the game imports.
2. Add it to a sheet on the **sheet** tab. Fit it. Save the sheet.
3. Pose it over time on the **anim** tab if it moves. Save the clip.
4. Import the sheet, and any clips, in your game module. Bake them in one
   `sheetBaker` call.
5. Place static art with the stagetool. Draw actors yourself.

The tool previews through the real runtime at the real palette. What you see is
what the game bakes.

To run a different game module, point `src/js/game.js`'s import at it, or:

```
ENTRY=./src/js/games/cliptest.js npm run build
```

---

## 11. API reference

### `core/sdfsheet.js`

```js
sheetBaker(sheet, pal, sheetW = 512, opts = {}) -> {
  step(ms = 8),        // march for at most ms; resumable mid-sprite
  done() -> boolean,
  progress() -> 0..1,
  rects,               // Int16Array, stride 4: x, y, w, h per sprite id
  canvas,              // the offscreen canvas every sprite baked into
}
```

### `core/sdfanim.js`

```js
clipSheet(clip) -> [[model, view, w, h], ...]   // one row per frame
```

Imports nothing, touches no DOM, runs in a Worker and in Node. About 80–120 B
in a game that uses it, 0 B in a game that does not.

### `core/stage.js`

```js
stageBaker(stage, pal, sheetW = 512, opts = {}) -> { step, done, progress, srcs }
drawStage(ctx, stage, srcs, cx, cy, sw, sh, d0 = 0, d1 = 256)
hitStage(stage, x0, y0, x1, y1, type = 0, from = 0) -> index | -1
eachObject(stage, (i, x, y, k, id, fx) => {})
kvOf(stage, i, key) -> number | undefined
```

### `core/sdf.js`

The game rarely calls this directly. `sheetBaker` drives it.

```js
new SDF(w, h, pal, opts)     // opts: lo, hi, ditherAmt, carry, rampSize
  .setSize(w, h)
  .begin(parts, mats, view)  // set up; draws nothing
  .step(ms = 8) -> rowsDone
  .done() -> boolean
  .render(parts, mats, view) -> Uint8Array   // indices, all at once
  .toRGBA(out)               // index 0 becomes transparent
```

Constants: `STRIDE = 13`, and the kind flags `SUBTRACT = 32`, `PAINT = 64`,
`MIRROR = 128`, `SCATTER = 256`.

### `core/palette.js`, `core/font.js`

```js
genPalette(hueShift = 0) -> Uint8Array   // 768 bytes: 32 ramps of 8, RGB each
bakeFont(css = '#fff', scale = 1) -> { canvas, w, h, draw(ctx, text, x, y) }
```

`hueShift` re-tints a whole game for nothing. `draw` is left-aligned and breaks
on `\n`. One colour per `bakeFont` call: a second colour is a second 95×9
canvas, which is cheaper than tinting at draw time.

The font is a 5×9 bitmap packed into source. `ctx.fillText` is not a
substitute: it picks whatever font the machine has and lands on different
pixels per machine.

---

## 12. Where to read next

| file | what it holds |
|---|---|
| `tools/sdftool/README.md` | the editor, every gesture, and the file formats |
| `tools/stagetool/README.md` | the stage editor and the stage format |
| `src/js/core/sdf.js` | the model format and the renderer, in comments |
| `src/js/games/sdfcanvas.js` | sheet, facings, font, audio, loading screen |
| `src/js/games/cliptest.js` | a clip, in its smallest complete form |
| `src/js/games/stagetest.js` | a stage with collision and objects |
| `src/js/games/template.js` | the blank starting point |
