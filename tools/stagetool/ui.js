// Panels: the sheet source list, the sprite palette, the selection
// inspector, the object KV table, save/load, byte counter and the view
// toggles. Adapted from tools/worldtool/ui.js — the same document, with one
// source kind instead of two.
import {
  state, commit, pushUndo, undo, onChange, emit, clearUndo,
  fileText, flatStamps, flatAabbs, flatObjects, decode, srcDims, srcName, stats,
  selStamp, selAabb, selObject, selStampIxs, setMultiStamps, toggleMultiStamp,
  toggleLock, deleteSel, topmostStamp, setStampRate,
  absorbBoxes, loadTileSettings,
} from './state.js';
import {
  blit, refresh, bake, rebuildView, sheetThumb, spriteThumb, setGhost, ensureSheet,
} from './canvas.js';
import { dropArt, rectsOf } from './bake.js';

const $ = id => document.getElementById(id);
export const setStatus = msg => { $('status').textContent = msg; };

// --- byte counter + stats (same shape as the worldtool's) ---
async function updateBytes() {
  const text = fileText();
  let msg = `${new Blob([text]).size} B raw`;
  if (window.CompressionStream) {
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    const gz = await new Response(stream).arrayBuffer();
    msg += ` / ~${gz.byteLength} B deflated`;
  }
  $('bytes').textContent = msg;
  const s = stats();
  const baked = state.aabbs.filter(a => a.t).length;
  // Past ~150-200 baked boxes a runtime tilemap collider starts winning on
  // bytes (see plans/worldtool-tilemap.md) — the warning is a nudge to
  // measure, not a hard rule.
  $('stats').textContent = `${s.stamps} stamps · ${s.aabbs} aabbs`
    + (state.tiles.size ? ` (${state.tiles.size} cells)` : '') + ` · ${s.objects} objects`
    + (baked > 200 ? ' ⚠ tile layer past 200 boxes — consider a runtime tilemap' : '');
  $('tile-stats').textContent = `${state.tiles.size} cells → ${baked} boxes`;
}

// --- source loading ---
/**
 * Import a sheet module into state.sheetData. `?v=` because a module is
 * cached by its resolved URL for the life of the page: a sheet edited in the
 * sdftool must come back re-read, and its BAKE has to be dropped with it or
 * the editor keeps showing the old pixels.
 */
export async function loadSheetData(name) {
  const mod = await import(`/src/js/sheets/${name}.js?v=${Date.now()}`);
  state.sheetData.set(name, mod.default);
  dropArt(name);
  return mod.default;
}

/**
 * Add a sheet to the stage (a stamp's k indexes this list). The bake starts
 * BEFORE the document changes, because the rect table exists the moment
 * sheetBaker is constructed — so the sprite palette, the sizes and the stamp
 * list are all correct on the first render, with only the pixels still on
 * their way.
 */
export async function addSheet(name) {
  if (state.sheets.includes(name)) return setStatus(`${name} is already loaded`);
  ensureSheet(name, await loadSheetData(name));
  commit(() => { state.sheets.push(name); });
}

/** Load a saved stage file, recovering its sheet names from the imports. */
export async function loadStage(name) {
  const url = `/src/js/stages/${name}.js`;
  const [mod, text] = await Promise.all([
    import(`${url}?v=${Date.now()}`),
    fetch(url).then(r => r.text()),
  ]);
  const sheetNames = [...text.matchAll(/^import _\d+ from '\.\.\/sheets\/(.+)\.js';$/gm)].map(m => m[1]);
  await Promise.all(sheetNames.map(loadSheetData));
  Object.assign(state, decode(mod.default, sheetNames));
  state.name = name;
  state.sel = null;
  state.multi = [];
  state.locked = new Set(); // never saved (see state.js) — a load starts every stamp unlocked
  state.dirty = false;
  // the tile layer is never saved (see state.js) — a reload starts empty,
  // unless this stage has remembered grid settings from a previous session,
  // in which case it's already a tiled stage: absorb its aligned boxes back
  // into cells automatically instead of making every load a manual step
  state.tiles = new Map();
  const rec = loadTileSettings(name);
  if (rec) {
    state.tile = rec.tile;
    state.tileOrigin = rec.origin;
    absorbBoxes();
  }
  clearUndo();
  $('name').value = name;
  bake();
  emit();
}

