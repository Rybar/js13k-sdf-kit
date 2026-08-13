// Three bugs reported together, all keyboard/mouse-ownership traps in
// panels/tracker.js and panels/pianoroll.js:
//
//   1. Octave shift ("<"/"-" down, ">"/"=" up) was matched on e.key, the
//      printed character, while note entry is matched on e.code, the physical
//      key. On German/Swiss QWERTZ the physical key at the Slash position
//      (offset 16, a real note) prints "-" (layouts.js's QWERTZ table), so
//      e.key === '-' fired the octave shortcut and ate the keypress before it
//      ever reached the note lookup: no jammer preview, no note written, while
//      the on-screen key still lit (keyboard.js's highlighter is already
//      code-based). Fixed by matching e.code throughout, like note entry does.
//   2. Piano-roll view's own document keydown handler owned every key
//      unconditionally, so a pattern number could never be typed into the
//      sequencer there -- only clicked at, with no way to actually assign one.
//      Fixed by handing editMode 'sequence' back to tracker.js's handler
//      wherever it's set, in piano-roll view or not (test-viewmode.mjs covers
//      this one in more depth).
//   3. #pat-scroll's mousedown/contextmenu listeners were bound once, to the
//      element that existed at boot. Visiting piano-roll view and coming back
//      replaces #patterns-panel's whole innerHTML (a fresh #pat-scroll), so
//      the old listener -- bound to a now-detached node -- went silently dead:
//      clicking the pattern grid did nothing for the rest of the session,
//      while the sequencer (bound to its own stable <table>) kept working.
//      Fixed by delegating from #patterns-panel, which is never replaced.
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
const switchView = mode => b.evaluate(`(() => {
  const s = document.getElementById('view-mode'); s.value = ${JSON.stringify(mode)};
  s.dispatchEvent(new Event('change', {bubbles:true}));
})()`);

try {
  for (let i = 0; i < 50; i++) {
    if (await b.evaluate(`!!window.soundbox`).catch(() => false)) break;
    await new Promise(r => setTimeout(r, 200));
  }
  check('booted', await b.evaluate(`!!window.soundbox`));

  const gateBtn = await b.evaluate(`(() => { const r = document.getElementById('audio-gate-start').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  await b.click(...gateBtn);

  // A pattern to write into: the startup song has none assigned.
  await mousedownOn('#seq-tbody td[data-col="0"][data-row="0"]');
  await keydown('Digit0'); // pattern 1
  await mousedownOn('#pat-scroll .pat-col:first-child td[data-col="0"][data-row="0"]:not(.trk-fx)');

  // --- 1. octave-shift keys are matched by physical position, not printed character ---
  const octave0 = await st('octave');
  // The German/Swiss QWERTZ layout's Slash key: same physical position (offset
  // 16, a real note), but the browser reports its printed character as e.key.
  await b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:'Slash', key:'-', bubbles:true}))`);
  await b.evaluate(`document.dispatchEvent(new KeyboardEvent('keyup', {code:'Slash', key:'-', bubbles:true}))`);
  check('a QWERTZ Slash keypress (key="-") does not shift the octave', await st('octave') === octave0);
  check('...and writes its note instead',
    await b.evaluate(`window.soundbox.state.song.channels[0].pat[0].n[0]`) > 0);

  // The physical Minus/Equal keys still shift the octave, whatever character
  // they happen to print.
  await keydown('Minus');
  check('Minus still shifts the octave down', await st('octave') === octave0 - 1);
  await keydown('Equal');
  await keydown('Equal');
  check('Equal still shifts the octave up', await st('octave') === octave0 + 1);
  await b.evaluate(`window.soundbox.state.octave = ${octave0}`);

  // Shift+Comma/Period ("<"/">") still shift the octave too, and plain
  // Comma/Period are unaffected -- they are notes, per NOTE_KEYS.
  await keydown('Comma', { shiftKey: true });
  check('Shift+Comma shifts the octave down', await st('octave') === octave0 - 1);
  await b.evaluate(`window.soundbox.state.octave = ${octave0}`);
  await mousedownOn('#pat-scroll .pat-col:first-child td[data-col="0"][data-row="1"]:not(.trk-fx)');
  await keydown('Comma');
  await keyup('Comma');
  check('plain Comma writes a note, not an octave shift',
    await b.evaluate(`window.soundbox.state.song.channels[0].pat[0].n[1]`) > 0 && await st('octave') === octave0);

  // --- 2. a pattern number can be typed into the sequencer in piano-roll view ---
  await switchView('pianoroll');
  for (let i = 0; i < 25 && !(await b.evaluate(`!!document.getElementById('pianoroll-canvas')`)); i++) {
    await new Promise(r => setTimeout(r, 100));
  }
  check('piano roll is on screen', await b.evaluate(`!!document.getElementById('pianoroll-canvas')`));
  await mousedownOn('#seq-tbody td[data-col="0"][data-row="5"]');
  await keydown('Digit1'); // pattern 2
  check('a digit assigns a pattern number in the sequencer from piano-roll view',
    await b.evaluate(`window.soundbox.state.song.channels[0].seq[5]`) === 2);

  // --- 3. the pattern grid still responds to clicks after a piano-roll round trip ---
  await switchView('tracker');
  await new Promise(r => setTimeout(r, 200));
  check('back in tracker view', await b.evaluate(`!!document.getElementById('pat-scroll')`));
  await mousedownOn('#pat-scroll .pat-col:nth-child(4) td[data-channel="3"][data-col="0"][data-row="0"]:not(.trk-fx)');
  check('clicking a pattern cell after visiting piano-roll view still focuses that channel',
    await st('selInstrument') === 3);
  check('...and still moves the pattern cursor', await st('editMode') === 'pattern');

  // Right-click still resolves through the same delegated listener.
  await b.evaluate(`document.querySelector('#pat-scroll .pat-col:nth-child(4) td[data-channel="3"][data-col="0"][data-row="0"]:not(.trk-fx)').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, button:2}))`);
  check('right-click after a round trip still opens the context menu', await b.evaluate(`!!document.querySelector('.menu-overlay')`));
  // menu.js's own overlay dismisses on a mousedown that lands on it (see
  // menu.js's CLOSE_EVENTS), so close it the same way a real click outside
  // the menu would.
  await b.evaluate(`document.querySelector('.menu-overlay').dispatchEvent(new MouseEvent('mousedown', {bubbles:true}))`);

  // --- and channel 3 has no pattern here, so typing a note flashes why ---
  await keydown('KeyZ');
  check('typing into an unassigned pattern cell flashes a reason',
    /No pattern at this sequence row/.test(await b.evaluate(`document.getElementById('pattern-hint').textContent`)));

  console.log('console:', b.consoleMsgs.length ? b.consoleMsgs : '(clean)');
  if (b.consoleMsgs.length) fail++;
} finally {
  await b.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
