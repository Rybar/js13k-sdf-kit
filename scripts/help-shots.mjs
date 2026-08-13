// Regenerates the screenshots in tools/soundbox/help/ that the Voxby manual
// (tools/soundbox/help.html) embeds. Shots of a UI that keeps changing need to be
// reproducible rather than hand-cropped once, so they are driven out of the real
// editor in headless Chrome.
//
//   node scripts/help-shots.mjs          (or: npm run help-shots)
//
// Boots its own drawtool server (which serves /soundbox/, see
// tools/drawtool/server.js) on HELP_SHOTS_PORT, default 8790 so a dev server on
// 8787 and the test runner on 8788 can both stay up, drives the real editor
// through headless Chrome with the same tests/cdp.mjs driver the suites use,
// and writes one PNG per figure. Needs `google-chrome` on PATH (or $CHROME),
// same as `npm test`.
//
// Each figure loads a real song from the built-in library rather than the blank
// startup song: an empty grid documents nothing. The overview figure injects
// numbered badges over the panels before capturing (help.html's numbered
// sections refer to them) -- that markup lives here, not in the editor.
import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launch } from '../tests/cdp.mjs';

const PORT = +(process.env.HELP_SHOTS_PORT || 8790);
const BASE = `http://localhost:${PORT}`;
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = ROOT + 'tools/soundbox/help/';

const sleep = ms => new Promise(r => setTimeout(r, ms));

const server = spawn('node', [ROOT + 'tools/drawtool/server.js'], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: 'ignore',
});
let up = false;
for (let i = 0; i < 50 && !up; i++) {
  await sleep(100);
  try { up = (await fetch(`${BASE}/api/drawings`)).ok; } catch {}
}
if (!up) {
  server.kill();
  console.error(`server did not come up on :${PORT}`);
  process.exit(1);
}

// Wide enough that the four instrument cards stay in one row and the pattern
// grid shows every channel -- screen.css's layout is responsive, and a
// screenshot of the cramped fallback would be documenting the wrong thing.
const b = await launch(BASE + '/soundbox/', { window: '1600,1000' });

const shots = [];
async function shot(name, sel) {
  const clip = sel && await b.evaluate(`(() => {
    const els = [...document.querySelectorAll(${JSON.stringify(sel)})];
    if (!els.length) return null;
    // CDP's clip is in page coordinates; getBoundingClientRect is relative to
    // the viewport. Those differ the moment anything has scrolled the document
    // -- tracker.js's scrollCursorIntoView() does, which is what cropped the
    // piano figure 45px too high until this was added.
    const rs = els.map(e => e.getBoundingClientRect());
    const x0 = Math.max(0, Math.floor(Math.min(...rs.map(r => r.left)) + scrollX) - 4);
    const y0 = Math.max(0, Math.floor(Math.min(...rs.map(r => r.top)) + scrollY) - 4);
    // Clamped to the page: a clip even a few pixels wider than the page (which
    // the padding above happily produced for a full-width panel) makes Chrome
    // refit the capture instead of cropping, and the figure comes back offset by
    // however tall the panels above it were.
    const pw = document.documentElement.scrollWidth, ph = document.documentElement.scrollHeight;
    return {
      x: x0, y: y0,
      width: Math.min(pw - x0, Math.ceil(Math.max(...rs.map(r => r.right)) + scrollX) + 4 - x0),
      height: Math.min(ph - y0, Math.ceil(Math.max(...rs.map(r => r.bottom)) + scrollY) + 4 - y0),
    };
  })()`);
  if (sel && !clip) throw new Error(`nothing matched ${sel} for ${name}`);
  await b.screenshot(OUT + name, clip || undefined);
  shots.push([name, statSync(OUT + name).size]);
}

const rect = sel => b.evaluate(`(() => {
  const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();
  return [r.x + r.width / 2, r.y + r.height / 2];
})()`);

