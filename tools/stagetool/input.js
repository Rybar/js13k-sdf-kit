// Pointer/keyboard handling for the stage editor: select/move stamps, AABBs
// and objects, place armed stamps (optionally snapped to nearby stamps'
// edges), drag out collision boxes, rubber-band/shift-click multi-select
// for bulk parallax edits, group moves, and Ctrl+C/V copy-paste. The event
// plumbing (pointer capture on #center, space/middle-drag pan,
// cursor-anchored wheel zoom) is adapted from tools/worldtool/input.js —
// but panning here moves the editing CAMERA rather than a scroll offset,
// because the world is unbounded and only a viewport of it is ever rendered.
import {
  state, commit, pushUndo, undo, emit, snapTo, addStamp, addAabb, addObject,
  offsetSel, deleteSel, eyedrop, aabbEdgeAt, aabbHandles, objectAt,
  stampAtView, selStampIxs, setMultiStamps, toggleMultiStamp, srcDims,
  snapToSprites, copySelection, pasteClipboard, dragOffsetStamps,
  cellOf, cellRect, paintCell, eraseCell, bakeTiles,
} from './state.js';
import {
  display, blit, refresh, rebuildView, setGhost, setTileHover,
  viewFromEvent, worldFromEvent, placeFromEvent, stampsInBox,
} from './canvas.js';
import { toggleRuntimeView, setTool, setStatus } from './ui.js';

const center = document.getElementById('center');

let dragHandle = null;   // AABB corner handle being dragged (resize)
let dragMove = null;     // { last: [x, y] } whole-selection drag
let dragged = false;     // first movement pushes one undo snapshot per drag
let boxAnchor = null;    // rubber-band start (aabb tool / marquee)
let marquee = false;
let marqueeBase = [];    // selection the in-progress marquee extends (shift), else []
let tileAnchor = null;   // [cx, cy] rect-fill start (tile tool, Shift-drag)
let tileLast = null;     // [cx, cy] last hovered cell (tile tool)
let tilePainting = false; // a freehand tile stroke is in progress
let tileErase = false;   // this tile stroke erases (right-click or Ctrl)
let spaceDown = false;
let panning = false;
let panStart = null;     // [clientX, clientY, camX, camY]

const armedSource = () => state.arm.k > -2;

/** Where the armed stamp lands for this event: grid-snap by default, or
 * (sprite-snap on) aligned per axis to the nearest edge/corner of an
 * existing same-rate stamp within a few screen px, falling back to grid
 * snap on whichever axis nothing was close enough to. */
function placedPos(e) {
  const [px, py] = placeFromEvent(e);
  let sx = snapTo(px), sy = snapTo(py);
  if (state.spriteSnap) {
    const [w, h] = srcDims(state.arm.k, state.arm.i);
    const [tx, ty] = snapToSprites(px, py, w, h, state.arm.rate, 6 / state.zoom);
    if (tx != null) sx = tx;
    if (ty != null) sy = ty;
  }
  return [sx, sy];
}

