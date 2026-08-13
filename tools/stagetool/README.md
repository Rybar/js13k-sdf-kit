# stagetool — large-world editor for the canvas stack

Interactive editor for one continuous, unbounded world: independently
parallaxed sprite stamps, box AABB collision, and KV-tagged objects — drawn
with `drawImage` from SDF sheets, with no indexed framebuffer anywhere.
Dev-only: nothing under `tools/` ships. The game imports
`src/js/core/stage.js` (`stageBaker` + `drawStage` + `hitStage` +
`eachObject`/`kvOf`, tree-shaken away entirely when unused) plus the stage
data files in `src/js/stages/`.

## Stage or world?

`tools/worldtool/` is the same document on the **RetroBuffer** stack: atlases
baked to RAM pages, blits through an indexed buffer. This is the same document
on the **canvas** stack, which is what `plans/sdf-assets.md` made the default.
Neither runtime imports the other, so a game pays only for the one it uses.

Two of the worldtool's source kinds do not survive the host change, and their
absence is the point:

- **Raw-drawing stamps are gone.** A drawing is a `drawShape` replay into an
  indexed buffer; a canvas has no equivalent. The reason they existed — a
  backdrop too big for a RAM page — went away with the pages, so a backdrop is
  now just a big sprite.
- **The source cap is gone.** 8 atlases was 10 RAM pages minus the palette
  page. A canvas has no page budget, so load as many sheets as you like.

Everything else carries over unchanged: stamps are stride 7 sorted by depth,
AABBs are stride 5 with exclusive maxima, objects are the same KV-tagged
points.

## Run

```
npm run tools          # one server for every editor; landing page at /
                       #   stagetool: http://localhost:8787/stage
npm test -- stagetool  # four suites (runtime, editor, canvas host, tiles)
```

## Concepts

