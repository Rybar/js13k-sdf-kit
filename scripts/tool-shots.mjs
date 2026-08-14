// Regenerates the figures in tools/sdftool/README.md and
// tools/stagetool/README.md, out of the real editors in headless Chrome.
//
//   node scripts/tool-shots.mjs            (or: npm run tool-shots)
//   node scripts/tool-shots.mjs sdf        only the sdftool figures
//   node scripts/tool-shots.mjs stage      only the stagetool figures
//
// Writes tools/<tool>/shots/*.png. Needs `google-chrome` on PATH (or $CHROME),
// same as `npm test`. Boots its own tools server on TOOL_SHOTS_PORT (default
// 8791), so a dev server on 8787, the test runner on 8788 and help-shots on
// 8790 can all stay up.
//
// EVERY SCENE IS BUILT FROM THE REPO'S OWN ASSETS — creature, mossyrock01,
// props.js, hero.js, stages/test.js — and never from a fixture written for the
// picture. A figure of a model nobody ships documents nothing, and an asset
// that changes should change its figure on the next run.
//
// THE SDFTOOL FIGURES ARE FORCED ONTO THE CPU RENDERER. It is the authority —
// what the game bakes with — and the GPU back end agrees only to within a
// dither step. Headless Chrome has a (SwiftShader) GPU, so without this the
// documentation would show pixels no game produces.
import { launch } from '../tests/cdp.mjs';
import { ROOT, sleep, startServer, shotter, waitFor, rectOf, report }
  from './shotkit.mjs';

const PORT = +(process.env.TOOL_SHOTS_PORT || 8791);
const only = process.argv[2];
const { base, stop } = await startServer(PORT);
const all = [];

try {
  if (!only || only === 'sdf') all.push(...await sdfShots());
  if (!only || only === 'stage') all.push(...await stageShots());
} finally {
  stop();
}
report(all);