center.addEventListener('pointerdown', e => {
  if (state.runtimeView) return; // no editing while previewing
  if (e.button === 1 || (e.button === 0 && spaceDown)) {
    e.preventDefault();
    display.setPointerCapture(e.pointerId);
    panning = true;
    panStart = [e.clientX, e.clientY, state.cam[0], state.cam[1]];
    center.style.cursor = 'grabbing';
    return;
  }
  // right-click has no meaning except tile erase, so every other tool still
  // ignores it (and the browser's own context menu)
  if (e.button === 2 && state.tool !== 'tile') return;
  if (e.button !== 0 && e.button !== 2) return;
  display.setPointerCapture(e.pointerId);
  const [wx, wy] = worldFromEvent(e);
  const [vx, vy] = viewFromEvent(e);

  // Alt+click eyedrops: adopt a placed stamp's sprite AND its rate, depth
  // and flip, which is the only sane way to extend an existing parallax band
  if (e.altKey) {
    const ix = stampAtView(vx, vy);
    if (ix < 0) return setStatus('nothing to eyedrop here');
    eyedrop(ix);
    setTool('stamp');
    return;
  }

  if (state.tool === 'tile') {
    pushUndo();
    tileErase = e.button === 2 || e.ctrlKey;
    const [ccx, ccy] = cellOf(wx, wy);
    tileLast = [ccx, ccy];
    if (e.shiftKey) {
      tileAnchor = [ccx, ccy];
      const [rx0, ry0, rx1, ry1] = cellRect(ccx, ccy);
      state.dragBox = [rx0, ry0, rx1 - 1, ry1 - 1];
    } else {
      tilePainting = true;
      commit(() => { tileErase ? eraseCell(ccx, ccy) : paintCell(ccx, ccy, state.tileType); }, false);
    }
    blit();
    return;
  }

  if (state.tool === 'stamp') {
    if (!armedSource()) return setStatus('pick a sprite from the palette first');
    const [px, py] = placedPos(e);
    commit(() => addStamp(px, py)); // stays armed for repeats
    return;
  }
  if (state.tool === 'aabb') {
    boxAnchor = [snapTo(wx), snapTo(wy)];
    state.dragBox = [boxAnchor[0], boxAnchor[1], boxAnchor[0], boxAnchor[1]];
    blit();
    return;
  }
  if (state.tool === 'object') {
    commit(() => addObject(snapTo(wx), snapTo(wy)));
    return;
  }

  // select tool. Priority: a resize handle of the selected AABB, then
  // whatever's under the pointer (AABB edge > object > stamp), then an
  // empty-space rubber band. On a stamp, shift toggles it in/out of the
  // selection; plain-clicking one already in the selection keeps the group
  // so it drags as one, otherwise the click replaces the selection. On
  // empty space, the drag rubber-bands a set of stamps — shift extends the
  // current selection, a plain drag replaces it (same conventions as
  // drawtool's op list/canvas).
  dragged = false;
  dragHandle = null;
  if (state.sel?.kind === 'aabb') {
    const hs = aabbHandles();
    for (let i = 0; i < hs.length; i++) {
      const [hx, hy] = hs[i].get();
      if (Math.abs(wx - hx) * state.zoom <= 6 && Math.abs(wy - hy) * state.zoom <= 6) {
        dragHandle = hs[i];
        return;
      }
    }
  }
  const ai = aabbEdgeAt(wx, wy);
  const oi = ai < 0 ? objectAt(wx, wy) : -1;
  const si = ai < 0 && oi < 0 ? stampAtView(vx, vy) : -1;
  if (si >= 0) {
    if (e.shiftKey) toggleMultiStamp(si);
    else if (!selStampIxs().includes(si)) setMultiStamps([si]);
    // else: clicked an already-selected stamp -> keep the group, drag it as one
    if (selStampIxs().length) dragMove = { last: [wx, wy] };
  } else if (ai >= 0 || oi >= 0) {
    state.multi = [];
    state.sel = ai >= 0 ? { kind: 'aabb', ix: ai } : { kind: 'object', ix: oi };
    dragMove = { last: [wx, wy] };
  } else {
    marquee = true;
    marqueeBase = e.shiftKey ? selStampIxs() : [];
    if (!e.shiftKey) setMultiStamps([]);
    boxAnchor = [wx, wy];
    state.dragBox = [wx, wy, wx, wy];
  }
  emit();
});

