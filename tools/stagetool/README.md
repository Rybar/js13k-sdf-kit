# stagetool — large-world editor

Editor for one continuous, unbounded world: parallaxed sprite stamps, box
collision, and KV-tagged objects, drawn with `drawImage` from SDF sheets.
Dev-only: nothing under `tools/` ships. The game imports `src/js/core/stage.js`
and the files in `src/js/stages/`.

![The stagetool: tools and view filters on the left, the parallaxed world in the middle, sheets, sprites and stamps on the right](shots/overview.png)

*The editor on `src/js/stages/test.js`. The dashed rectangle is the camera pane
— the 480×270 the game shows.*

## Run

```
npm run tools             # http://localhost:8787/stage
npm test -- stagetool     # the suites
npm run tool-shots stage  # regenerate this file's figures
```

## Concepts

- **Sources are SDF sheets** (`src/js/sheets/`, from the sdftool). Each bakes
  into its own offscreen canvas at load. Everything in the stage addresses one
  by `(k, i)`: `k` indexes the sheet list, `i` is a sprite id. `k = -2` (objects
  only) means no visual.
- **Sprite ids are permanent.** Deleting a sprite leaves a tombstone, so a stage
  that references sprite 17 keeps meaning it, and draws nothing rather than the
  wrong thing.
- **Stamps** are one placed sprite each: world position, a **parallax rate**
  (`screenPos = worldPos - camera * rate`; 1 is the gameplay plane, `<1` is far,
  `>1` is near), a **depth** (0–255, draw order), and an optional flip.
  **Stamps are stored sorted by depth** — the runtime does one linear pass over
  a `[d0, d1)` window and never sorts, so a hand-edited file must keep the
  order.
- **AABBs** are collision boxes: a type (game-defined, 0 = solid) and a rect.
- **Objects** are KV-tagged points: an optional sprite, plus free `key: number`
  pairs. The tool has no opinion about what a key means.
- **A sheet bakes once, cached by name.** The cache outlives the viewport, the
  camera and the document. The rect table exists before any pixel does, so
  sizes, hit-testing, the palette and the stamp list are right on the first
  frame — nothing waits on a bake, and a thin blue bar along the bottom of the
  canvas is the only sign one is running.

## Tools

- **Sheets panel** — "+ sheet…" opens a thumbnail picker; ✕ removes a sheet,
  and is refused while a stamp or object still references it.
- **Sprite palette** — every live sprite of every loaded sheet, cut from the
  baked canvas. Click one to arm the **stamp tool** (or, right after "sprite…"
  in the object panel, to assign it to the selected object).

  ![The right column: the sheet list, the sprite palette of eleven thumbnails, and the stamp list](shots/panels.png)

- **Stamp tool** (`2`) — click to place the armed sprite; it stays armed.
  Rate, depth and flip persist across placements — edit them on the left, or
  press `F` to flip. **Alt+click** an existing stamp to eyedrop its sprite and
  its rate/depth/flip. **"sprite snap"** aligns a placement to the nearest
  edge or corner of a same-rate stamp, per axis, falling back to grid snap.
- **Select tool** (`1`) — click selects, drag moves, arrows nudge (Shift ×8),
  Delete removes. A plain drag on empty space rubber-bands; **Shift-drag**
  extends; **Shift-click** toggles one in or out. **Ctrl/Cmd+C / +V** copy and
  paste, each paste offset a little further.
  - Stamps are hit-tested by their rect **on screen**, because two stamps at one
    world position but different rates are drawn in two places.
  - A multi-stamp drag honours each member's own rate, as if the drag were a
    camera pan. The inspector reads the topmost member: x/y shift the group,
    rate/depth/fx set every member.
  - **Editing a rate** shifts x/y to keep the stamp in the same place on screen.

  ![A selected stamp outlined on the canvas, its row highlighted in the stamp list, and its x, y, rate, depth and fx in the inspector](shots/select.png)

- **Stamp list** (right) — every placed stamp, in placement order. Click
  selects, **Shift** range-selects, **Ctrl/Cmd** toggles. 🔓/🔒 locks a stamp
  against click and rubber-band selection. Locking is editor-only.
- **AABB tool** (`3`) — drag out a box, with `type` on the left. With the select
  tool, drag a corner handle to resize one.
