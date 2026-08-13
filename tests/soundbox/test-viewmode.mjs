// Which grid owns the keyboard, per view. The tracker
// (panels/tracker.js) and the piano roll (panels/pianoroll.js) both listen for
// keydown on document, so without a view guard one arrow key moved both
// cursors, and a sticky 'sequence' edit mode wrote pattern numbers into
// sequencer cells while the piano roll was on screen.
//
// The rules under test:
//   tracker view    -- the tracker owns every key; Escape leaves the sequencer
//                      for the pattern grid, and a channel with no pattern
//                      still takes the cursor (the mouse route back out).
//   piano roll view -- ownership follows editMode, the same rule tracker view
//                      already uses ("which grid has the cursor decides what
//                      typing does"): editMode 'sequence' (set only by
//                      clicking a sequencer cell) hands the keyboard to the
//                      sequencer -- typing a pattern number there works in
//                      piano-roll view exactly as it does in tracker view --
//                      and the piano roll owns everything else. Clicking into
//                      the piano-roll canvas claims editMode back, so a note
//                      key after that goes to the grid you just clicked, not
//                      wherever the sequencer was last left.
//
// Same technique as test-tracker.mjs: real MouseEvent/KeyboardEvent objects
// dispatched in-page, assertions on window.soundbox.state.
import { launch } from '../cdp.mjs';
import { BASE } from '../helpers.mjs';

let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'ok ' : 'FAIL'} ${name}`); };

const b = await launch(BASE + '/soundbox/');

const mousedownOn = sel =>
  b.evaluate(`document.querySelector(${JSON.stringify(sel)}).dispatchEvent(new MouseEvent('mousedown', {bubbles:true, button:0}))`);
const keydown = (code, opts = {}) =>
  b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:${JSON.stringify(code)}, bubbles:true, ...${JSON.stringify(opts)}}))`);
const keyup = (code, opts = {}) =>
  b.evaluate(`document.dispatchEvent(new KeyboardEvent('keyup', {code:${JSON.stringify(code)}, bubbles:true, ...${JSON.stringify(opts)}}))`);
const st = k => b.evaluate(`window.soundbox.state.${k}`);
const seqOf = ch => b.evaluate(`JSON.stringify(window.soundbox.state.song.channels[${ch}].seq)`);