// --- source list ---
function sourceRow(label, onRemove, title) {
  const row = document.createElement('div');
  row.className = 'op-row';
  const lbl = document.createElement('span');
  lbl.textContent = label;
  if (title) lbl.title = title;
  const btn = document.createElement('button');
  btn.textContent = '✕';
  btn.onclick = onRemove;
  row.append(lbl, btn);
  return row;
}

// Removing a source would renumber every k above it, silently rewriting what
// the stage's stamps point at — so it's only allowed while nothing
// references it.
function removeSheet(ix) {
  if (state.stamps.some(s => s.k === ix) || state.objects.some(o => o.k === ix))
    return setStatus(`sheet ${state.sheets[ix]} is still in use`);
  commit(() => {
    state.sheets.splice(ix, 1);
    for (const s of state.stamps) if (s.k > ix) s.k--;
    for (const o of state.objects) if (o.k > ix) o.k--;
    if (state.arm.k >= state.sheets.length) state.arm = { ...state.arm, k: -2, i: 0 };
  });
  bake();
}

function rebuildSources() {
  const sl = $('sheet-list');
  sl.replaceChildren();
  state.sheets.forEach((n, i) => {
    const t = rectsOf(n);
    const ids = t ? t.length / 4 : 0;
    sl.append(sourceRow(`${i} · ${n} (${ids} ids)`, () => removeSheet(i),
      'an SDF sheet: models that raymarch into sprites at boot'));
  });
}

// --- stamp list --- every placed stamp, in placement order: plain click
// selects only this stamp, Shift range-selects from the last clicked row
// (listbox style), Ctrl/Cmd toggles membership. A locked row is inert except
// for its own unlock button — the point of locking is that a stamp can't be
// picked up by an incidental click.
let stampListAnchor = null;
function rebuildStampList() {
  const list = $('stamp-list');
  list.replaceChildren();
  const ixs = selStampIxs();
  state.stamps.forEach((s, i) => {
    const locked = state.locked.has(i);
    const row = document.createElement('div');
    row.className = 'op-row' + (ixs.includes(i) ? ' selected' : '') + (locked ? ' locked' : '');
    const lbl = document.createElement('span');
    lbl.textContent = `${i} ${srcName(s.k, s.i)} @${s.x},${s.y} d${s.depth}`;
    if (!locked) lbl.onclick = e => {
      if (e.shiftKey) {
        const a = stampListAnchor != null && stampListAnchor < state.stamps.length ? stampListAnchor : i;
        const [lo, hi] = a < i ? [a, i] : [i, a];
        const range = [];
        for (let k = lo; k <= hi; k++) if (!state.locked.has(k)) range.push(k);
        setMultiStamps(range);
      } else if (e.ctrlKey || e.metaKey) {
        toggleMultiStamp(i);
        stampListAnchor = i;
      } else {
        setMultiStamps(ixs.length === 1 && ixs[0] === i ? [] : [i]);
        stampListAnchor = i;
      }
      emit();
    };
    row.append(lbl);
    const btns = document.createElement('span');
    if (!locked) {
      const x = document.createElement('button');
      x.textContent = '✕';
      x.title = 'delete this stamp';
      x.onclick = () => commit(() => { setMultiStamps([i]); deleteSel(); });
      btns.append(x);
    }
    const lockBtn = document.createElement('button');
    lockBtn.textContent = locked ? '🔒' : '🔓';
    lockBtn.title = locked ? 'unlock (allow selecting this stamp again)' : 'lock (protect from click/drag-select)';
    lockBtn.onclick = () => { toggleLock(i); emit(); };
    btns.append(lockBtn);
    row.append(btns);
    list.append(row);
  });
}

// --- sprite palette ---
// Every live sprite of every loaded sheet, as thumbnails. Clicking one arms
// the stamp tool (or, right after "sprite…" in the object panel, assigns it
// to the selected object).
let pendingObjectSrc = false;

