// Voxby tracker panel (tools/soundbox/panels/tracker.js):
// tools/soundbox/panels/tracker.js, rendered into #sequencer-panel/
// #patterns-panel. Drives real mousedown/keydown events dispatched through
// the window.soundbox hook's DOM (same technique test-instrument.mjs uses
// for sliders/buttons: call handlers via real events, assert on
// state.song) -- cdp.mjs has no keyboard-dispatch helper, so keydowns are
// synthesized in-page with `new KeyboardEvent(...)` and dispatched on
// document, exactly like a real keypress would bubble.
import { launch } from '../cdp.mjs';
import { BASE } from '../helpers.mjs';

let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'ok ' : 'FAIL'} ${name}`); };

const b = await launch(BASE + '/soundbox/');

// Dispatches a mousedown on the first element matching `sel`, bubbling up
// to tracker.js's delegated listeners (on the sequencer <table> and on
// #patterns-panel), exactly as a real click would.
const mousedownOn = sel =>
  b.evaluate(`document.querySelector(${JSON.stringify(sel)}).dispatchEvent(new MouseEvent('mousedown', {bubbles:true}))`);
const keydown = (code, opts = {}) =>
  b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:${JSON.stringify(code)}, bubbles:true, ...${JSON.stringify(opts)}}))`);
const keyup = (code, opts = {}) =>
  b.evaluate(`document.dispatchEvent(new KeyboardEvent('keyup', {code:${JSON.stringify(code)}, bubbles:true, ...${JSON.stringify(opts)}}))`);