//==============================================================================
// sdftool
//==============================================================================
async function sdfShots() {
  const b = await launch(base + '/sdf', { window: '1440,1120' });
  const { shot, shots } = shotter(b, ROOT + 'tools/sdftool/shots/');
  // The right panel is the tallest column and it scrolls. A window short
  // enough to scroll it crops the inspector out of every figure that includes
  // it, so the figures are taken tall and the panels are never scrolled.
  try {
    await waitFor(b, 'window.sdftool && window.sdftool.ready', 'the sdftool to boot');
    await b.evaluate(`(() => { sdftool.canvas.view.gpu = false; sdftool.canvas.restart(); })()`);

    // Every hint is folded by default and remembers its state per browser
    // profile. The profile is fresh, so this only states the default the
    // figures should show.
    await b.evaluate(`document.querySelectorAll('details.help').forEach(d => d.open = false)`);

    // --- the model tab, on the model the format's own comments describe ---
    await loadFile(b, '#files', 'creature');
    await selectPart(b, 3);                       // an arm: a capsule, off-centre
    await settle(b);
    await shot('overview.png');

    // --- the widget, in its two most-used modes ---
    await shot('widget-move.png', '#stage');
    await b.evaluate(`document.getElementById('mode-scale').onclick()`);
    await settle(b);
    // Shape mode over a CAPSULE draws the cage and its two end rings, which is
    // the case the README spends the most words on.
    await shot('widget-shape.png', '#stage');
    await b.evaluate(`document.getElementById('mode-move').onclick()`);

    // --- symmetry: the fold, and the dashed plane that says where it is ---
    // Set on a part of the shipped creature rather than on a model authored
    // for the figure. Nothing is saved, so the file on disk is untouched.
    await b.evaluate(`(() => { sdftool.setFlag(3, sdftool.MIRROR, true);
      sdftool.canvas.restart(); sdftool.emit(); })()`);
    await settle(b);
    await shot('mirror.png', '#stage, #right');
    await b.evaluate(`(() => { sdftool.setFlag(3, sdftool.MIRROR, false);
      sdftool.canvas.restart(); sdftool.emit(); })()`);

    // --- a scatter: two rows in the file, a mass in the render ---
    await loadFile(b, '#files', 'mossyrock01');
    await selectPart(b, 1);                       // the header, so its spread box draws
    await settle(b);
    await shot('scatter.png', '#stage, #right');

    // --- the lights, with both suns out ---
    await loadFile(b, '#files', 'creature');
    await selectPart(b, 1);
    await b.evaluate(`document.getElementById('mode-lights').onclick()`);
    await settle(b);
    await shot('lights.png', '#stage');
    await b.evaluate(`document.getElementById('mode-lights').onclick()`);

    // --- the sheet tab, packed, before anything is fitted ---
    await b.evaluate(`sdftool.setMode('sheet')`);
    await sleep(300);
    await loadFile(b, '#sfiles', 'props');
    await waitFor(b, 'sdftool.sheetui.done()', 'the sheet to bake');
    await b.evaluate(`(() => { sdftool.sheetui.select ? sdftool.sheetui.select(0) : 0; })()`)
      .catch(() => {});
    await sleep(200);
    await shot('sheet.png');
    await shot('sheet-square.png', '#sheetstage');

    // --- and after `fit all`: the same eleven sprites cropped to their art.
    // THE ZOOM IS DELIBERATELY NOT REFITTED between these two. The figures are
    // the argument for fit — 24.5% less sheet — and a picture rescaled to fill
    // its pane would hide exactly the thing being measured. ---
    await b.evaluate(`document.getElementById('sfitall').onclick()`);
    await waitFor(b, 'sdftool.sheetui.done()', 'the fitted sheet to bake');
    await sleep(200);
    await shot('sheet-fit.png', '#sheetstage');

    // --- the anim tab: one model posed over time ---
    // BOXWIGGLE FOR THE WHOLE-WINDOW FIGURE, not hero. The pose preview is
    // square whatever the clip's frame is, so a clip that has been through
    // `fit clip` — hero is 23x40 — renders with its top and bottom outside the
    // preview. That is the tool's own quirk and not something a first figure
    // of the tab should be teaching.
    await b.evaluate(`sdftool.setMode('anim')`);
    await sleep(400);
    await loadFile(b, '#afiles', 'boxwiggle');
    await waitFor(b, 'sdftool.clipui.baked()', 'the clip to bake');
    // A frame off the extremes: frame 0 is the rest pose, and a figure of an
    // animation should not look like a static one.
    await b.evaluate(`sdftool.clipui.goTo(2)`);
    // The filmstrip and the transport take height off the pane the picture
    // shares with them, so the model tab's zoom overflows it. `f`, in effect.
    await b.evaluate(`sdftool.canvas.viewport.fit()`);
    await settle(b);
    await shot('anim.png');

    // --- the filmstrip and the rig, on the walk clip the repo ships. The
    // strip cells are the SHIPPED bake at its real size, so a fitted clip is
    // exactly right here. ---
    await loadFile(b, '#afiles', 'hero');
    await waitFor(b, 'sdftool.clipui.baked()', 'the walk clip to bake');
    await b.evaluate(`sdftool.clipui.goTo(2)`);
    await settle(b);
    await shot('filmstrip.png', '#transport, #astrip');
    // The panel's own block, not the whole column: `#right` is as tall as the
    // window and the crop would be mostly empty.
    await shot('rig.png', '#right .anim-only');

    if (b.consoleMsgs.length) console.error('sdftool page logged:', b.consoleMsgs);
    return shots;
  } finally {
    await b.close();
  }
}

/** Click the row named `name` in one of the tool's file lists. */
async function loadFile(b, list, name) {
  await waitFor(b, `document.querySelectorAll('${list} .file-row').length`,
    `the file list ${list}`, 20000);
  const found = await b.evaluate(`(() => {
    const row = [...document.querySelectorAll('${list} .file-row')]
      .find(d => d.dataset.name === ${JSON.stringify(name)});
    if (!row) return false;
    row.click();
    return true;
  })()`);
  if (!found) throw new Error(`no file named ${name} in ${list}`);
  await sleep(500);
}

function selectPart(b, i) {
  return b.evaluate(`(() => { sdftool.selectOnly(${i}); sdftool.emit();
    sdftool.canvas.restart(); })()`);
}

/**
 * Wait for a finished FULL-RESOLUTION frame.
 *
 * Two things can put a coarse or partial picture in a screenshot. The renderer
 * accumulates and gets 8 ms of each rAF, so a capture on the next tick catches
 * the top fifth of the image; and while changes are still arriving the tool
 * shows a 48x48 draft, which lands in a figure as chunky pixels the game never
 * bakes. `canvas.settle()` ends the stream — it is what a pointer release
 * does — and `view.settled()` is the tool's own hook for "a full frame is up".
 */