export function armSource(k, i) {
  if (pendingObjectSrc) {
    pendingObjectSrc = false;
    const o = selObject();
    if (o) return commit(() => { o.k = k; o.i = i; });
  }
  state.arm = { ...state.arm, k, i };
  state.tool = 'stamp';
  emit();
}

function rebuildPalette() {
  const box = $('palette');
  box.replaceChildren();
  const filter = $('palette-search').value.trim().toLowerCase();
  const armed = state.tool === 'stamp' || pendingObjectSrc;
  const card = (k, i, thumb, label) => {
    const c = document.createElement('div');
    c.className = 'sprite-card'
      + (armed && state.arm.k === k && state.arm.i === i ? ' armed' : '');
    c.id = `sprite-${k}-${i}`;
    c.title = label;
    c.append(thumb);
    c.onclick = () => armSource(k, i);
    box.append(c);
  };
  state.sheets.forEach((n, k) => {
    const t = rectsOf(n);
    if (!t) return;
    for (let i = 0; i * 4 < t.length; i++) {
      if (!t[i * 4 + 2]) continue; // tombstoned id
      const label = `${n}#${i}`;
      if (filter && !label.toLowerCase().includes(filter)) continue;
      card(k, i, spriteThumb(n, i), label);
    }
  });
  const a = state.arm;
  $('arm-info').textContent = a.k === -2 ? 'nothing armed — pick a sprite'
    : `${srcName(a.k, a.i)} ${srcDims(a.k, a.i).join('×')}`;
}

// --- inspector ---
// oninput edits live but skips the full render() (it would tear down the
// input mid-keystroke, same rationale as the worldtool's inspector);
// onchange closes the undo grouping.
function numberField(label, get, set, attrs = {}) {
  return { label, get, set, attrs };
}

function selFields() {
  const ixs = selStampIxs();
  if (ixs.length > 1) {
    // bulk: every field reads/writes the TOPMOST (last-drawn) member — x/y
    // shift the whole group by the same delta (like a nudge), rate/depth/fx
    // set every member to the same value (the whole point of a marquee is
    // re-planing a run of background pieces at once); rate goes through
    // setStampRate per member so each keeps its own screen position
    const t = state.stamps[topmostStamp(ixs)];
    return [
      numberField('x', () => t.x, v => { const d = (v | 0) - t.x; for (const i of ixs) state.stamps[i].x += d; }),
      numberField('y', () => t.y, v => { const d = (v | 0) - t.y; for (const i of ixs) state.stamps[i].y += d; }),
      numberField('rate', () => t.rate, v => { for (const i of ixs) setStampRate(state.stamps[i], v); },
        { step: 0.05, min: 0, max: 8 }),
      numberField('depth', () => t.depth, v => { for (const i of ixs) state.stamps[i].depth = v | 0; },
        { step: 1, min: 0, max: 255 }),
      numberField('fx', () => t.fx, v => { for (const i of ixs) state.stamps[i].fx = v ? 1 : 0; },
        { step: 1, min: 0, max: 1 }),
    ];
  }
  const s = selStamp();
  if (s) return [
    numberField('x', () => s.x, v => s.x = v | 0),
    numberField('y', () => s.y, v => s.y = v | 0),
    numberField('rate', () => s.rate, v => setStampRate(s, v), { step: 0.05, min: 0, max: 8 }),
    numberField('depth', () => s.depth, v => s.depth = v | 0, { step: 1, min: 0, max: 255 }),
    numberField('fx', () => s.fx, v => s.fx = v ? 1 : 0, { step: 1, min: 0, max: 1 }),
  ];
  const a = selAabb();
  if (a) return ['type', 'x0', 'y0', 'x1', 'y1'].map(k =>
    numberField(k, () => a[k], v => a[k] = v | 0, { step: 1 }));
  const o = selObject();
  if (o) return [
    numberField('x', () => o.x, v => o.x = v | 0),
    numberField('y', () => o.y, v => o.y = v | 0),
    numberField('fx', () => o.fx, v => o.fx = v ? 1 : 0, { step: 1, min: 0, max: 1 }),
  ];
  return [];
}

