// Stage editor state. One continuous, unbounded world of parallaxed sprite
// stamps, collision AABBs and KV-tagged objects, drawn on a plain canvas from
// SDF sheets. encode() flattens to the shipped format — see
// src/js/core/stage.js:
//   [sheets, stamps, aabbs, objects?]
//   stamps  — flat stride 7 [k, i, x, y, rate, depth, fx], SORTED BY DEPTH
//   aabbs   — flat stride 5 [type, x0, y0, x1, y1], x1/y1 exclusive
//   objects — variable [x, y, k, i, fx, n, k0, v0, ...]
//
// Adapted from tools/worldtool/state.js, which is the same document over the
// RetroBuffer stack. Two differences come straight from the host:
//
//   - EVERY SOURCE IS AN SDF SHEET. The worldtool's raw-drawing source (k =
//     -1) was a drawShape replay into an indexed buffer, which a canvas has
//     no equivalent for; the reason it existed — a backdrop too big for a RAM
//     page — went away with the pages.
//   - THERE IS NO SOURCE CAP. 8 atlases was 10 RAM pages minus the palette
//     page. A canvas has no page budget.
//
// Structured here, flat there: the editor keeps objects with named fields and
// flattens on encode, the same split tools/worldtool/state.js and
// tools/scenetool/state.js use (onChange/emit pub-sub, JSON undo stack,
// fileText() mirroring the server's codegen byte for byte).
//
// The tile layer (state.tiles) is a fourth, EDITOR-ONLY structure: an
// authoring grid that bakes down into ordinary AABBs (see bakeTiles below,
// tiles.js's meshCells). It never reaches encode()/fileText(), so an unused
// tile layer costs zero shipped bytes.
import { meshCells } from './tiles.js';
import { rectsOf } from './bake.js';

export const SCREEN_W = 480, SCREEN_H = 270; // one game screen (camera preview)

export const state = {
  name: 'untitled',
  sheets: [],        // SDF sheet names, in source order (a stamp's k indexes this)
  stamps: [],        // [{ k, i, x, y, rate, depth, fx }, ...] in placement order
  aabbs: [],         // [{ type, x0, y0, x1, y1 }, ...]
  objects: [],       // [{ x, y, k, i, fx, kvs: [[key, value], ...] }, ...]

  tool: 'select',    // 'select' | 'stamp' | 'aabb' | 'object' | 'tile'
  sel: null,         // { kind: 'stamp'|'aabb'|'object', ix } or null
  multi: [],         // stamp indices in the multi-selection (rubber band,
                      // shift-click/shift-range, or a single click); bulk
                      // edits and group moves/deletes apply to all of them
  // Indices of stamps that can't be clicked/drag-selected on the canvas or
  // the stamp list (a run of background tiles you keep bumping into while
  // placing everything around it, say) — pure editor bookkeeping, never
  // encoded into the shipped format and never saved, so a reload starts
  // every stamp unlocked again.
  locked: new Set(),
  spriteSnap: false, // stamp tool: snap placement to nearby stamps' edges/corners
  // armed stamp parameters — deliberately sticky across placements so a run
  // of far-background pieces keeps its parallax without re-entering it
  arm: { k: -2, i: 0, rate: 1, depth: 100, fx: 0 },
  aabbType: 0,
  cam: [0, 0],       // world position of the SCREEN's top-left at rate 1 —
                      // this is the real game camera, same value the runtime
                      // and the Tab preview use
  origin: [0, 0],    // pixel offset of the screen box within the (bigger)
                      // editor viewport, so the dotted camera preview sits
                      // centered instead of pinned to the viewport's corner —
                      // purely an editor rendering convenience, recomputed by
                      // canvas.js's rebuildView(); never touches state.cam
  zoom: 1,
  snap: 1,           // placement grid (1 = off)
  d0: 0, d1: 256,    // depth filter window
  dimOthers: true,   // draw out-of-window stamps faintly instead of hiding
  planeOnly: false,  // show only rate == 1 (the gameplay plane)
  runtimeView: false,
  dragBox: null,     // [x0, y0, x1, y1] rubber band (aabb tool / marquee)
  dirty: false,

  sheetData: new Map(), // sheet name -> [model, view, w, h] rows, as imported

  // --- collision tile layer (editor-only, never encoded — see bakeTiles) ---
  tiles: new Map(),    // 'cx,cy' -> type
  tile: 8,             // cell size in world px
  tileOrigin: [0, 0],  // world px of cell (0,0); each axis 0 <= v < tile
  tileType: 0,          // the type painted next (separate from aabbType)
};