center.addEventListener('pointermove', e => {
  if (state.runtimeView) return;
  if (panning) {
    state.cam[0] = Math.round(panStart[2] - (e.clientX - panStart[0]) / state.zoom);
    state.cam[1] = Math.round(panStart[3] - (e.clientY - panStart[1]) / state.zoom);
    blit();
    return;
  }
  const [wx, wy] = worldFromEvent(e);
  if (state.tool === 'stamp' && armedSource()) {
    const [px, py] = placedPos(e);
    setStatus(`${wx},${wy} · placing (Esc exits)`);
    setGhost([state.arm.k, state.arm.i, px, py, state.arm.fx]);
    return;
  }
  if (state.tool === 'tile') {
    const [ccx, ccy] = cellOf(wx, wy);
    tileLast = [ccx, ccy];
    setTileHover([ccx, ccy]);
    setStatus(`cell ${ccx},${ccy}`);
    if (tileAnchor) {
      const [ax, ay] = tileAnchor;
      const [rx0, ry0] = cellRect(Math.min(ax, ccx), Math.min(ay, ccy));
      const [, , rx1, ry1] = cellRect(Math.max(ax, ccx), Math.max(ay, ccy));
      state.dragBox = [rx0, ry0, rx1 - 1, ry1 - 1];
      blit();
    } else if (tilePainting) {
      commit(() => { tileErase ? eraseCell(ccx, ccy) : paintCell(ccx, ccy, state.tileType); }, false);
    }
    return;
  }
  setStatus(`${wx},${wy}`);

  if (dragHandle) {
    const [hx, hy] = dragHandle.get();
    if (hx !== wx || hy !== wy) {
      if (!dragged) { pushUndo(); dragged = true; }
      commit(() => dragHandle.set(snapTo(wx), snapTo(wy)), false);
    }
  } else if (dragMove) {
    const [lx, ly] = dragMove.last;
    if (lx !== wx || ly !== wy) {
      if (!dragged) { pushUndo(); dragged = true; }
      dragMove.last = [wx, wy];
      // a MULTI-selection drags with each stamp's own parallax honored (see
      // dragOffsetStamps) instead of everything moving in screen lockstep;
      // a single stamp/AABB/object still tracks the cursor exactly
      const ixs = selStampIxs();
      commit(() => {
        if (ixs.length > 1) dragOffsetStamps(wx - lx, wy - ly, ixs);
        else offsetSel(wx - lx, wy - ly);
      }, false);
    }
  } else if (boxAnchor) {
    const [ax, ay] = boxAnchor;
    const x = marquee ? wx : snapTo(wx), y = marquee ? wy : snapTo(wy);
    state.dragBox = [Math.min(ax, x), Math.min(ay, y), Math.max(ax, x), Math.max(ay, y)];
    blit();
  }
});

center.addEventListener('pointerup', () => {
  if (state.runtimeView) return;
  if (panning) {
    panning = false;
    center.style.cursor = spaceDown ? 'grab' : '';
    return;
  }
  if (dragHandle) {
    dragHandle = null;
    dragged = false;
  } else if (dragMove) {
    dragMove = null;
    dragged = false;
  } else if (state.tool === 'tile' && (tilePainting || tileAnchor)) {
    if (tileAnchor) {
      const [ax, ay] = tileAnchor;
      const [lx, ly] = tileLast || tileAnchor;
      const x0 = Math.min(ax, lx), x1 = Math.max(ax, lx);
      const y0 = Math.min(ay, ly), y1 = Math.max(ay, ly);
      commit(() => {
        for (let cy = y0; cy <= y1; cy++)
          for (let cx = x0; cx <= x1; cx++)
            tileErase ? eraseCell(cx, cy) : paintCell(cx, cy, state.tileType);
      }, false);
    }
    tileAnchor = null;
    tilePainting = false;
    state.dragBox = null;
    commit(bakeTiles, false);
  } else if (boxAnchor) {
    const [x0, y0, x1, y1] = state.dragBox;
    boxAnchor = null;
    state.dragBox = null;
    if (marquee) {
      marquee = false;
      const boxed = stampsInBox(x0, y0, x1 + 1, y1 + 1);
      setMultiStamps([...new Set([...marqueeBase, ...boxed])]);
      marqueeBase = [];
      setStatus(`${state.multi.length} stamps selected`);
      emit();
    } else {
      // stored max edge is EXCLUSIVE (see core/world.js), hence the +1
      commit(() => addAabb(x0, y0, x1 + 1, y1 + 1));
    }
  }
});

// Double-click a stamp to open the sdftool, which owns every sprite here —
// the sheet, its models and their views.
center.addEventListener('dblclick', e => {
  if (state.runtimeView) return;
  const [vx, vy] = viewFromEvent(e);
  if (stampAtView(vx, vy) < 0) return;
  window.open('/sdf');
});