function rebuildInspector() {
  const box = $('inspector');
  box.replaceChildren();
  const ixs = selStampIxs();
  if (ixs.length > 1) {
    const n = document.createElement('div');
    n.className = 'hint';
    n.textContent = `${ixs.length} stamps selected`;
    box.append(n);
  }
  let pushed = false;
  for (const f of selFields()) {
    const lbl = document.createElement('label');
    lbl.textContent = f.label;
    const inp = document.createElement('input');
    inp.id = 'insp-' + f.label;
    inp.type = 'number';
    Object.assign(inp, f.attrs);
    inp.value = f.get();
    inp.oninput = () => {
      if (!pushed) { pushUndo(); pushed = true; }
      f.set(+inp.value);
      blit();
      updateBytes();
    };
    inp.onchange = () => { pushed = false; };
    lbl.append(inp);
    box.append(lbl);
  }
  rebuildObjectPanel();
}

// Key/value table for the selected object — the same "the tool has zero
// opinion" contract world/scene entities use: keys are strings, values
// numbers, and the game decides what any of it means.
function rebuildObjectPanel() {
  const o = selObject();
  $('object-panel').style.display = o ? 'flex' : 'none';
  const table = $('object-kv');
  table.querySelectorAll('tr:not(:first-child)').forEach(tr => tr.remove());
  if (!o) return;
  $('object-src-btn').textContent = o.k === -2 ? 'sprite…' : `sprite: ${srcName(o.k, o.i)}`;
  let pushed = false;
  o.kvs.forEach((pair, i) => {
    const tr = document.createElement('tr');
    const keyInp = document.createElement('input');
    keyInp.type = 'text';
    keyInp.value = pair[0];
    keyInp.oninput = () => {
      if (!pushed) { pushUndo(); pushed = true; }
      pair[0] = keyInp.value;
      state.dirty = true;
      updateBytes();
    };
    keyInp.onchange = () => { pushed = false; };
    const valInp = document.createElement('input');
    valInp.type = 'number';
    valInp.value = pair[1];
    valInp.oninput = () => {
      if (!pushed) { pushUndo(); pushed = true; }
      pair[1] = +valInp.value;
      state.dirty = true;
      updateBytes();
    };
    valInp.onchange = () => { pushed = false; };
    const x = document.createElement('button');
    x.textContent = '✕';
    x.onclick = () => commit(() => { o.kvs.splice(i, 1); });
    for (const el of [keyInp, valInp, x]) {
      const td = document.createElement('td');
      td.append(el);
      tr.append(td);
    }
    table.append(tr);
  });
}
$('object-kv-add').onclick = () => {
  const o = selObject();
  if (o) commit(() => { o.kvs.push(['', 0]); });
};
$('object-src-btn').onclick = () => {
  if (!selObject()) return;
  pendingObjectSrc = true;
  setStatus('click a sprite in the palette to give this object a visual');
  rebuildPalette();
};
$('object-src-clear').onclick = () => {
  const o = selObject();
  if (o) commit(() => { o.k = -2; o.i = 0; });
};
// programmatic twin of a palette click ("k:i"), for tests and scripting
$('object-src-select').onchange = () => {
  const v = $('object-src-select').value;
  if (!v) return;
  $('object-src-select').value = '';
  const [k, i] = v.split(':').map(Number);
  armSource(k, i);
};

// --- toolbar ---
function syncToolbar() {
  for (const t of ['select', 'stamp', 'aabb', 'object', 'tile'])
    $('tool-' + t).classList.toggle('active', state.tool === t);
  $('arm-rate').value = state.arm.rate;
  $('arm-depth').value = state.arm.depth;
  $('arm-fx').checked = !!state.arm.fx;
  $('aabb-type').value = state.aabbType;
  $('tile-size').value = [4, 8, 16, 32].includes(state.tile) ? state.tile : '';
  $('tile-size-custom').value = state.tile;
  $('tile-origin-x').value = state.tileOrigin[0];
  $('tile-origin-y').value = state.tileOrigin[1];
  $('tile-type').value = state.tileType;
}
export function setTool(t) {
  state.tool = t;
  if (t !== 'stamp') setGhost(null);
  emit();
}
for (const t of ['select', 'stamp', 'aabb', 'object', 'tile']) $('tool-' + t).onclick = () => setTool(t);