// --- geometry ---

/** Natural [w, h] of a stamp/object source (0x0 for an unknown source, a
 * tombstoned id or a marker, which makes it cull away rather than throw).
 * Sizes come from the BAKE's rect table, which exists from the moment a sheet
 * is added — sheetBaker packs before it marches. */
export function srcDims(k, i) {
  if (k < 0) return [0, 0];
  const t = rectsOf(state.sheets[k]);
  return t && t[i * 4 + 2] ? [t[i * 4 + 2], t[i * 4 + 3]] : [0, 0];
}

/** Human label for a source, for lists and the armed-stamp readout. */
export function srcName(k, i) {
  if (k < 0) return 'marker';
  return `${state.sheets[k] || '?'}#${i}`;
}

/** Exclusive world bounds [x0, y0, x1, y1] of stamp `s`. */
export const stampBounds = s => {
  const [w, h] = srcDims(s.k, s.i);
  return [s.x, s.y, s.x + w, s.y + h];
};

/**
 * Stamp indices in DRAW order: ascending depth, placement order within a
 * depth (Array#sort is stable, which is exactly the tie-break the runtime
 * sees since encode() sorts the same way).
 */
export const drawOrder = () => state.stamps.map((_, i) => i).sort(
  (a, b) => state.stamps[a].depth - state.stamps[b].depth);

/** Is stamp `s` currently visible under the depth/plane filters? */
export const visible = s => s.depth >= state.d0 && s.depth < state.d1
  && (!state.planeOnly || s.rate === 1);

/** World position that renders at the editor viewport's pixel (0, 0) — cam
 * shifted back by the centering origin (see state.origin). Every conversion
 * between a viewport pixel and a world point (hit-testing here, plus
 * canvas.js's overlay/mouse math) goes through this, so the dotted camera
 * pane can sit centered in the viewport without state.cam itself changing
 * meaning (it stays the real game camera, same value the runtime uses). */
export const effCam = () => [state.cam[0] - state.origin[0], state.cam[1] - state.origin[1]];

/**
 * Topmost visible stamp under viewport pixel (vx, vy), or -1. Hit testing
 * happens in VIEWPORT space, not world space: two stamps at the same world
 * position but different rates are drawn in different places, so the pointer
 * is the only common frame of reference.
 */
export function stampAtView(vx, vy) {
  const [cx, cy] = effCam();
  const order = drawOrder();
  for (let j = order.length - 1; j >= 0; j--) {
    const s = state.stamps[order[j]];
    if (!visible(s) || state.locked.has(order[j])) continue;
    const [w, h] = srcDims(s.k, s.i);
    const x = s.x - cx * s.rate, y = s.y - cy * s.rate;
    if (vx >= x && vx < x + w && vy >= y && vy < y + h) return order[j];
  }
  return -1;
}

/** Topmost object under world (wx, wy) — objects live on the gameplay plane
 * — or -1. A marker (k = -2) gets a small fixed hit box. */
export function objectAt(wx, wy) {
  for (let i = state.objects.length - 1; i >= 0; i--) {
    const o = state.objects[i];
    const [w, h] = srcDims(o.k, o.i);
    if (o.k === -2 || !w) {
      if (Math.abs(wx - o.x) <= 4 && Math.abs(wy - o.y) <= 4) return i;
    } else if (wx >= o.x && wx < o.x + w && wy >= o.y && wy < o.y + h) return i;
  }
  return -1;
}

/**
 * Topmost AABB whose EDGE passes within `slop` px of world (x, y) — the
 * interior belongs to stamps, so a room-sized collision box doesn't swallow
 * every click (same rule as the worldtool's).
 */
export function aabbEdgeAt(x, y, slop = 3) {
  for (let i = state.aabbs.length - 1; i >= 0; i--) {
    const { x0, y0, x1, y1 } = state.aabbs[i];
    const nearX = x >= x0 - slop && x <= x1 - 1 + slop;
    const nearY = y >= y0 - slop && y <= y1 - 1 + slop;
    const onV = Math.abs(x - x0) <= slop || Math.abs(x - (x1 - 1)) <= slop;
    const onH = Math.abs(y - y0) <= slop || Math.abs(y - (y1 - 1)) <= slop;
    if ((onV && nearY) || (onH && nearX)) return i;
  }
  return -1;
}

/** World point (wx, wy) -> its tile cell [cx, cy], flooring against
 * tileOrigin so the grid can start at any arbitrary offset. */