window.addEventListener('keydown', e => {
  const typing = e.target.tagName === 'INPUT';
  // camera preview: plain Tab only (so Shift+Tab/Ctrl+Tab keep their browser
  // defaults), toggled either way — the only way in or out of the mode
  if (e.key === 'Tab' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    toggleRuntimeView();
    return;
  }
  if (state.runtimeView) {
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (dir) {
      e.preventDefault();
      state.cam[0] += dir[0] * (e.shiftKey ? 64 : 8);
      state.cam[1] += dir[1] * (e.shiftKey ? 64 : 8);
      blit();
    }
    return;
  }
  if (e.key === 'Escape') {
    boxAnchor = null;
    marquee = false;
    marqueeBase = [];
    dragHandle = dragMove = null;
    tileAnchor = null;
    tilePainting = false;
    state.dragBox = null;
    state.sel = null;
    state.multi = [];
    if (state.tool === 'stamp') state.tool = 'select';
    setGhost(null);
    emit();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
    e.preventDefault();
    undo();
    return;
  }
  if (typing) return;
  if ((e.ctrlKey || e.metaKey) && e.key === 'c') {
    e.preventDefault();
    copySelection();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key === 'v') {
    e.preventDefault();
    commit(() => pasteClipboard());
    return;
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && state.sel) {
    e.preventDefault();
    commit(deleteSel);
    return;
  }
  // arrows nudge the selection by 1px (Shift = 8), or pan the camera when
  // nothing is selected
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (dir) {
    e.preventDefault();
    const k = e.shiftKey ? 8 : 1;
    if (state.sel) commit(() => offsetSel(dir[0] * k, dir[1] * k));
    else {
      state.cam[0] += dir[0] * k * 8;
      state.cam[1] += dir[1] * k * 8;
      blit();
    }
    return;
  }
  // 1..5 switch tools
  const tool = { 1: 'select', 2: 'stamp', 3: 'aabb', 4: 'object', 5: 'tile' }[e.key];
  if (tool) return setTool(tool);
  // F flips: the selected stamps if there are any, else the armed one
  if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const ixs = selStampIxs();
    if (ixs.length) commit(() => { for (const i of ixs) state.stamps[i].fx ^= 1; });
    else { state.arm.fx ^= 1; emit(); }
    return;
  }
  if (e.key === ' ' && !spaceDown) {
    e.preventDefault();
    spaceDown = true;
    if (!panning) center.style.cursor = 'grab';
  }
});

window.addEventListener('keyup', e => {
  if (e.key === ' ') {
    spaceDown = false;
    if (!panning) center.style.cursor = '';
  }
});

// clear a lingering place ghost / tile hover when the pointer leaves the canvas
display.addEventListener('pointerleave', () => {
  if (state.tool === 'stamp') setGhost(null);
  if (state.tool === 'tile') setTileHover(null);
});

// the tile tool's right-click erases instead of opening the browser's menu
center.addEventListener('contextmenu', e => {
  if (state.tool === 'tile') e.preventDefault();
});

// mousewheel zoom, anchored on the world point under the cursor
center.addEventListener('wheel', e => {
  if (state.runtimeView) return;
  e.preventDefault();
  const steps = [0.5, 1, 2, 3, 4];
  const i = steps.indexOf(state.zoom);
  const z = steps[Math.max(0, Math.min(steps.length - 1, (i < 0 ? 1 : i) + (e.deltaY < 0 ? 1 : -1)))];
  if (z === state.zoom) return;
  const [wx, wy] = worldFromEvent(e);   // at the OLD zoom/origin
  state.zoom = z;
  document.getElementById('zoom').value = z;
  rebuildView();            // the viewport (and its centering origin) covers a different world span now
  const rect = display.getBoundingClientRect();
  state.cam[0] = Math.round(wx - (e.clientX - rect.left) / z + state.origin[0]);
  state.cam[1] = Math.round(wy - (e.clientY - rect.top) / z + state.origin[1]);
  refresh();
}, { passive: false });