- **Sources are SDF sheets** (`src/js/sheets/`, authored in
  `tools/sdftool/`'s sheet tab). Each bakes into its own offscreen canvas at
  load. Everything placed in the stage addresses one by `(k, i)`: `k` indexes
  the sheet list, `i` is a sprite id in that sheet. `k = -2` (objects only)
  means no visual at all.
- **A bake is raymarching, not a blit.** That shapes the editor more than
  anything else here. Two consequences:
  - **A sheet bakes once, cached by its name**, and the cache outlives the
    viewport, the camera and the document. The worldtool could rebake an atlas
    page on every zoom step; this one must not.
  - **The rect table exists before any pixel does.** `sheetBaker` shelf-packs
    in its constructor, so sizes, hit-testing, the sprite palette and the whole
    stamp list are correct on the first frame, with only the picture still
    arriving. Nothing in the editor ever waits on a bake — a thin blue bar
    along the bottom of the canvas is the only sign one is running.
- **Sprite ids are permanent**, the sdftool's contract: deleting a sprite
  leaves a tombstone, so a stage that references sprite 17 keeps meaning it.
  A tombstoned id draws nothing rather than drawing the wrong thing.
- **Stamps** are one placed sprite each: world position, a **parallax rate**
  (same on both axes — `screenPos = worldPos - camera * rate`; 1 = the
  gameplay plane, `<1` reads as far away, `>1` as close), a **depth** (0–255,
  draw order), and an optional horizontal flip. **Stamps are stored sorted by
  depth** — the runtime relies on this to do one linear pass with a `[d0, d1)`
  window instead of ever sorting; the tool sorts on save, and hand-edited
  files must preserve the order.
- **AABBs** are plain collision boxes: a type (game-defined, e.g. 0 = solid)
  and a rect. Every collision query in the game goes through the same
  box-overlap test.
- **Objects** are KV-tagged points: an optional sprite (same `(k, i, fx)`
  addressing as a stamp, or `k = -2` for a logic-only marker — a spawn point,
  a trigger), plus free `key: number` pairs the game defines the meaning of.
  The tool has zero opinion about what any key means.
- **Collision is a plain linear scan**, deliberately not view-culled: a few
  hundred boxes is a few thousand compares per query, and culling correctness
  would depend on camera state.

## Editor

- **Sheets panel**: "+ sheet…" opens a thumbnail picker (the thumbnails are
  real bakes, so they fill in rather than appear); ✕ removes a sheet —
  refused while any stamp or object still references it, since removing one
  would renumber every `k` above it and silently repoint the stage.
- **Sprite palette**: every live sprite of every loaded sheet, as thumbnails
  cut from the baked canvas. Clicking one arms the **stamp tool** with it (or,
  right after "sprite…" in the object panel, assigns it to the selected object
  instead).
- **Stamp tool**: click to place the armed sprite; stays armed for repeated
  placement. **Rate/depth/flip persist across placements** (so a run of
  far-background pieces keeps its parallax without re-entering it) — edit them
  in the left panel, or press `F` to flip. **Alt+click** an existing stamp to
  eyedrop its sprite AND its rate/depth/flip. **"sprite snap"** aligns a
  placement to the nearest edge/corner of a same-rate stamp within a few
  screen px, per axis independently, falling back to grid snap on whichever
  axis nothing was close enough to — which is what makes tile-map-like
  placement practical without a tilemap.
- **Select tool**: click selects (stamps by their rendered rect in VIEWPORT
  space — two stamps at the same world position but different rates are drawn
  in different places, so hit-testing has to use what is on screen); drag
  moves; arrows nudge (Shift ×8); Delete removes. **Multiple stamps**: a plain
  drag on empty space rubber-bands everything inside the box, **Shift-drag**
  extends the selection, and **Shift-click** toggles one in or out. A
  **multi-stamp drag honors each member's own parallax rate**: a
  gameplay-plane member tracks the cursor 1:1, but anything nearer or farther
  ends up offset from it, as if the drag were a camera pan rather than a flat
  shift. The inspector reads and edits the TOPMOST member — x/y bulk-shift the
  group, rate/depth/fx set every member. **Editing a rate** shifts x/y to
  compensate, keeping the stamp in the same place on screen at the current
  camera. **Ctrl/Cmd+C / Ctrl/Cmd+V** copy and paste (each repeated paste
  offsets a little further, so pastes cascade instead of stacking).
- **Stamp list** (right panel): every placed stamp, in placement order —
  click selects, **Shift** range-selects, **Ctrl/Cmd** toggles. Each row's
  🔓/🔒 **locks** the stamp: a locked stamp can't be picked up by a click or
  swept into a rubber band, on the canvas or in this list. Locking is
  editor-only and never saved.
- **AABB tool**: drag out a box (`type` field on the left). With the select
  tool, drag a corner handle to resize it.
- **Tile tool**: paint collision on a grid instead of hand-sizing boxes —
  `size`, `origin x`/`origin y` and `type`. Drag paints, **right-click or
  Ctrl** erases, **Shift-drag** fills a rectangle. The grid is EDITOR-ONLY —
  never saved — and bakes to ordinary stride-5 AABBs at the end of every
  stroke, one per maximal rectangle (greedy meshing, per type). **"absorb
  boxes"** rasterizes every AABB whose edges land exactly on the grid into
  cells and re-bakes, so a hand-tiled area can join the grid. Size/origin
  persist per stage in localStorage, and a stage that has used the layer
  before auto-absorbs on load. See `plans/worldtool-tilemap.md` for the
  AABBs-vs-tilemap byte measurement behind "bake to AABBs, not a runtime
  tilemap".
- **Object tool**: click to place a marker; the panel gives it a sprite
  ("sprite…" then a palette click; "clear" reverts to a marker) and a KV table.
- **View**: pan with space/middle-drag or arrow keys, wheel-zoom anchored on
  the cursor (0.5–4×), optional placement snap. The dotted **camera pane** (the
  480×270 rect the game actually shows) sits centered in the editing canvas
  rather than pinned to its corner, so there is margin to work in on every
  side — a pure viewport choice that never touches the real camera or distorts
  parallax. A **depth filter** (`d0`/`d1` + "dim out-of-range") and a
  **"gameplay plane only"** toggle exist because a parallaxed world is hard to
  look at all at once. **Tab** hides the panels and crops to exactly one screen
  at the camera with the real rates and no overlays.
- **The canvas renders through the real runtime**: `drawStage` does the culled,
  parallaxed `drawImage` calls into a viewport canvas at world resolution, the
  display scales that up with smoothing off, and the editor's overlays go on
  top — never instead of it, so what you see cannot drift from what the game
  draws.
- **Double-click** a stamp to open the sdftool, which owns every sprite here.

## File format (generated; don't hand-edit casually)

`src/js/stages/<name>.js`:

```js
import _0 from '../sheets/props.js';
const S=[_0];
export default [S,[0,8,0,200,1,100,0, 0,9,330,170,1,150,0],
  [0,0,200,320,232],
  [330,170,0,9,0,1,"pickup",1]];
```

- `S` — the sheets, in source order (a stamp's `k` indexes this).
- `[1]` — **stamps**, flat stride 7: `[k, i, x, y, rate, depth, fx]`,
  **sorted ascending by depth** (ties keep placement order).
- `[2]` — **AABBs**, flat stride 5: `[type, x0, y0, x1, y1]`, `x1`/`y1`
  exclusive. The tile tool is an authoring convenience only: nothing about the
  grid — cell size, origin, or the grid itself — is stored here, and a baked
  box is indistinguishable from a hand-drawn one once saved.
- `[3]` — **objects**, omitted when empty. Variable stride:
  `[x, y, k, i, fx, n, k0, v0, ...]` per object. Keys are emitted quoted and
  read with bracket access, per the CLAUDE.md rule about runtime-string keys
  vs. static property access surviving mangling differently.

**No rects, no layout, no palette.** A stage stores which sprite, not what it
looks like — the sheet owns the ids and the bakers pack from the sizes at
boot. That is why the same file is readable by any host that can bake the
sheet.

The codegen lives in `tools/drawtool/server.js` (`saveStage`) and is mirrored
byte-for-byte by `fileText()` in `tools/stagetool/state.js` — keep both in
sync (pinned by byte-equality checks in `tests/stagetool/test-stage-basics.mjs`
and `test-stage-tiles.mjs`).

## Runtime usage (`src/js/core/stage.js`)

```js
import { stageBaker, drawStage, hitStage } from '../core/stage.js';
import stage from '../stages/test.js';

const art = stageBaker(stage, pal);           // rect tables ready immediately

// while loading — the bake IS the loading screen:
art.step(8);                                   // 8 ms a frame; art.progress()

// per frame:
drawStage(ctx, stage, art.srcs, cam.x, cam.y, W, H, 0, 128);  // below the player
drawPlayer();
drawStage(ctx, stage, art.srcs, cam.x, cam.y, W, H, 128, 256); // above

const hit = hitStage(stage, x0, y1, x1, y1 + 2, 0); // ground probe
if (hit >= 0) py = stage[2][hit + 2] - ph;          // stand on the box's y0
```

**The screen size is a parameter, not `ctx.canvas`.** `canvas` is on the
property-crunch allowlist (`scripts/crunch-props.js`, RetroBuffer owns a field
by that name), so reading it off a DOM object inside `drawStage` is renamed
along with it and comes back `undefined` in the BUILT game while dev works
fine. Quoting does not save it either — terser's `compress.properties` turns
`ctx['canvas']` back into `ctx.canvas` before the mangler sees it. This cost a
build to find; do not put it back.

`src/js/games/stagetest.js` is a minimal proof game (a moving rect with
gravity, box ground collision, a parallaxed background, and an object pickup)
— the role `worldtest.js` plays for the world system. To run it, point the
import in `src/js/game.js` at `'./games/stagetest.js'`.