export function cellOf(wx, wy) {
  const [ox, oy] = state.tileOrigin;
  return [Math.floor((wx - ox) / state.tile), Math.floor((wy - oy) / state.tile)];
}

/** Cell [cx, cy] -> its exclusive world rect [x0, y0, x1, y1]. */
export function cellRect(cx, cy) {
  const [ox, oy] = state.tileOrigin;
  const x0 = ox + cx * state.tile, y0 = oy + cy * state.tile;
  return [x0, y0, x0 + state.tile, y0 + state.tile];
}

export const paintCell = (cx, cy, type) => { state.tiles.set(`${cx},${cy}`, type); };
export const eraseCell = (cx, cy) => { state.tiles.delete(`${cx},${cy}`); };

const tileSettingsKey = name => `stagetool:tiles:${name}`;

/** Remember this stage's tile grid settings, so a reload can auto-absorb
 * (ui.js's loadStage). Only recorded once the layer is actually painted —
 * an untouched stage has nothing worth remembering. */
function persistTileSettings() {
  if (typeof localStorage === 'undefined' || !state.tiles.size) return;
  localStorage.setItem(tileSettingsKey(state.name), JSON.stringify({ tile: state.tile, origin: state.tileOrigin }));
}

/** Load this stage's remembered tile grid settings, or null. */
export function loadTileSettings(name) {
  if (typeof localStorage === 'undefined') return null;
  const rec = localStorage.getItem(tileSettingsKey(name));
  return rec ? JSON.parse(rec) : null;
}

/**
 * Rebuild state.aabbs' baked boxes (t: 1) from the tile grid: drop every
 * box this function previously emitted, mesh the grid per type (see
 * tiles.js's meshCells), and push the fresh boxes. The grid is the source
 * of truth; hand-drawn boxes (no `t`) are left untouched.
 */
export function bakeTiles() {
  state.aabbs = state.aabbs.filter(a => !a.t);
  for (const b of meshCells(state.tiles)) state.aabbs.push({ ...b, t: 1 });
  persistTileSettings();
}

/**
 * Absorb every AABB whose four edges lie exactly on the tile grid into
 * `tiles`, removing it, then bake. Non-aligned boxes (and boxes already
 * baked from the grid) are left untouched. Idempotent: rasterize then mesh
 * covers the same area, possibly with fewer boxes than the hand-drawn set.
 */
export function absorbBoxes() {
  const { tile, tileOrigin: [ox, oy] } = state;
  const aligned = a => (a.x0 - ox) % tile === 0 && (a.y0 - oy) % tile === 0
    && (a.x1 - ox) % tile === 0 && (a.y1 - oy) % tile === 0;
  const keep = [];
  for (const a of state.aabbs) {
    if (a.t || !aligned(a)) { keep.push(a); continue; }
    const [cx0, cy0] = cellOf(a.x0, a.y0);
    const [cx1, cy1] = cellOf(a.x1, a.y1);
    for (let cy = cy0; cy < cy1; cy++)
      for (let cx = cx0; cx < cx1; cx++)
        state.tiles.set(`${cx},${cy}`, a.type);
  }
  state.aabbs = keep;
  bakeTiles();
}

export const selStamp = () => state.sel?.kind === 'stamp' ? state.stamps[state.sel.ix] : null;
export const selAabb = () => state.sel?.kind === 'aabb' ? state.aabbs[state.sel.ix] : null;
export const selObject = () => state.sel?.kind === 'object' ? state.objects[state.sel.ix] : null;

/** Every selected stamp index (the multi-selection, or the single selection). */
export function selStampIxs() {
  if (state.multi.length) return state.multi;
  return state.sel?.kind === 'stamp' ? [state.sel.ix] : [];
}

/** Replace the stamp selection with exactly `ixs` (empty clears it). Keeps
 * `state.sel` in lockstep so the single-stamp inspector fields (which read
 * `state.sel`, not `state.multi`) still work when exactly one is selected. */
export function setMultiStamps(ixs) {
  state.multi = ixs;
  state.sel = ixs.length ? { kind: 'stamp', ix: ixs[0] } : null;
}

/** Toggle stamp `ix`'s membership in the current selection (shift-click, on
 * the canvas or in the stamp list). */
export function toggleMultiStamp(ix) {
  const s = new Set(selStampIxs());
  s.has(ix) ? s.delete(ix) : s.add(ix);
  setMultiStamps([...s].sort((a, b) => a - b));
}

// --- encode / decode (kept adjacent so they stay in sync) ---