- **Tile tool** (`5`) — paint collision on a grid: `size`, `origin x`/`origin y`
  and `type`. Drag paints, **right-click or Ctrl** erases, **Shift-drag** fills
  a rectangle. The grid is editor-only and bakes to ordinary stride-5 AABBs at
  the end of every stroke, one per maximal rectangle. **"absorb boxes"** turns
  grid-aligned AABBs back into cells. Size and origin persist per stage in
  localStorage.

  ![The tile grid over the world, a painted green run along the ground, and the panel reading 400 cells to 1 box](shots/tiles.png)

  *400 painted cells, one baked AABB.*

- **Object tool** (`4`) — click to place a marker; the panel gives it a sprite
  ("sprite…" then a palette click, "clear" to revert) and a KV table.

  ![The selection panel for an object: position, its sprite, and a key/value row reading pickup 1](shots/object.png)

- **Double-click** a stamp to open the sdftool, which owns every sprite here.

## View

Pan with space or middle-drag or the arrow keys. The wheel zooms on the cursor
(0.5–4×). `snap` sets a placement grid.

The dotted **camera pane** is the 480×270 the game shows, centred in the canvas
so there is margin to work in on every side. **Tab** hides the panels and crops
to exactly one screen, with the real rates and no overlays.

A parallaxed world is hard to look at all at once, so there is a **depth
filter** (`d0`/`d1`, with "dim out-of-range") and a **"gameplay plane only"**
toggle.

![The same world with d1 set to 50: the far pieces stay lit and the gameplay-plane crates go dark](shots/depth.png)

*The depth window at `[0, 50)`: the depth-100 stamps dim, the depth-10 parallax
pieces stay lit.*

The canvas renders through `drawStage` itself, with the editor's overlays on
top, so what you see cannot drift from what the game draws.

## File format

`src/js/stages/<name>.js`, generated:

```js
import _0 from '../sheets/props.js';
const S=[_0];
export default [S,[0,8,0,200,1,100,0, 0,9,330,170,1,150,0],
  [0,0,200,320,232],
  [330,170,0,9,0,1,"pickup",1]];
```

- `S` — the sheets, in source order (a stamp's `k` indexes this).
- `[1]` — **stamps**, stride 7: `[k, i, x, y, rate, depth, fx]`, sorted
  ascending by depth (ties keep placement order).
- `[2]` — **AABBs**, stride 5: `[type, x0, y0, x1, y1]`, `x1`/`y1` exclusive.
  Nothing about the tile grid is stored: a baked box is indistinguishable from a
  hand-drawn one.
- `[3]` — **objects**, omitted when empty. Variable stride:
  `[x, y, k, i, fx, n, k0, v0, ...]`. Keys are quoted and read with bracket
  access, because a runtime-string key and a static property access survive
  mangling differently.

**No rects, no layout, no palette.** A stage stores which sprite, not what it
looks like, so any host that can bake the sheet can read the file.

The codegen lives in `tools/server.js` (`saveStage`) and is mirrored by
`fileText()` in `tools/stagetool/state.js`. Keep the two in sync.

## Runtime usage (`src/js/core/stage.js`)

```js
import { stageBaker, drawStage, hitStage } from '../core/stage.js';
import stage from '../stages/test.js';

const art = stageBaker(stage, pal);            // rect tables ready immediately

// while loading — the bake IS the loading screen:
art.step(8);                                   // 8 ms a frame; art.progress()

// per frame:
drawStage(ctx, stage, art.srcs, cam.x, cam.y, W, H, 0, 128);   // below the player
drawPlayer();
drawStage(ctx, stage, art.srcs, cam.x, cam.y, W, H, 128, 256); // above

const hit = hitStage(stage, x0, y1, x1, y1 + 2, 0); // ground probe
if (hit >= 0) py = stage[2][hit + 2] - ph;          // stand on the box's y0
```

Collision is a plain linear scan, not view-culled.

**Pass the screen size to `drawStage`; never read `ctx.canvas` inside it.**
`canvas` is on the property-crunch allowlist (`scripts/crunch-props.js`), so
that access is renamed and comes back `undefined` in the built game while dev
works. Quoting does not save it.

`src/js/games/stagetest.js` is a minimal proof game: a moving rect with gravity,
box ground collision, a parallaxed background and an object pickup. To run it,
point the import in `src/js/game.js` at `'./games/stagetest.js'`.