try {
  for (let i = 0; i < 50; i++) {
    if (await b.evaluate(`!!window.soundbox`).catch(() => false)) break;
    await new Promise(r => setTimeout(r, 200));
  }
  check('booted', await b.evaluate(`!!window.soundbox`));

  // --- dismiss the startup audio-unlock gate with a real
  // trusted click -- resumes the shared audioContext (tools/soundbox/
  // audio.js) that both song playback and the jammer now play through, so
  // the playback section below no longer needs its *own* trusted click on
  // the Play button (a plain synthetic call is enough once the context is
  // already running). ---
  const gateBtn = await b.evaluate(`(() => { const r = document.getElementById('audio-gate-start').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  await b.click(...gateBtn);

  check('sequencer panel is no longer a .wip placeholder',
    await b.evaluate(`!document.getElementById('sequencer-panel').classList.contains('wip')`));
  check('patterns panel is no longer a .wip placeholder',
    await b.evaluate(`!document.getElementById('patterns-panel').classList.contains('wip')`));
  check('sequencer renders all MAX_CHANNELS columns',
    await b.evaluate(`document.querySelectorAll('#seq-thead th').length`) ===
    1 + await b.evaluate(`window.soundbox.engine.MAX_CHANNELS`));
  check('patterns panel renders all MAX_CHANNELS columns',
    await b.evaluate(`document.querySelectorAll('.pat-col').length`) ===
    await b.evaluate(`window.soundbox.engine.MAX_CHANNELS`));

  const song = expr => b.evaluate(`window.soundbox.state.song.${expr}`);

  // --- sequencer: click a cell, type a pattern number, verify state + focus ---
  await mousedownOn('#seq-tbody td[data-col="0"][data-row="5"]');
  check('clicking a sequencer cell enters sequence edit mode', await b.evaluate(`window.soundbox.state.editMode`) === 'sequence');
  check('clicking a sequencer cell moves selInstrument/selRow',
    await b.evaluate(`window.soundbox.state.selInstrument`) === 0 && await b.evaluate(`window.soundbox.state.selRow`) === 5);
  await keydown('Digit2'); // '2' -> pattern code 3
  check('typing a digit in sequence mode writes the pattern number', await song('channels[0].seq[5]') === 3);
  check('recalcSongRanges picked up the new endPattern', await song('endPattern') === 5);

  // --- sequencer: arrow nav + copy/paste ---
  await keydown('ArrowUp'); // back to row 4 (still ctrl-free single step)
  check('ArrowUp moves the sequencer row cursor', await b.evaluate(`window.soundbox.state.selRow`) === 4);
  await keydown('ArrowDown'); // back to row 5 (holds pattern 3)
  await b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:'KeyC', ctrlKey:true, bubbles:true}))`);
  await keydown('ArrowDown'); // row 6, empty
  await b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:'KeyV', ctrlKey:true, bubbles:true}))`);
  check('ctrl+C / ctrl+V copies a sequencer cell', await song('channels[0].seq[6]') === 3);

  // --- pattern grid: focused channel's note cell, keyboard note entry ---
  await keydown('Tab'); // sequence -> pattern
  check('Tab advances sequence -> pattern edit mode', await b.evaluate(`window.soundbox.state.editMode`) === 'pattern');
  await mousedownOn('#pat-scroll .pat-col:first-child td[data-col="0"][data-row="0"]');
  await keydown('KeyZ'); // first key of the piano-row mapping -> note offset 0
  await keyup('KeyZ'); // release it -- otherwise panels/keyboard.js's physical-key highlight never clears
  const octave = await b.evaluate(`window.soundbox.state.octave`);
  check('typing a piano key writes a note into the focused pattern',
    await song('channels[0].pat[2].n[0]') === octave * 12 + 87);
  await keydown('KeyS'); // note offset 1, typed without re-clicking
  await keyup('KeyS');
  check('note entry advances the pattern row cursor down by one (lands in row 1, not overwriting row 0)',
    await song('channels[0].pat[2].n[0]') === octave * 12 + 87 && await song('channels[0].pat[2].n[1]') === octave * 12 + 88);

  // --- the effect cell: selecting it routes *strip* slider writes into the
  // cell as well as into the live strip. There is no separate fx edit mode any
  // more -- an effect belongs to a voice column, so its Cmd and Val cells are
  // part of the pattern grid. Voice column 0's Cmd cell is grid column 3.
  //
  // A voice slider is deliberately not recorded: v2 snapshots a voice at
  // note-on, so a command that wrote one would change nothing while a note
  // sounded. That asymmetry is the point of the split, so both halves are
  // checked here. ---
  await mousedownOn('#pat-scroll .pat-col:first-child td[data-col="3"][data-row="0"]');
  check('clicking an effect cell stays in pattern edit mode',
    await b.evaluate(`window.soundbox.state.editMode`) === 'pattern');
  // song() prefixes `window.soundbox.state.song.`, so the inner lookup has to
  // name it in full rather than relying on that prefix reaching inside.
  const voiceOf0 = `instruments[window.soundbox.state.song.channels[0].ins]`;
  await b.evaluate(`(() => { const el = document.getElementById('osc1_vol'); el.value = 200; el.oninput(); })()`);
  check('a voice slider updates the channel\'s instrument in the pool',
    await song(`${voiceOf0}[1]`) === 200); // OSC1_VOL index 1
  check('a voice slider is not recorded into the effect cell',
    await song('channels[0].pat[2].e[0]') === 0);

  await b.evaluate(`(() => { const el = document.getElementById('fx_drive'); el.value = 96; el.oninput(); })()`);
  const PARAM = await b.evaluate(`window.soundbox.engine.PARAM`);
  const driveIdx = await b.evaluate(`window.soundbox.engine.FX_DRIVE`);
  check('a strip slider updates the channel strip', await song('channels[0].fx[8]') === 96);
  check('a strip slider records a PARAM command into the effect cell',
    await song('channels[0].pat[2].e[0]') === PARAM + driveIdx);
  check('a strip slider records its value beside the command',
    await song('channels[0].pat[2].e[1]') === 96);
  // Clear it again: later checks in this suite play this pattern, and a drive
  // command left on row 0 would change what they hear.
  await keydown('Delete');

  // --- delete clears a sequencer cell ---
  await mousedownOn('#seq-tbody td[data-col="0"][data-row="6"]');
  await keydown('Delete');
  check('Delete clears a sequencer cell', await song('channels[0].seq[6]') === 0);

  // --- BPM / rows-per-pattern controls ---
  await b.evaluate(`(() => { const el = document.getElementById('song-bpm'); el.value = 140; el.oninput(); })()`);
  const rowLen = await song('rowLen');
  check('BPM field updates song.rowLen', rowLen === await b.evaluate(`window.soundbox.engine.calcSamplesPerRow(140)`));
  await b.evaluate(`(() => { const el = document.getElementById('song-rpp'); el.value = 16; el.onchange(); })()`);
  check('Rows field updates song.patternLen', await song('patternLen') === 16);
  check('Rows field preserves earlier note data within the new length',
    await song('channels[0].pat[2].n[0]') === octave * 12 + 87);

  // --- the beat highlight interval was a hardcoded `row % 4`
  // in both renderers; it's now a control, since a 3/4 or 6/8 loop wants 3
  // or 6. A UI preference rather than song data (see state.js), so it
  // persists to localStorage and doesn't touch the song. ---
  const beatRowsIn = sel => b.evaluate(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((tr, i) => tr.classList.contains('beat') ? i : -1).filter(i => i >= 0).slice(0, 5)`);
  check('the beat highlight defaults to every 4th row',
    JSON.stringify(await beatRowsIn('.pat-col:first-child tbody tr')) === JSON.stringify([0, 4, 8, 12]));
  await b.evaluate(`(() => { const el = document.getElementById('song-beat'); el.value = 3; el.oninput(); })()`);
  check('the Beat field re-spaces the pattern grid highlight',
    JSON.stringify(await beatRowsIn('.pat-col:first-child tbody tr')) === JSON.stringify([0, 3, 6, 9, 12]));
  check('the Beat field re-spaces the sequencer highlight too',
    JSON.stringify(await beatRowsIn('#seq-tbody tr')) === JSON.stringify([0, 3, 6, 9, 12]));
  check('the beat interval persists as a preference, not into the song',
    JSON.parse(await b.evaluate(`localStorage.getItem('soundbox-prefs')`)).beatRows === 3 &&
    await b.evaluate(`JSON.stringify(window.soundbox.state.song).includes('beatRows')`) === false);
  await b.evaluate(`(() => { const el = document.getElementById('song-beat'); el.value = 4; el.oninput(); })()`);

  // --- playback row-following (panels/tracker.js's
  // updateFollower): rowLen is now BPM 140's (~4725 samples/row, ~0.107s),
  // patternLen 16 rows -- plenty fast for the pattern-view row highlight to
  // visibly move within a couple hundred ms of play starting. The
  // moved playback onto the shared audioContext, already resumed above by
  // the gate's trusted click, so starting playback itself no longer needs
  // its own trusted gesture -- a plain synthetic onclick() is enough.
  // Channel 0's note-bearing pattern (c[2]) is only sequenced at rows 5/6
  // above -- ~8.5s into playback at this tempo, too slow for a test. Also
  // sequence it at row 0 so the playback-highlight check below
  // has something to catch within the poll window.
  await b.evaluate(`window.soundbox.state.song.channels[0].seq[0] = 3`);
  // Switch the scope to spectrometer mode before playing so this
  // real playback run exercises drawSpectrometer's DFT path too, not just
  // the default oscilloscope -- a throw in either would show up in the
  // console check at the end of this suite.
  await b.evaluate(`document.getElementById('scope-toggle').onclick()`);
  await b.evaluate(`document.getElementById('play-song').onclick()`);
  const curFollowRow = () => b.evaluate(`(() => {
    const tr = document.querySelector('.pat-col:first-child tr.curRow');
    const td = tr && tr.querySelector('[data-row]');
    return td ? +td.dataset.row : -1;
  })()`);
  // Playback also lights up the on-screen keyboard key(s) for
  // whatever channel(s) are currently sounding (tracker.js's
  // channelActiveNote -> state.highlightNotes -> panels/keyboard.js). The
  // default instrument's envelope floors at 10000 samples (~0.23s) even at
  // its shortest, so a triggered note stays "active" long enough to catch
  // in this same poll loop.
  const anyKeyLit = () => b.evaluate(`!!document.querySelector('.kb-white.active, .kb-black.active')`);
  let played = false, moved = false, litKey = false;
  for (let i = 0; i < 50 && !(played && moved && litKey); i++) {
    await new Promise(r => setTimeout(r, 100));
    played = played || await b.evaluate(`window.soundbox.state.playing`);
    if (played && (await curFollowRow()) > 0) moved = true;
    if (played && (await anyKeyLit())) litKey = true;
  }
  check('play starts playback', played);
  check('playback advances the pattern-view row-follow highlight', moved);
  check('playback lights up an on-screen keyboard key', litKey);
  await b.evaluate(`document.getElementById('stop-song').onclick()`);
  check('stop clears state.playing', await b.evaluate(`window.soundbox.state.playing`) === false);
  check('stop clears any playback key highlight', await anyKeyLit() === false);

  // --- Enter in a note/fx column inserts an empty row, pushing
  // the current row and everything below it down. patternLen is 16 here
  // (Rows field test above), channel 0's focused pattern is channels[0].pat[2]
  // (pattern number 3, per channels[0].seq[0] = 3 set above). Seed distinct
  // values at rows 0/1/2/15 so a shift is unambiguous: row0 stays put (above
  // the insert point), row1's old value should land in row2, row2's old
  // value should land in row3, and row15's old value should be the one that
  // falls off the fixed-length pattern's end. Also seeds an FX cell at row2
  // to confirm insertRowAtCursor shifts the fx column (col.f) too, not just
  // notes. ---
  await b.evaluate(`(() => {
    const col = window.soundbox.state.song.channels[0].pat[2];
    const len = window.soundbox.state.song.patternLen;
    col.n[2] = 55;             // row2 note sentinel
    col.n[14] = 0;             // row14 note: known-empty, becomes row15's new value
    col.n[15] = 77;            // row15 note sentinel -- should be dropped by the insert
    // row2's effect command, in voice column 0: e is stride 2 per note slot.
    col.e[2 * 2] = 5;
  })()`);
  await mousedownOn('#seq-tbody td[data-col="0"][data-row="0"]'); // selRow=0 holds pattern 3
  await keydown('Tab'); // sequence -> pattern
  await mousedownOn('#pat-scroll .pat-col:first-child td[data-col="0"][data-row="1"]');
  await keydown('Enter');
  check('Enter clears the row it was pressed on', await song('channels[0].pat[2].n[1]') === 0);
  check('Enter shifts the row below down into row2 (was row1\'s note)',
    await song('channels[0].pat[2].n[2]') === octave * 12 + 88);
  check('Enter shifts row2\'s old note down into row3', await song('channels[0].pat[2].n[3]') === 55);
  check('Enter does not touch rows above the cursor', await song('channels[0].pat[2].n[0]') === octave * 12 + 87);
  check('Enter drops the pattern\'s last row off the end (sentinel gone)', await song('channels[0].pat[2].n[15]') === 0);
  check('Enter shifts the effect cells the same way as notes',
    await song('channels[0].pat[2].e[3 * 2]') === 5 && await song('channels[0].pat[2].e[2 * 2]') === 0);

  // --- Space and the "play selected" button play the same thing, and both
  // start somewhere other than song row 0. Two cases: one sequence row (via the
  // button) and a sequence-editor block (editMode 'sequence', via the physical
  // Space key). Both are regressions on panels/tracker.js's followRow0 offset:
  // player-worker.js's generated buffer starts at the range's firstRow, not song
  // row 0, so state.selRow must stay pinned inside [firstRow,lastRow] throughout
  // playback rather than drifting from row 0 like a full-song play would.
  // What decides the range is test-playrange.mjs's business. ---
  await b.evaluate(`window.soundbox.state.song.channels[0].seq[7] = 3`); // an isolated row, away from p[0]
  await mousedownOn('#seq-tbody td[data-col="0"][data-row="7"]');
  await keydown('Tab'); // sequence -> pattern: getPlayRange() now plays row 7
  await b.evaluate(`document.getElementById('play-selected').onclick()`);
  let soloPlayed = false, soloMoved = false, soloPinned = true;
  let prevSoloRow = -1;
  for (let i = 0; i < 40 && !(soloPlayed && soloMoved); i++) {
    await new Promise(r => setTimeout(r, 50));
    soloPlayed = soloPlayed || await b.evaluate(`window.soundbox.state.playing`);
    if (!soloPlayed) continue;
    const selRow = await b.evaluate(`window.soundbox.state.selRow`);
    if (selRow !== 7) soloPinned = false;
    const followRow = await curFollowRow();
    if (followRow > prevSoloRow) { soloMoved = true; prevSoloRow = followRow; }
  }
  check('play-selected starts playback', soloPlayed);
  check('one-row play (pattern edit mode) still advances the row-follow highlight', soloMoved);
  check('one-row play keeps state.selRow pinned to that sequence row (firstRow offset)', soloPinned);
  await b.evaluate(`document.getElementById('stop-song').onclick()`);

  await b.evaluate(`(() => {
    window.soundbox.state.song.channels[0].seq[8] = 3;
    window.soundbox.state.song.channels[0].seq[9] = 3;
  })()`);
  await mousedownOn('#seq-tbody td[data-col="0"][data-row="8"]'); // editMode -> sequence, selection collapses to row 8
  await keydown('ArrowDown', { shiftKey: true }); // extend the sequence selection to rows 8-9
  await keydown('Space'); // same as clicking #play-selected, per the physical key
  let rangePlayed = false, rangePinned = true;
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 40));
    rangePlayed = rangePlayed || await b.evaluate(`window.soundbox.state.playing`);
    if (!rangePlayed) continue;
    const selRow = await b.evaluate(`window.soundbox.state.selRow`);
    if (selRow < 8 || selRow > 9) rangePinned = false;
  }
  check('Space starts playback of the sequence editor\'s selection', rangePlayed);
  check('Space-triggered range play keeps state.selRow within the selected rows', rangePinned);
  await keydown('Space'); // Space while playing stops, same as Stop
  check('Space while playing stops playback', await b.evaluate(`window.soundbox.state.playing`) === false);

  // --- arrowing the cursor below the fold scrolls the pattern
  // panel to keep it visible. Two bugs in one: render() replaces each grid's
  // innerHTML wholesale, which reset the scroller to the top on every
  // render, and nothing scrolled the cursor into view afterwards -- so the
  // cursor could walk off-screen and the grid would snap back to row 0 on
  // the next unrelated edit. Needs a pattern longer than the panel is tall,
  // hence the 64 rows here. ---
  await b.evaluate(`(() => { const el = document.getElementById('song-rpp'); el.value = 64; el.onchange(); })()`);
  await mousedownOn('#pat-scroll .pat-col:first-child td[data-col="0"][data-row="0"]');
  // #pat-scroll, not #patterns-panel: the scroller is inside the
  // panel so the PATTERNS heading and the per-column Ch/Pat headers could stay
  // put while the rows scroll under them.
  const patScrollTop = () => b.evaluate(`document.getElementById('pat-scroll').scrollTop`);
  check('the pattern panel starts at the top', await patScrollTop() === 0);
  for (let i = 0; i < 40; i++) await keydown('ArrowDown');
  check(`arrowing past the visible rows scrolls the pattern panel (scrollTop ${await patScrollTop()})`,
    await patScrollTop() > 0);
  check('the cursor cell is actually inside the panel viewport', await b.evaluate(`(() => {
    const td = document.querySelector('.pat-col.focused td.cursor');
    if (!td) return false;
    const c = td.getBoundingClientRect(), p = document.getElementById('pat-scroll').getBoundingClientRect();
    return c.top >= p.top - 1 && c.bottom <= p.bottom + 1;
  })()`) === true);

  console.log('console:', b.consoleMsgs.length ? b.consoleMsgs : '(clean)');
  if (b.consoleMsgs.length) fail++;
} finally {
  await b.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