/** Placement-order stamps, sorted by depth — the order the file stores and
 * the runtime relies on (drawStage breaks out of its depth window). */
export const sortedStamps = (keep = () => true) =>
  drawOrder().map(i => state.stamps[i]).filter(keep);

export const flatStamps = keep =>
  sortedStamps(keep).flatMap(s => [s.k, s.i, s.x, s.y, s.rate, s.depth, s.fx]);

export const flatAabbs = () =>
  state.aabbs.flatMap(a => [a.type, a.x0, a.y0, a.x1, a.y1]);

export const flatObjects = () => state.objects.flatMap(
  o => [o.x, o.y, o.k, o.i, o.fx, o.kvs.length, ...o.kvs.flat()]);

/**
 * Replayable stage data — exactly what the runtime and the generated file
 * see, so the editor renders through core/stage.js. `keep` filters stamps
 * for the editor's view toggles (the saved file never filters).
 */
export function encode(keep) {
  return [
    state.sheets.map(n => state.sheetData.get(n)),
    flatStamps(keep),
    flatAabbs(),
    flatObjects(),
  ];
}

/** A stage whose stamps are the objects' visuals, so the editor can draw
 * objects through drawStage too instead of re-implementing the blit. */
export function objectStage() {
  return [
    state.sheets.map(n => state.sheetData.get(n)),
    state.objects.filter(o => o.k > -2).flatMap(o => [o.k, o.i, o.x, o.y, 1, 0, o.fx]),
    [], [],
  ];
}

/**
 * Rebuild the editor lists from a loaded stage module. `names` are the sheet
 * names parsed off the file's import lines.
 */
export function decode(w, sheetNames) {
  const [, st, ab, ob = []] = w;
  const stamps = [];
  for (let i = 0; i < st.length; i += 7)
    stamps.push({ k: st[i], i: st[i + 1], x: st[i + 2], y: st[i + 3], rate: st[i + 4], depth: st[i + 5], fx: st[i + 6] });
  const aabbs = [];
  for (let i = 0; i < ab.length; i += 5)
    aabbs.push({ type: ab[i], x0: ab[i + 1], y0: ab[i + 2], x1: ab[i + 3], y1: ab[i + 4] });
  const objects = [];
  for (let i = 0; i < ob.length;) {
    const n = ob[i + 5];
    const kvs = [];
    for (let j = 0; j < n; j++) kvs.push([ob[i + 6 + j * 2], ob[i + 7 + j * 2]]);
    objects.push({ x: ob[i], y: ob[i + 1], k: ob[i + 2], i: ob[i + 3], fx: ob[i + 4], kvs });
    i += 6 + n * 2;
  }
  return { sheets: sheetNames, stamps, aabbs, objects };
}

/** Mirrors the server's generated stage file (saveStage in
 * tools/drawtool/server.js) so the byte counter is honest; keep in sync. */
export function fileText() {
  const lit = v => typeof v === 'string' ? JSON.stringify(v) : v;
  const objects = flatObjects();
  return state.sheets.map((n, i) => `import _${i} from '../sheets/${n}.js';\n`).join('')
    + `const S=[${state.sheets.map((_, i) => '_' + i).join(',')}];\n`
    + `export default [S,[${flatStamps().join(',')}],[${flatAabbs().join(',')}]`
    + `${objects.length ? `,[${objects.map(lit).join(',')}]` : ''}];\n`;
}

// --- mutation ---

export const snapTo = v => state.snap > 1 ? Math.round(v / state.snap) * state.snap : Math.round(v);

/** Place the armed stamp with its top-left at (x, y) and select it. */
export function addStamp(x, y) {
  const a = state.arm;
  state.stamps.push({ k: a.k, i: a.i, x, y, rate: a.rate, depth: a.depth, fx: a.fx });
  state.sel = { kind: 'stamp', ix: state.stamps.length - 1 };
  state.multi = [];
  return state.stamps.length - 1;
}

export function addAabb(x0, y0, x1, y1) {
  state.aabbs.push({ type: state.aabbType, x0, y0, x1, y1 });
  state.sel = { kind: 'aabb', ix: state.aabbs.length - 1 };
}

export function addObject(x, y) {
  state.objects.push({ x, y, k: -2, i: 0, fx: 0, kvs: [] });
  state.sel = { kind: 'object', ix: state.objects.length - 1 };
}

/** Adopt a placed stamp's source AND its rate/depth/flip into the stamp
 * tool — the eyedropper, which is what makes a big parallaxed stage
 * editable without retyping the same three numbers. */