try {
  for (let i = 0; i < 50; i++) {
    if (await b.evaluate(`!!window.soundbox`).catch(() => false)) break;
    await new Promise(r => setTimeout(r, 200));
  }
  check('booted', await b.evaluate(`!!window.soundbox`));

  const gateBtn = await b.evaluate(`(() => { const r = document.getElementById('audio-gate-start').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  await b.click(...gateBtn);

  // --- tracker view: getting the keyboard out of the sequencer ---
  // The startup song has no patterns assigned anywhere, which is exactly the
  // state in which clicking a pattern cell used to be refused.
  await mousedownOn('#seq-tbody td[data-col="0"][data-row="3"]');
  check('clicking a sequencer cell enters sequence edit mode', await st('editMode') === 'sequence');

  await mousedownOn('.pat-col.no-pattern td[data-channel="1"][data-col="5"][data-row="4"]');
  check('clicking a pattern cell on a channel with no pattern still takes the cursor',
    await st('editMode') === 'pattern');
  check('...and focuses that channel', await st('selInstrument') === 1);

  await keydown('ArrowDown');
  check('arrows then move the pattern cursor, leaving the sequence row alone',
    await st('selRow') === 3);

  await mousedownOn('#seq-tbody td[data-col="0"][data-row="3"]');
  check('back in the sequencer', await st('editMode') === 'sequence');
  await keydown('Escape');
  check('Escape leaves the sequencer for the pattern grid', await st('editMode') === 'pattern');

  // --- piano roll view: the tracker gives up the keyboard ---
  await b.evaluate(`(() => { const s = document.getElementById('view-mode'); s.value = 'pianoroll'; s.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  for (let i = 0; i < 25 && !(await b.evaluate(`!!document.getElementById('pianoroll-canvas')`)); i++) {
    await new Promise(r => setTimeout(r, 100));
  }
  check('piano roll is on screen', await b.evaluate(`!!document.getElementById('pianoroll-canvas')`));
  check('the pattern grid is gone', await b.evaluate(`!document.getElementById('pat-scroll')`));

  const row0 = await st('selRow'), inst0 = await st('selInstrument');
  const pitch0 = await st('pianoRoll.cursorPitch'), prRow0 = await st('pianoRoll.cursorRow');
  await keydown('ArrowDown');
  check('ArrowDown moves the piano roll cursor', await st('pianoRoll.cursorPitch') === pitch0 - 1);
  check('...and not the tracker cursor', await st('selRow') === row0);
  await keydown('ArrowRight');
  check('ArrowRight moves the piano roll cursor', await st('pianoRoll.cursorRow') === prRow0 + 1);
  check('...and not the tracker channel', await st('selInstrument') === inst0);

  // The sequencer is a mouse target here too, and picks which sequence row and
  // channel the piano roll edits -- same as before.
  await mousedownOn('#seq-tbody td[data-col="1"][data-row="2"]');
  check('clicking the sequencer still selects the row', await st('selRow') === 2);
  check('clicking the sequencer still selects the channel', await st('selInstrument') === 1);
  check('clicking the sequencer gives it editMode', await st('editMode') === 'sequence');

  // With the sequencer holding the cursor, typing into it works exactly as it
  // does in tracker view: a digit assigns a pattern, arrows move the seq
  // cursor, and neither one reaches the piano roll's own cursor underneath.
  const prPitchBefore = await st('pianoRoll.cursorPitch'), prRowBefore = await st('pianoRoll.cursorRow');
  await keydown('Digit4'); // '4' -> pattern code 5
  check('a digit assigns a pattern number into the sequencer', await b.evaluate(`window.soundbox.state.song.channels[1].seq[2]`) === 5);
  check('...and does not move the piano roll cursor', await st('pianoRoll.cursorPitch') === prPitchBefore);
  await keydown('ArrowDown');
  check('arrows move the sequencer cursor', await st('selRow') === 3);
  check('...and still leave the piano roll cursor alone', await st('pianoRoll.cursorRow') === prRowBefore);
  check('editMode stays sequence while navigating it', await st('editMode') === 'sequence');

  // Escape hands the keyboard back to the piano roll, the same way it hands
  // the tracker's own pattern grid back in tracker view.
  await keydown('Escape');
  check('Escape leaves the sequencer', await st('editMode') !== 'sequence');
  const seqBefore = await seqOf(1);
  const prPitchAfterEscape = await st('pianoRoll.cursorPitch');
  await keydown('KeyZ');
  await keyup('KeyZ');
  check('once escaped, a note key writes no pattern number into the sequencer', await seqOf(1) === seqBefore);
  check('...and reaches the piano roll instead (cursor follows the key played)',
    await st('pianoRoll.cursorPitch') !== prPitchAfterEscape);

  // Clicking into the piano-roll canvas claims editMode back too, the mouse
  // route into the grid rather than the keyboard one (Escape). Without this a
  // sequencer click followed by a canvas click to place a note left editMode
  // stuck at 'sequence', so every note key afterwards silently went to the
  // sequencer instead of the grid just clicked.
  await mousedownOn('#seq-tbody td[data-col="1"][data-row="2"]');
  check('back in the sequencer', await st('editMode') === 'sequence');
  await b.evaluate(`(() => {
    const c = document.getElementById('pianoroll-canvas');
    const r = c.getBoundingClientRect();
    c.dispatchEvent(new MouseEvent('mousedown', {bubbles:true, button:0, clientX:r.x+200, clientY:r.y+200}));
    c.dispatchEvent(new MouseEvent('mouseup', {bubbles:true, button:0, clientX:r.x+200, clientY:r.y+200}));
  })()`);
  check('clicking the piano-roll canvas claims editMode back', await st('editMode') !== 'sequence');

  console.log('console:', b.consoleMsgs.length ? b.consoleMsgs : '(clean)');
  if (b.consoleMsgs.length) fail++;
} finally {
  await b.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