// Changing the cell size or origin re-keys nothing — cells already painted
// keep their cx,cy and simply land somewhere else in world space — so it's
// refused outright while the layer isn't empty, rather than silently
// reinterpreting what's already painted.
function setTileGrid(patch) {
  if (state.tiles.size) { setStatus('clear the tile layer first'); return syncToolbar(); }
  Object.assign(state, patch);
  emit();
}
$('tile-size').onchange = () => setTileGrid({ tile: Math.max(1, $('tile-size').value | 0) });
$('tile-size-custom').onchange = () => setTileGrid({ tile: Math.max(1, $('tile-size-custom').value | 0) });
$('tile-origin-x').onchange = () => setTileGrid({
  tileOrigin: [(($('tile-origin-x').value | 0) % state.tile + state.tile) % state.tile, state.tileOrigin[1]],
});
$('tile-origin-y').onchange = () => setTileGrid({
  tileOrigin: [state.tileOrigin[0], (($('tile-origin-y').value | 0) % state.tile + state.tile) % state.tile],
});
$('tile-type').oninput = () => { state.tileType = Math.max(0, $('tile-type').value | 0); };
$('tile-absorb').onclick = () => commit(() => absorbBoxes());

$('arm-rate').oninput = () => {
  state.arm.rate = Math.max(0, Math.min(8, Math.round(+$('arm-rate').value * 100) / 100));
};
$('arm-depth').oninput = () => {
  state.arm.depth = Math.max(0, Math.min(255, $('arm-depth').value | 0));
};
$('arm-fx').onchange = () => { state.arm.fx = $('arm-fx').checked ? 1 : 0; };
$('aabb-type').oninput = () => { state.aabbType = Math.max(0, $('aabb-type').value | 0); };

$('zoom').onchange = () => {
  state.zoom = +$('zoom').value;
  rebuildView();
};
$('snap').onchange = () => { state.snap = +$('snap').value; blit(); };
const depthFilter = () => {
  state.d0 = Math.max(0, Math.min(256, $('d0').value | 0));
  state.d1 = Math.max(state.d0, Math.min(256, $('d1').value | 0));
  $('d1').value = state.d1;
  blit();
};
$('d0').oninput = depthFilter;
$('d1').oninput = depthFilter;
$('dim-others').onchange = () => { state.dimOthers = $('dim-others').checked; blit(); };
$('plane-only').onchange = () => { state.planeOnly = $('plane-only').checked; blit(); };
$('palette-search').oninput = rebuildPalette;
$('undo').onclick = undo;

/** Tab: hide the panels and show exactly one screen at the camera, rendered
 * with the real rates and none of the editor's overlays. */
export function toggleRuntimeView() {
  state.runtimeView = !state.runtimeView;
  for (const id of ['left', 'right', 'divider'])
    $(id).style.display = state.runtimeView ? 'none' : '';
  blit();
}

// --- new / save / load ---
async function refreshLists() {
  // one dead endpoint must not take down every picker — fall back to empty
  const names = url => fetch(url).then(r => r.json()).catch(() => []);
  const fill = async (id, label, url) => {
    const sel = $(id);
    sel.replaceChildren(new Option(label, ''));
    for (const n of await names(url)) sel.append(new Option(n, n));
  };
  await Promise.all([
    fill('load-select', 'load…', '/api/stages'),
    fill('sheet-select', 'sheet…', '/api/sheets'),
  ]);
}

export async function saveCurrentStage() {
  state.name = $('name').value.trim();
  const res = await fetch('/api/save-stage', {
    method: 'POST',
    body: JSON.stringify({
      name: state.name,
      sheets: state.sheets,
      stamps: flatStamps(),
      aabbs: flatAabbs(),
      objects: flatObjects(),
    }),
  });
  const body = await res.text();
  setStatus(res.ok ? `saved ${state.name}.js (${JSON.parse(body).bytes} B)` : `save failed: ${body}`);
  if (res.ok) {
    state.dirty = false;
    refreshLists();
  }
  return res.ok;
}
$('save').onclick = saveCurrentStage;