export function eyedrop(ix) {
  const s = state.stamps[ix];
  if (!s) return;
  state.arm = { k: s.k, i: s.i, rate: s.rate, depth: s.depth, fx: s.fx };
}

export function offsetSel(dx, dy) {
  const ixs = selStampIxs();
  if (ixs.length) {
    for (const i of ixs) { state.stamps[i].x += dx; state.stamps[i].y += dy; }
    return;
  }
  const a = selAabb();
  if (a) { a.x0 += dx; a.x1 += dx; a.y0 += dy; a.y1 += dy; return; }
  const o = selObject();
  if (o) { o.x += dx; o.y += dy; }
}

/** The selected stamp drawn last (topmost on screen) — what the inspector
 * shows/edits for a multi-selection, since "the group" has no single x/y/fx
 * of its own. */
export function topmostStamp(ixs) {
  const order = drawOrder();
  for (let j = order.length - 1; j >= 0; j--) if (ixs.includes(order[j])) return order[j];
  return ixs[0];
}

/** Change stamp `s`'s parallax rate to `newRate`, adjusting its world
 * position so it stays put ON SCREEN at the CURRENT game camera (state.cam,
 * the same value the runtime and Tab preview use — not the editor's
 * viewport-centering origin, which is a cosmetic rendering detail the game
 * never sees). screenPos = worldPos - cam*rate, so holding screenPos fixed
 * while rate changes means worldPos += cam*(newRate-rate); otherwise
 * retyping a stamp's parallax would silently teleport it across the screen. */
export function setStampRate(s, newRate) {
  const [cx, cy] = state.cam;
  s.x += cx * (newRate - s.rate);
  s.y += cy * (newRate - s.rate);
  s.rate = newRate;
}

/**
 * Move every selected stamp by a drag delta (dx, dy) expressed in RATE-1
 * world units (== screen px at zoom 1 — worldFromEvent's units). A stamp's
 * OWN world-position change always equals its own screen-position change,
 * regardless of rate (rate only governs how a stamp reacts to the CAMERA
 * moving) — so applying the same flat delta to every selected stamp would
 * drag them all in screen lockstep no matter how far apart their parallax
 * planes are. Scaling each member's delta by ITS OWN rate instead simulates
 * what a `dx,dy` CAMERA pan would do to it: a gameplay-plane member (rate 1)
 * still tracks the cursor exactly, like the stamp tool, but anything nearer
 * or farther ends up offset from it, honoring the group's relative depth
 * instead of moving everything together as if it were flat.
 */
export function dragOffsetStamps(dx, dy, ixs = selStampIxs()) {
  for (const i of ixs) {
    state.stamps[i].x += dx * state.stamps[i].rate;
    state.stamps[i].y += dy * state.stamps[i].rate;
  }
}

// --- clipboard --- module-level, not part of the document, so copying a
// stamp and switching to another loaded stage (or reloading) can still
// paste it; a stamp clone already carries its rate/depth/fx, so the
// clipboard "retains parallax/depth" for free.
let clipboard = [];
let pasteN = 0;

export function copySelection() {
  const ixs = selStampIxs();
  if (!ixs.length) return;
  clipboard = ixs.map(i => structuredClone(state.stamps[i]));
  pasteN = 0;
}

// Each paste offsets a bit further from the source than the last, so
// repeated Ctrl+V casts a visible cascade instead of stacking copies
// exactly on top of each other; a fresh copy resets the cascade.
export function pasteClipboard() {
  if (!clipboard.length) return;
  pasteN++;
  const d = pasteN * 8;
  const start = state.stamps.length;
  const pasted = clipboard.map(s => ({ ...structuredClone(s), x: s.x + d, y: s.y + d }));
  state.stamps.push(...pasted);
  setMultiStamps(pasted.map((_, i) => start + i));
}

/**
 * Snap a tentative w×h stamp placement at (px, py) to the nearest edge or
 * corner of an existing same-rate stamp within `tol` world px, per axis
 * independently — smart-guide alignment for tile-map-like placement without
 * an actual tilemap. Either return value is null when nothing on that axis
 * was close enough, so the caller can fall back to grid snap.
 */