async function settle(b) {
  await b.evaluate(`sdftool.canvas.settle()`);
  await waitFor(b, 'sdftool.canvas.view.settled() && !sdftool.canvas.view.drafting()',
    'a finished full-resolution render', 60000);
  await sleep(150);                    // one paint, so the canvas holds it
}

//==============================================================================
// stagetool
//==============================================================================
async function stageShots() {
  const b = await launch(base + '/stage', { window: '1500,1120' });
  const { shot, shots } = shotter(b, ROOT + 'tools/stagetool/shots/');
  try {
    await waitFor(b, 'window.stagetool && window.stagetool.ready', 'the stagetool to boot');
    await b.evaluate(`stagetool.ui.loadStage('test')`);
    // Sheets bake by raymarching, so this is seconds rather than a frame. The
    // editor never waits on a bake; a figure has to.
    await waitFor(b, 'stagetool.bake.baking() === false && stagetool.state.sheets.length',
      'the stage sheets to bake');
    await sleep(600);
    await shot('overview.png');

    // --- the right column: sheets, the sprite palette cut from the real bake,
    // and the stamp list ---
    await shot('panels.png', '#right');

    // --- a selected stamp: handles on the canvas, numbers in the inspector ---
    // The topmost stamp of the gameplay plane rather than a fixed index: a
    // re-authored stage must not silently move the figure onto a backdrop.
    const picked = await b.evaluate(`(() => {
      const ix = stagetool.state.stamps.findIndex(s => s.rate === 1 && s.depth >= 100);
      if (ix < 0) return false;
      stagetool.state.sel = { kind: 'stamp', ix };
      stagetool.emit();
      return true;
    })()`);
    if (!picked) throw new Error('the stage has no gameplay-plane stamp to select');
    await sleep(400);
    await shot('select.png', '#center, #right');

    // --- an object: a sprite, a position, and free KV pairs the tool has no
    // opinion about ---
    const hasObject = await b.evaluate(`(() => {
      if (!stagetool.state.objects.length) return false;
      stagetool.state.sel = { kind: 'object', ix: 0 };
      stagetool.emit();
      return true;
    })()`);
    if (!hasObject) throw new Error('the stage has no object to select');
    await sleep(400);
    await shot('object.png', '#right');

    // --- the depth window, which is how a parallaxed world becomes legible ---
    // `input`, not `change`: the field's handler is `oninput` (ui.js), so a
    // change event sets the value and filters nothing — which is a figure of
    // the unfiltered stage with a misleading number in the panel.
    await b.evaluate(`(() => {
      stagetool.state.sel = null;
      const d1 = document.getElementById('d1');
      d1.value = '50';
      d1.dispatchEvent(new Event('input'));
    })()`);
    await sleep(400);
    await shot('depth.png', '#left, #center');
    await b.evaluate(`(() => {
      const d1 = document.getElementById('d1');
      d1.value = '256';
      d1.dispatchEvent(new Event('input'));
    })()`);

    // --- the tile tool, last: painting bakes real AABBs into the document,
    // and every figure above wants the stage as it was authored ---
    await b.evaluate(`stagetool.ui.setTool('tile')`);
    await sleep(200);
    const c = await rectOf(b, '#display');
    // A Shift-drag fills a rectangle of cells, painted along the stage's own
    // ground: collision under art that already reads as ground is what the
    // tool is for.
    const shift = { modifiers: 8 };
    await b.press(c.x + c.w * 0.31, c.y + c.h * 0.545, shift);
    await b.move(c.x + c.w * 0.72, c.y + c.h * 0.60, shift);
    await b.release(c.x + c.w * 0.72, c.y + c.h * 0.60, shift);
    await sleep(600);
    const painted = await b.evaluate(`stagetool.state.tiles.size`);
    if (!painted) throw new Error('the tile drag painted no cells');
    await shot('tiles.png', '#left, #center');

    if (b.consoleMsgs.length) console.error('stagetool page logged:', b.consoleMsgs);
    return shots;
  } finally {
    await b.close();
  }
}