// Offer to save unsaved changes before an action that discards them. Never
// blocks the action itself — Cancel just proceeds without saving.
async function offerSave() {
  if (state.dirty && confirm(`save unsaved changes to "${state.name}" first?`))
    await saveCurrentStage();
}

$('new').onclick = async () => {
  await offerSave();
  Object.assign(state, {
    name: 'untitled', sheets: [], stamps: [], aabbs: [], objects: [],
    sel: null, multi: [], locked: new Set(), cam: [0, 0], dirty: false, tiles: new Map(),
  });
  clearUndo();
  $('name').value = state.name;
  bake();
  emit();
};
$('name').oninput = () => { state.name = $('name').value.trim(); };

$('load-select').onchange = async () => {
  const name = $('load-select').value;
  if (!name) return;
  $('load-select').value = '';
  await offerSave();
  try {
    await loadStage(name);
    setStatus(`loaded ${name}.js`);
  } catch (err) {
    setStatus(`load failed: ${err.message}`);
  }
};
$('sheet-select').onchange = async () => {
  const name = $('sheet-select').value;
  if (!name) return;
  $('sheet-select').value = '';
  await addSheet(name);
};

// --- thumbnail picker (adapted from the worldtool's openPicker) ---
export async function openPicker(mode) { // 'load' | 'sheet'
  await refreshLists();
  const api = { load: '/api/stages', sheet: '/api/sheets' }[mode];
  const names = await (await fetch(api)).json();
  const overlay = document.createElement('div');
  overlay.id = 'picker';
  const grid = document.createElement('div');
  grid.id = 'picker-grid';
  overlay.append(grid);
  const close = () => { overlay.remove(); window.removeEventListener('keydown', esc); };
  const esc = e => { if (e.key === 'Escape') close(); };
  window.addEventListener('keydown', esc);
  overlay.onclick = e => { if (e.target === overlay) close(); };
  for (const n of names) {
    const card = document.createElement('div');
    card.className = 'pick-card';
    const cap = document.createElement('div');
    cap.textContent = n;
    card.append(cap);
    card.onclick = () => {
      close();
      const sel = $(mode === 'load' ? 'load-select' : 'sheet-select');
      sel.value = n;
      sel.dispatchEvent(new Event('change'));
    };
    grid.append(card);
    // A sheet thumbnail is a real bake, so it fills in over a few frames
    // rather than appearing at once — the picture is raymarched, not stored.
    if (mode === 'sheet') {
      loadSheetData(n)
        .then(async s => {
          const art = ensureSheet(n, s);
          while (!art.done()) await new Promise(requestAnimationFrame);
          const c = sheetThumb(n);
          c.style.width = Math.min(160, Math.max(48, c.width)) + 'px';
          card.prepend(c);
        })
        .catch(() => { cap.textContent = n + ' (unreadable)'; });
    }
  }
  document.body.append(overlay);
}
$('load-btn').onclick = () => openPicker('load');
$('sheet-add-btn').onclick = () => openPicker('sheet');

// --- resizable sidebar ---
$('divider').onpointerdown = e => {
  const div = $('divider');
  div.setPointerCapture(e.pointerId);
  div.onpointermove = ev => {
    $('right').style.width = Math.max(220, window.innerWidth - ev.clientX) + 'px';
    rebuildView();
  };
  div.onpointerup = () => { div.onpointermove = null; };
};

let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(rebuildView, 150);
});

// --- render orchestration ---
export function render() {
  refresh();
  syncToolbar();
  rebuildSources();
  rebuildPalette();
  rebuildStampList();
  rebuildInspector();
  updateBytes();
}
onChange(render);

export function initUI() {
  $('name').value = state.name;
  $('zoom').value = state.zoom;
  $('snap').value = state.snap;
  $('d0').value = state.d0;
  $('d1').value = state.d1;
  $('dim-others').checked = state.dimOthers;
  $('plane-only').checked = state.planeOnly;
  $('sprite-snap').checked = state.spriteSnap;
  refreshLists();
  render();
}
$('sprite-snap').onchange = () => { state.spriteSnap = $('sprite-snap').checked; };