export function snapToSprites(px, py, w, h, rate, tol) {
  let bx = null, bxd = tol, by = null, byd = tol;
  for (const s of state.stamps) {
    if (s.rate !== rate) continue;
    const [x0, y0, x1, y1] = stampBounds(s);
    for (const tx of [x0, x1, x0 - w, x1 - w]) {
      const d = Math.abs(px - tx);
      if (d <= bxd) { bxd = d; bx = tx; }
    }
    for (const ty of [y0, y1, y0 - h, y1 - h]) {
      const d = Math.abs(py - ty);
      if (d <= byd) { byd = d; by = ty; }
    }
  }
  return [bx, by];
}

// state.locked after removing the stamps at indices in `gone` (a Set) — each
// surviving locked index shifts down by however many removed indices
// preceded it, kept in lockstep with the stamps filter below so a locked
// stamp stays locked after stamps ahead of it are deleted.
function remapLocked(gone) {
  const next = new Set();
  let shift = 0;
  for (let i = 0; i < state.stamps.length; i++) {
    if (gone.has(i)) { shift++; continue; }
    if (state.locked.has(i)) next.add(i - shift);
  }
  return next;
}

export function deleteSel() {
  const ixs = selStampIxs();
  if (ixs.length) {
    const gone = new Set(ixs);
    state.locked = remapLocked(gone);
    state.stamps = state.stamps.filter((_, i) => !gone.has(i));
  } else if (state.sel?.kind === 'aabb') {
    state.aabbs.splice(state.sel.ix, 1);
  } else if (state.sel?.kind === 'object') {
    state.objects.splice(state.sel.ix, 1);
  }
  state.sel = null;
  state.multi = [];
}

/** Lock/unlock a single stamp by index — it drops out of the selection the
 * moment it locks (a locked stamp can never be selected, so it can't stay
 * in state.multi/state.sel), and a click/drag-select can no longer pick it
 * back up either, on the canvas or in the stamp list. */
export function toggleLock(ix) {
  if (state.locked.has(ix)) state.locked.delete(ix);
  else {
    state.locked.add(ix);
    setMultiStamps(selStampIxs().filter(i => i !== ix));
  }
}

/** Resize handles of the selected AABB: [x0,y0] and the inclusive [x1-1,y1-1]
 * corner, kept non-degenerate (a box always covers at least one pixel). */
export function aabbHandles() {
  const a = selAabb();
  if (!a) return [];
  return [
    { get: () => [a.x0, a.y0], set: (x, y) => { a.x0 = Math.min(x, a.x1 - 1); a.y0 = Math.min(y, a.y1 - 1); } },
    { get: () => [a.x1 - 1, a.y0], set: (x, y) => { a.x1 = Math.max(x + 1, a.x0 + 1); a.y0 = Math.min(y, a.y1 - 1); } },
    { get: () => [a.x1 - 1, a.y1 - 1], set: (x, y) => { a.x1 = Math.max(x + 1, a.x0 + 1); a.y1 = Math.max(y + 1, a.y0 + 1); } },
    { get: () => [a.x0, a.y1 - 1], set: (x, y) => { a.x0 = Math.min(x, a.x1 - 1); a.y1 = Math.max(y + 1, a.y0 + 1); } },
  ];
}

/** Document counts, for the stats readout. */
export function stats() {
  return {
    stamps: state.stamps.length, aabbs: state.aabbs.length,
    objects: state.objects.length, sheets: state.sheets.length,
  };
}

// --- undo --- (JSON snapshots of the document, cap 100, same as worldtool's)
let undoStack = [];

export function pushUndo() {
  state.dirty = true;
  undoStack.push(JSON.stringify({
    sheets: state.sheets,
    stamps: state.stamps, aabbs: state.aabbs, objects: state.objects,
    tiles: [...state.tiles], tile: state.tile, tileOrigin: state.tileOrigin,
  }));
  if (undoStack.length > 100) undoStack.shift();
}
export function undo() {
  if (!undoStack.length) return;
  const s = JSON.parse(undoStack.pop());
  s.tiles = new Map(s.tiles); // a plain array doesn't survive JSON.stringify as a Map
  Object.assign(state, s);
  state.sel = null;      // may point at something the snapshot doesn't have
  state.multi = [];
  state.locked = new Set([...state.locked].filter(i => i < state.stamps.length));
  emit();
}
export function clearUndo() { undoStack = []; }

// commit(fn): snapshot, mutate, notify. Pass snapshot=false when the undo
// point was already pushed (e.g. once per drag).
export function commit(fn, snapshot = true) {
  if (snapshot) pushUndo();
  fn();
  emit();
}

// --- change notification ---
const listeners = [];
export const onChange = fn => listeners.push(fn);
export const emit = () => listeners.forEach(fn => fn());