try {
  for (let i = 0; i < 50; i++) {
    if (await b.evaluate(`!!window.soundbox`).catch(() => false)) break;
    await sleep(200);
  }
  if (!await b.evaluate(`!!window.soundbox`)) throw new Error('editor did not boot');

  // The startup gate covers everything until a real trusted click resumes the
  // shared audioContext (main.js's #audio-gate-start) -- capture it first,
  // since it's the first thing the manual's reader will have seen, then get it
  // out of the way of every other figure.
  await shot('startup-gate.png', '#audio-gate-panel');
  await b.click(...await rect('#audio-gate-start'));

  // A real multi-channel song, loaded the same way the open dialog does.
  await b.evaluate(`(async () => {
    const entry = window.soundbox.DEMO_SONGS.find(e => e.file === 'gamemusic.js');
    window.soundbox.loadSong(await window.soundbox.loadDemoSong(entry));
  })()`);
  await sleep(300);

  // Put the cursor and a selection somewhere legible, on a sequence row and
  // channel that actually have a pattern -- the note figures are no-ops on an
  // empty cell (tracker.js's focusedPatternNum check), so this is derived from
  // the song rather than hardcoded.
  // The busiest sequence row (most channels playing at once), and within it the
  // channel whose pattern has the most notes -- a figure of the tracker should
  // show a full arrangement, and which row that is depends on the song.
  const where = await b.evaluate(`(() => {
    const s = window.soundbox.state, song = s.song;
    const notesIn = (ch, row) => {
      const pn = song.channels[ch].seq[row];
      return pn ? song.channels[ch].pat[pn - 1].n.filter(n => n > 0).length : 0;
    };
    let best = null;
    for (let row = 0; row <= song.endPattern; row++) {
      const playing = song.channels.filter(c => c.seq[row]).length;
      if (playing && (!best || playing > best.playing)) best = { row, playing };
    }
    if (!best) return null;
    let ch = 0;
    for (let c = 1; c < song.numChannels; c++) if (notesIn(c, best.row) > notesIn(ch, best.row)) ch = c;
    s.selRow = best.row; s.selInstrument = ch; s.editMode = 'pattern';
    s.notify && s.notify();
    return { ...best, ch, patternLen: song.patternLen };
  })()`);
  if (!where) throw new Error('no sequence row with a pattern to point the figures at');
  await sleep(200);
  const patCell = sel => rect(`#pat-scroll .pat-col.focused ${sel}`);
  const rowA = 4, rowB = Math.min(11, where.patternLen - 1);
  await b.click(...await patCell(`td[data-col="0"][data-row="${rowA}"]:not(.trk-fx)`));
  // CDP carries modifiers as a bitmask, not DOM-style flags -- 8 is Shift, and
  // a `shiftKey: true` here would be silently ignored (tracker.js's shift+click
  // range-select would never fire, leaving the figure with a bare cursor).
  const shift = { modifiers: 8 };
  await b.press(...await patCell(`td[data-col="1"][data-row="${rowB}"]:not(.trk-fx)`), shift);
  await b.release(...await patCell(`td[data-col="1"][data-row="${rowB}"]:not(.trk-fx)`), shift);
  await sleep(200);

  // --- 1. the whole window, with numbered badges over each panel ---
  await b.evaluate(`(() => {
    const style = document.createElement('style');
    style.id = 'shot-badges';
    style.textContent = \`
      .shot-badge { position: fixed; z-index: 50; width: 22px; height: 22px; border-radius: 50%;
        background: var(--accent); color: var(--accent-text); font: 700 13px/22px system-ui, sans-serif;
        text-align: center; box-shadow: 0 0 0 2px var(--bg0), 0 2px 6px rgba(0,0,0,.6); }\`;
    document.head.appendChild(style);
    // Anchored just after each panel's own heading rather than over a corner:
    // the top-left corner *is* the heading, and every panel's top-right corner
    // has a control in it (About, the scope's mode button...).
    const at = (sel, n) => {
      // Measured off a Range over the heading's text, not the <h3> box: the
      // sequencer's and patterns' headings are plain blocks spanning the whole
      // panel, so an element rect would put their badges at the panel's far
      // right (one of them landed off-screen).
      const range = document.createRange();
      range.selectNodeContents(document.querySelector(sel + ' h3'));
      const r = range.getBoundingClientRect();
      const el = document.createElement('div');
      el.className = 'shot-badge';
      el.textContent = n;
      el.style.left = (r.right + 7) + 'px';
      el.style.top = (r.top + r.height / 2 - 11) + 'px';
      document.body.appendChild(el);
    };
    at('#top', 1);
    at('#sequencer-panel', 2);
    at('#patterns-panel', 3);
    at('#keyboard-panel', 4);
    at('#instrument-panel', 5);
    at('#scope-panel', 6);
  })()`);
  await shot('ui-overview.png');
  await b.evaluate(`(() => {
    document.getElementById('shot-badges').remove();
    document.querySelectorAll('.shot-badge').forEach(e => e.remove());
  })()`);

  // --- 2. the two tracker grids, with the selection made above ---
  await shot('tracker.png', '#tracks');

  // --- 3. the instrument panel ---
  await shot('instrument.png', '#instrument-panel');

  // --- 4. the piano, in scale mode so the key hints show the remapped rows
  // (that's the part of note entry a screenshot can actually explain) ---
  await b.evaluate(`(() => {
    const sel = document.getElementById('kb-scale');
    sel.value = '1'; sel.onchange();
  })()`);
  await sleep(200);
  await shot('keyboard.png', '#keyboard-panel');

  // --- 4b. the chord pads, with a flavor picked and a chord played so the
  // suggestion highlight is showing. Lo-fi because its pads carry sevenths and
  // ninths, which is what makes the point that a pad is a whole chord. ---
  await b.evaluate(`(() => {
    const f = document.getElementById('kb-flavor');
    f.value = '2'; f.onchange();
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit1', bubbles: true }));
  })()`);
  await sleep(200);
  await shot('chord-pads.png', '#keyboard-panel');

  // --- 4c. chord following. The chord just played on this channel is what the
  // melody keys get masked to, so pointing Follow at this very channel is the
  // shortest way to a figure that shows a real chord in the readout and the
  // second tint on the piano. ---
  await b.evaluate(`(() => {
    const f = document.getElementById('kb-follow');
    f.value = String(window.soundbox.state.selInstrument); f.onchange();
  })()`);
  await sleep(200);
  await shot('follow.png', '#keyboard-panel');
  await b.evaluate(`(() => {
    const f = document.getElementById('kb-follow'); f.value = '-1'; f.onchange();
    const v = document.getElementById('kb-flavor'); v.value = '0'; v.onchange();
  })()`);
  await sleep(150);

  // --- 5. the pattern grid's right-click menu (transpose + clipboard) ---
  const menuAt = await patCell('td[data-col="0"][data-row="6"]:not(.trk-fx)');
  await b.evaluate(`(() => {
    const el = document.querySelector('#pat-scroll .pat-col:nth-child(2) td[data-col="0"][data-row="6"]:not(.trk-fx)');
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true,
      clientX: ${Math.round(menuAt[0])}, clientY: ${Math.round(menuAt[1])} }));
  })()`);
  await sleep(200);
  await shot('context-menu.png', '.menu');
  // Dismissed on the overlay, which is where menu.js listens -- a mousedown on
  // `document` reaches no listener at all, and the menu used to stay open over
  // every figure after this one.
  await b.evaluate(`document.querySelector('.menu-overlay').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
  await sleep(200);
  if (await b.evaluate(`!!document.querySelector('.menu-overlay')`)) throw new Error('the context menu did not close');

  // --- 6. the scope, drawing a playing song. The buffer is synthesized before
  // playback starts (main.js's generateWave), so this waits for state.playing
  // rather than a fixed delay, then lets a few frames land. ---
  await b.evaluate(`document.getElementById('play-song').onclick()`);
  for (let i = 0; i < 100 && !await b.evaluate(`window.soundbox.state.playing`); i++) await sleep(100);
  // Well into the song rather than on the first frame: intros are usually one
  // sparse channel, which draws a near-flat line.
  await sleep(6000);
  await shot('scope.png', '#scope-panel');
  await b.evaluate(`document.getElementById('stop-song').onclick()`);

  // --- 7. the open dialog: the built-in library plus the import route ---
  await b.evaluate(`document.getElementById('open-song').onclick()`);
  await sleep(200);
  await shot('open-dialog.png', '#picker-panel');
  await b.evaluate(`document.getElementById('picker-cancel').onclick()`);
  await sleep(200);

  // --- 8. the piano roll view. Last, because switching the view mode is a
  // one-way trip for the rest of this script -- every figure above wants the
  // pattern grid. ---
  // Playback (figure 6) walked the sequencer cursor along with it, so selRow is
  // no longer the busy row picked at the top. The piano roll draws the patterns
  // at selRow, and it captured an empty grid until this put the row back.
  const rollAt = await b.evaluate(`(() => {
    const s = window.soundbox.state, song = s.song;
    s.selRow = ${where.row}; s.selInstrument = ${where.ch};
    s.notify && s.notify();
    const pn = song.channels[${where.ch}].seq[${where.row}];
    const e = window.soundbox.engine;
    const notes = pn
      ? song.channels[${where.ch}].pat[pn - 1].n.map(e.pitchOf).filter(n => n > e.NOTE_OFF)
      : [];
    if (!notes.length) return null;
    // The middle pitch of what this channel plays. The roll always opens at C4,
    // whatever the song is in, so a bass line sat well below the panel.
    const pitches = notes.map(n => n - window.soundbox.engine.NOTE_OFFSET).sort((a, b) => a - b);
    return { pitch: pitches[pitches.length >> 1], count: notes.length };
  })()`);
  if (!rollAt) throw new Error('the focused channel has no notes for the piano roll figures');
  await sleep(200);

  await b.evaluate(`(() => {
    const state = window.soundbox.state;
    state.pianoRoll.cursorRow = ${Math.floor(rowA / 2)};
    state.pianoRoll.cursorPitch = ${rollAt.pitch};
    const sel = document.getElementById('view-mode');
    sel.value = 'pianoroll'; sel.onchange();
  })()`);
  await sleep(800);

  // Scrolls the roll's own scroller to put `pitch` in the middle of it, then
  // repaints. Note height is the zoom slider's value, and the grid covers
  // octaves 1..8 top down (panels/pianoroll.js OCTAVE_RANGE).
  const rollTo = pitch => b.evaluate(`(() => {
    const sc = document.getElementById('pianoroll-scroll');
    const h = +document.getElementById('pianoroll-zoom').value;
    sc.scrollTop = (96 - 1 - (${pitch} - 12)) * h - sc.clientHeight / 2;
    window.soundbox.refreshPianoRoll();
  })()`);
  await rollTo(rollAt.pitch);
  await sleep(200);
  await shot('pianoroll.png', '#patterns-panel');

  // --- 9. the same view with a selection. The notes are read out of the
  // pattern rather than hardcoded, for the same reason the tracker figures
  // are: which rows carry notes depends on the song. ---
  const notesToSelect = await b.evaluate(`(() => {
    const state = window.soundbox.state;
    const pn = state.song.channels[state.selInstrument].seq[state.selRow];
    if (!pn) return [];
    const pattern = state.song.channels[state.selInstrument].pat[pn - 1];
    if (!pattern) return [];
    const notes = [], patternLen = state.song.patternLen;
    for (let col = 0; col < 4 && notes.length < 4; col++)
      for (let row = 0; row < patternLen && notes.length < 4; row++) {
        const pitch = window.soundbox.engine.pitchOf(pattern.n[row + col * patternLen]);
        if (pitch > window.soundbox.engine.NOTE_OFF) notes.push({ row, pitch: pitch - 87, col });
      }
    return notes;
  })()`);
  if (!notesToSelect.length) throw new Error('no notes found to select in the piano roll');
  await b.evaluate(`(() => {
    const state = window.soundbox.state;
    state.pianoRoll.selectedNotes = ${JSON.stringify(notesToSelect)};
    state.pianoRoll.cursorRow = ${notesToSelect[0].row};
    state.pianoRoll.cursorPitch = ${notesToSelect[0].pitch};
  })()`);
  await rollTo(notesToSelect[0].pitch);
  await sleep(200);
  await shot('pianoroll-selection.png', '#patterns-panel');

  if (b.consoleMsgs.length) {
    console.error('page logged:', b.consoleMsgs);
    process.exitCode = 1;
  }
} finally {
  await b.close();
  server.kill();
}

for (const [name, size] of shots) console.log(`${name}  ${(size / 1024).toFixed(1)} KB`);
