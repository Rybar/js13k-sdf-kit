# sdftool — 3D asset editor

Melt primitives together, cut holes in them, bake the result to sprites.
Dev-only: nothing under `tools/` ships. The game imports `src/js/core/sdf.js`
and the files this tool writes.

Three tabs, three file kinds:

| tab | writes | what it is |
|---|---|---|
| model | `src/js/models/<name>.js` | one asset: `[parts, materials, view]` |
| sheet | `src/js/sheets/<name>.js` | the sprites a game bakes: `[model, view, w, h]` per id |
| anim | `src/js/clips/<name>.js` | one model posed over time |

A model is view-independent, so eight facings are one model rendered at eight
angles.

![The sdftool's model tab: the file list and view dials on the left, the raymarched preview in the middle, the part list and inspector on the right](shots/overview.png)

*Left: the model, its view dials, its materials. Middle: the preview, at the
real palette. Right: the part list and the selected part.*

## Run

```
npm run tools           # http://localhost:8787/sdf
npm test -- sdftool     # the suites
npm run sdf-shots       # render every model to .artifacts/sdf/
npm run tool-shots sdf  # regenerate this file's figures
```

`docs/sdf.md` covers the other half: how a game bakes and draws what you author
here.

Each panel section has its own folded **? what does this do**.

---

# The model tab

## Parts

A **part** is one primitive at a position, with dimensions, a **blend** and a
material.

- **blend** — how softly the part melts into everything before it. `0` is a hard
  join; `0.1`–`0.2` turns two spheres into one creature.
- **subtract** — remove the part from what is already there: grooves, hollows,
  bevels.
- **paint only** — colour with no shape. It tints without denting the
  silhouette. Its `blend` becomes `reach`: how far the colour carries past where
  its shape would be.
- **mirror x** — fold the sample across `x = 0`. One row, two shapes.
- **scatter** — a header row that copies the row under it N times with jittered
  numbers, at render time.

**Order is the shape.** Parts blend against the accumulated field, not pairwise,
and a subtraction only removes what precedes it. Reorder with ▲▼.

**Materials blend the way shapes do**, so two colours melt across a soft join.

| kind | `a b c` | `round` |
|---|---|---|
| sphere | — | radius |
| box | half width, height, depth | corner |
| capsule | half axis from the centre | radius |
| torus | major radius (XZ plane) | minor |
| cylinder | radius, half height | corner |
| cone | base radius, half height, top radius | corner |
| octahedron | size | corner |
| hex prism | radius, half depth | corner |
| ellipsoid | three radii | — |
| link | half length, ring radius | tube radius |
| pyramid | half base, height | corner |
| capped torus | major, cap sin/cos | minor |
| tri prism | size, half depth | corner |
| plane | normal | distance from centre |

A cone with top radius 0 is a point; with the top radius equal to the base it is
a cylinder. The plane is infinite, for slicing a flat face, and never grows the
model's bounds.

Every part rotates on all three axes, in **turns**, about its own centre.

The inspector shows only the fields the primitive reads.

## Controls

| gesture | what it does |
|---|---|
| drag the model | move the selected part, in the plane facing you |
| drag the background, or shift-drag | orbit — both axes push the near face |
| click a part | select it (clicking a hole selects what it was cut from) |
| ctrl-click a part, shift-click a row | add to the selection |
| Escape | back to one part |
| Delete / Backspace | delete the selection (a scatter goes as a pair) |
| Ctrl+Z | undo — parts, materials and the view |
| drag a number | scrub it: Shift ×10, Alt ÷10 |
| click a number | type in it: Enter commits, Escape reverts |
| wheel, middle-drag or space-drag, `f` | zoom, pan, fit the picture |

The cross at the bottom left is the camera: drag it to orbit, drag its middle to
pan. Panning writes `vx`/`vy`, which are render parameters saved with the model.
The viewport is not the camera: it only changes how large you see the picture,
and it scales by whole numbers so the dither stays readable.

The last part in a model cannot be deleted.

### The widget

`w` move, `e` rotate, `r` shape, `l` lights. Arms are in the **part's own
frame**. Shift-drag any handle for a tenth of the speed. An arm pointing at the
camera is hidden.

- **Arm** — act on one axis. **White dot** — move in the plane facing you, which
  is the only way to move a paint-only part.
- **Shape is not a scale transform.** An arm edits the dimension the primitive
  reads: a cylinder's radius, a box's half-width. A dimension stops at zero.

![The move gizmo on a capsule: three coloured arms and a white centre dot](shots/widget-move.png)
![The same capsule in shape mode: a dashed cage, a blue round handle, and the two end rings](shots/widget-shape.png)

Shape mode draws the part's **cage** — the box its shape actually fills, in its
own frame. It is the only picture of a paint-only part (its cage includes the
reach) and of a subtract part (drawn warm). A plane has no cage, and a multiple
selection has none.

- **Blue diamond** — `round`, the dilation on every primitive that has one.
- **Blue squares** — move one **face**; the opposite face stays put. **Alt**
  resizes about the centre instead.

  | kind | faces |
  |---|---|
  | box, ellipsoid | all six |
  | cylinder, cone, hex prism | the two end caps |
  | tri prism | the two end caps |
  | pyramid | its base |
  | everything else | none |

- **Blue rings** — a **capsule** gets one on each joint instead of faces. Drag
  one to aim the limb: the other joint stays put, and no rotation is written.

A multiple selection moves, turns and scales about its own centroid, in
**world** axes. Group scale is uniform and scales `blend` with it. The inspector
still edits one row, the anchor. A scatter header cannot join a selection.
Anything that renumbers rows drops the selection.

### Symmetry

**mirror x** folds the sample across `x = 0` before the part is evaluated.

- It makes the `x >= 0` half, mirrored — not a union with a copy. A part that
  crosses the plane folds into a chevron, so a pair of horns is one row.
- `x` is held at 0 or above. Ticking the box pulls a far-side part back.
- The dashed square is the mirror plane, drawn where it cuts the model's bounds.
- It composes: a mirrored cut bites both sides, a mirrored paint tints both, a
  mirrored scatter template is a symmetric mass.

![A mirrored capsule with the dashed mirror plane through the model, and `mirror x` ticked in the inspector](shots/mirror.png)

**bake mirror** spends a row to make the fold a real second part. Do it when the
two sides must move apart: a clip channel writes one row, so a mirrored pair can
only animate in step. It is exact for a part clear of the plane, warns when the
part straddles it, and is refused on a plane or a scatter.

### Scatter

**+ scatter** adds a **header** and the **template** it copies. Two rows in the
file become forty parts in the render.

| dial | what it does |
|---|---|
| shape | the primitive every instance copies |
| seed | the arrangement — **🎲** rerolls it and changes nothing else |
| count | how many |
| scatter in | the volume they land in: a box or an ellipsoid |
| spread x/y/z | how far from the template's own centre |
| spin ± | rotation spread, in turns, on all three axes |
| *dimension* ± | one per field the template's primitive reads |
| blend ± | |
| material + | choose from this many materials past the template's own |

- The template's own flags reach every instance: subtract for a field of pits,
  paint for stains, mirror for a symmetric mass.
- The template is not drawn by itself. Clicking an instance selects the
  template, and the template's gizmo moves the whole cluster.
- The header has no gizmo, only its spread box.
- ▲▼, ⧉ and ✕ act on the pair. A duplicate gets a fresh seed.
- The seed keeps the mass stable across a facing set.

![A rock model whose scatter header expands to 42 boxes, with the spread box drawn as a wireframe](shots/scatter.png)

*Three authored rows, 43 marched parts. The status line reads `3 → 43 parts`.*

**The cost is time, not bytes.** March cost is linear in part count — about
1.6 ms per part per 96×96 sprite — so watch the second number in the status
line. The server refuses a model that expands past 256 parts.

### Materials

Click a swatch to paint the selected part; the one in use is outlined.
Double-click to change the colour, picked against the real palette. Shift-click
deletes it: parts using it fall back to material 0, and higher indices are
re-pointed.

### Lights

Two lights, both directions.

![The preview with both light suns shown, joined by a line through the model](shots/lights.png)

- **lights** (`l`) puts a **sun** on each, hidden until then. Drag one and it
  stays under the pointer; past the silhouette it rides the rim. A sun goes dim
  when its light is behind the model.
- A drag keeps the side the light is on. **flip key / flip fill** mirrors a
  light through the camera plane: same place on screen, other side. Aim it, then
  flip it — that is a rim light.
- The second light **follows the key** until you drag it. **relink** puts it
  back to following.
- **wrap** — `0` is lambert, `1` is `0.5 + 0.5 n·l`. One dial covers key, fill
  and rim, so there is no light type.
- The key carries the specular and is not occluded. The fill and the ambient are
  occluded.
- **Σ** beside `ambient` is `ambient + key + fill`. Over 1 is legal and clips
  pale materials to white.

### Fog

`fog` mixes the surface toward the fog colour with depth, before the dither, so
the haze lands in the palette. The ambient leans toward the fog colour as the
fog rises.

Depth is normalised by the model's bounding radius, so `fog` means the same on a
crate and on a tree.

`fog` and its colour are per-sprite dials in the sheet: one model bakes clear
for the foreground and hazy for the layer behind it.

### Preview

The preview renders through the real runtime, at the real palette. What you see
is what the game bakes.

- `preview` sets the render size. 160 is a good working size; cost is linear in
  pixels. The size a game bakes at is a separate number.
- While changes arrive the tool renders a 48×48 draft and says so in the status
  line. The full picture comes back on release.
- `gpu` switches back ends. The CPU renderer is the authority — it is what the
  game bakes with — and the two agree to within a dither step.

`node tools/sdftool/look.mjs <set>` renders a dial's range side by side into
`.artifacts/sdf/look-<set>.png`. Sets: `exposure`, `spec`, `ao`, `outline`,
`shadow`, `light`, `fog`, `all`.

Two defaults worth knowing: **outline** fringes on the dither past 1 step, and
**shadow** costs 45% more time for what occlusion already draws at sprite sizes.

### Model file

```js
// generated by tools/sdftool — [parts, mats, view]; stride 13
export default [[
  0, 0, -0.1, 0, 0, 0, 0, 0, 0, 0, 0.42, 0, 1,
  2, 0.38, 0.02, 0, 0, 0, 0, 0.14, -0.22, 0, 0.11, 0.12, 1,
], [
  [0.3, 0.55, 0.35],
], {yaw: 0.06, pitch: 0.09, scale: 1.7, spec: 0.35}];
```

`[kind, x, y, z, rx, ry, rz, a, b, c, round, blend, mat]` per row. The primitive
is the low 5 bits of `kind`; **+32** subtracts, **+64** paints, **+128**
mirrors, **+256** marks a scatter header. Rotations are in turns.

A scatter header is
`[256, seed, count, sx, sy, sz, srot, sa, sb, sc, sround, sblend, smat]`, and the
row under it is the template. A negative `count` is the ellipsoid distribution.

A dial sitting on its default is not written.

Refused on save: a stride that is not 13, an unknown kind, a material index with
no material. Of a scatter: a header with no template, a header carrying another
flag, a seed of 0, a count outside 1..64, a material spread past the table, and
an expansion past 256 parts. Bounds are otherwise loose — a part outside the
view is legal.

---

# The sheet tab

A sheet is the sprite list a game bakes, one row per id.

```js
// generated by tools/sdftool — [model, view, w, h] per sprite id; a 0 is a tombstone
import creature from '../models/creature.js';

export default [
  [creature, {yaw: 0}, 40, 40],
  [creature, {yaw: 0.125}, 40, 40],
  0,
];
```

![The sheet tab: eleven packed sprites in the middle, the sprite list and per-sprite dials on the right](shots/sheet.png)

*The right panel edits one slot's overrides; a dim number is inherited from the
model's own view.*

- The view holds only the dials this sprite **overrides**; the rest come from
  the model's own view. Eight facings are eight rows of one number.
- A row references the model, so editing the model updates every sprite that
  uses it. A sheet never copies geometry.
- **A `0` is a tombstone.** The index is the sprite id and ids are permanent:
  deleting empties the slot instead of shifting the ids after it.
- **The layout is not in the file.** The baker shelf-packs from the sizes at
  boot. `width` is only what the game passes to `sheetBaker`; changing it
  repacks and changes no ids.

Overridable dials: `yaw`, `pitch`, `scale`, `vx`, `vy`, `spec`, `ao`, the ten
light dials, `fog`, `fogr`, `fogg`, `fogb`.

**A light aimed on one sprite lights one sprite.** Right for a prop, wrong for a
facing set, where the key would jump as the character turns — aim it, then
**apply to set**.

Add sprites with **add sprite…**, or a whole facing set with **add 8 facings…**.
Click a sprite in the picture to select it. Loading a sheet, and switching back
from the model tab, re-imports the models.

## Fit

A sprite is square because the frame is, not because the art is. An empty pixel
costs sheet space and bake time.

- **fit** crops the selected sprite to its art. It writes `w`, `h`, `scale`,
  `vx` and `vy` together.
- **fit set** gives every sprite of one model a single shared frame. **Use this
  on a facing set** — separately fitted facings put the origin somewhere
  different in each rect, and the character shifts under itself as it turns.
- **fit all** crops every sprite independently. Right for a page of props.

![The same sheet packed from square frames, with visible empty margins](shots/sheet-square.png)
![The sheet after `fit all`, each sprite cropped to its art and the packing smaller](shots/sheet-fit.png)

*Before and after `fit all`, at the same zoom: 15,872 pixels down to 11,984.*

In the game:

```js
import { sheetBaker } from '../core/sdfsheet.js';
import SHEET from '../sheets/props.js';
const baker = sheetBaker(SHEET, pal);   // step it from the loading screen
```

Draw from `baker.rects`, never from a constant size — a fitted set is not all
one size.

Refused on save: a model that does not exist, a size that is not a whole number
in 1..512, a view value that is not a number.

---

# The anim tab

A clip poses one model over time: a sheet row, a frame count, and a dense table
of numbers.

```js
// generated by tools/sdftool — [model, view, w, h, frames, fps, mode, channels]
import creature from '../models/creature.js';

export default [creature, {yaw: 0.25}, 40, 40, 6, 10, 0, [
  [56, 0.02, 0.06, 0.04, -0.02, -0.06, -0.04],   // part 4, col 4 (rx)
  ['vy', 0, -0.04, 0, 0, -0.04, 0],
]];

export const rig = {groups: [
  {name: 'left arm', pivot: [-0.38, 0.02, 0], parts: [2]},
]};
```

- `[model, view, w, h]` means what it means in a sheet.
- `frames` is the sprite count. `fps` and `mode` are for the game (`0` loop,
  `1` pingpong, `2` once); `docs/sdf.md` has the one line each mode costs.
- A channel is `[target, one value per frame]`. A **number** target is
  `part * 13 + column`; a **string** target is a view dial. **A spinning coin is
  a `yaw` channel**, not six posed models.
- Nothing interpolates at run time, so easing and holds cost zero bytes.
- `rig` is a named export the game never imports. A clip with no rig still
  loads.

![The anim tab: the posed frame in the preview, the transport and filmstrip below it, the channel list on the right](shots/anim.png)

## Editing

The tab borrows the model tab's preview, gizmo, camera and lights. **Any edit is
a key at the playhead** — move a part and every number that moved becomes a
channel. There is no record button.

| control | what it does |
|---|---|
| the filmstrip | click or drag to scrub |
| Space | play / pause |
| `,` `.` | step a frame |
| onion | `off / prev / prev+next`, drawn under the pose |
| **×** in the channel list | stop animating that field |
| **fit clip** | one frame that holds every pose |

![A six-frame filmstrip of a walk, the third cell selected, a blue dot under each frame](shots/filmstrip.png)

*The strip is the shipped bake. A dot marks a frame a channel moves at.*

Scrubbing a channel's number rebakes only that frame. Playback shows the baked
frames. There is no per-frame fit: it would centre each pose on its own art.

## Groups

A part rotates about its own centre, so an arm of three parts cannot swing from
a shoulder. A **group** is a name, a pivot and a list of parts. Turning it
writes each member's new centre and rotation:

    c' = pivot + G·(c − pivot)        R' = G · R

![The Frame and Rig panels: five animated channels, four named groups, and the selected group's pivot and membership](shots/rig.png)

*Five channels carry the whole walk. A group is a name, a pivot and its parts.*

The group is the editor's: it resolves into ordinary part numbers, so the format
gains no hierarchy and the game pays nothing. A group cannot bend or squash a
part.

The orange square is the pivot. **turn** gives it rings in world axes, **place**
gives it arms. Moving a pivot moves no part.

Near ±0.25 turns of pitch the decomposition hits gimbal lock. The tool folds the
roll into the yaw, keeps the pose right, and says so in the status line.

In the game:

```js
const HERO0 = SHEET.length;                       // this clip's first sprite id
const baker = sheetBaker([...SHEET, ...clipSheet(HERO)], pal);
// the frame at time t: HERO0 + ((t * HERO[5] / 1000) | 0) % HERO[4]
```

Clip ids are made at boot, after the sheet, so adding a frame cannot move a
prop's id. A stage cannot stamp a clip frame; the game draws animated actors.

Refused on save: a model that does not exist; `frames` outside 2..64; `fps`
outside 1..60; a `mode` that is not 0..2; a size outside 1..512; `frames × w × h`
past 300,000 pixels; a channel whose length is not `frames + 1` or whose values
are not finite; two channels on one target; a numeric target outside the model,
on column 0, or on a scatter header; a `mat` channel that is not a whole index;
an `x` channel that takes a mirrored part negative; a string target that is not a
view dial; and a group with a bad name, pivot or membership.

Column 0 is frozen because a part may not change primitive or flags part-way
through a clip. A scatter header is frozen because its seed decides the
arrangement — animate the template under it.
