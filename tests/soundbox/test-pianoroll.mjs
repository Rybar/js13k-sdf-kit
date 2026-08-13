// Piano roll note entry (panels/pianoroll.js): the two keyboard routes into the
// grid, plus the key map they share with the rest of the editor.
//
//   a note key  -- writes its own pitch and pulls the cursor onto it, so the
//                  cursor is always on the note played last; the row advances by
//                  the edit step only once every held key is released (a chord
//                  is one row).
//   CapsLock    -- writes the pitch the cursor is already on and steps the row,
//                  for entry driven by the arrow keys.
//
// The key -> semitone map comes from tracker.js via state.noteKeys, so a scale
// layout remaps the piano roll too; the piano roll used to keep a chromatic copy
// and write a different note than the on-screen keyboard was showing.
//
// Same technique as test-tracker.mjs: real events dispatched in-page,
// assertions on window.soundbox.state.
import { launch } from '../cdp.mjs';
import { BASE } from '../helpers.mjs';

let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'ok ' : 'FAIL'} ${name}`); };

const b = await launch(BASE + '/soundbox/');

const keydown = (code, opts = {}) =>
  b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:${JSON.stringify(code)}, bubbles:true, ...${JSON.stringify(opts)}}))`);
const keyup = (code, opts = {}) =>
  b.evaluate(`document.dispatchEvent(new KeyboardEvent('keyup', {code:${JSON.stringify(code)}, bubbles:true, ...${JSON.stringify(opts)}}))`);
const st = k => b.evaluate(`window.soundbox.state.${k}`);
// The notes written at a pattern row, across all 4 note columns.
// Pitches only: a stored event also packs a velocity and an instrument, and
// this suite is about which notes landed where.
const notesAtRow = row => b.evaluate(`(() => {
  const s = window.soundbox.state, ch = s.song.channels[s.selInstrument], pn = ch.seq[s.selRow];
  if (!pn) return '[]';
  const len = s.song.patternLen, n = ch.pat[pn - 1].n, e = window.soundbox.engine;
  return JSON.stringify([0,1,2,3].map(c => e.pitchOf(n[${row} + c * len])).filter(Boolean));
})()`).then(JSON.parse);

try {
  for (let i = 0; i < 50; i++) {
    if (await b.evaluate(`!!window.soundbox`).catch(() => false)) break;
    await new Promise(r => setTimeout(r, 200));
  }
  check('booted', await b.evaluate(`!!window.soundbox`));

  const gateBtn = await b.evaluate(`(() => { const r = document.getElementById('audio-gate-start').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  await b.click(...gateBtn);

  // A pattern to write into: the startup song has none assigned. Channel 0,
  // sequence row 0, pattern 1 -- set through the sequencer's own key handling.
  await b.evaluate(`document.querySelector('#seq-tbody td[data-col="0"][data-row="0"]').dispatchEvent(new MouseEvent('mousedown', {bubbles:true, button:0}))`);
  await keydown('Digit0'); // pattern 1
  check('pattern 1 assigned to channel 1 at sequence row 0', await b.evaluate(`window.soundbox.state.song.channels[0].seq[0]`) === 1);

  await b.evaluate(`(() => { const s = document.getElementById('view-mode'); s.value = 'pianoroll'; s.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  for (let i = 0; i < 25 && !(await b.evaluate(`!!document.getElementById('pianoroll-canvas')`)); i++) {
    await new Promise(r => setTimeout(r, 100));
  }
  check('piano roll is on screen', await b.evaluate(`!!document.getElementById('pianoroll-canvas')`));

  // The sequencer click above left editMode at 'sequence', which (correctly,
  // see test-viewmode.mjs) hands the keyboard to the sequencer even in
  // piano-roll view. Escape leaves it, the same key that leaves it in tracker
  // view, so the piano roll owns the keys the rest of this suite exercises.
  await keydown('Escape');
  check('Escape leaves the sequencer so the piano roll owns the keyboard',
    await b.evaluate(`window.soundbox.state.editMode`) !== 'sequence');

  const NOTE_OFFSET = await b.evaluate(`window.soundbox.engine.NOTE_OFFSET`);
  const put = (row, pitch) => b.evaluate(`(() => { const p = window.soundbox.state.pianoRoll; p.cursorRow = ${row}; p.cursorPitch = ${pitch}; })()`);

  // --- CapsLock: the cursor cell's own pitch ---
  await b.evaluate(`window.soundbox.state.editStep = 1`);
  await put(0, 60);
  await keydown('CapsLock');
  check('CapsLock writes the pitch under the cursor', (await notesAtRow(0)).includes(60 + NOTE_OFFSET));
  check('CapsLock advances the row by the edit step', await st('pianoRoll.cursorRow') === 1);
  check('CapsLock leaves the pitch alone', await st('pianoRoll.cursorPitch') === 60);

  await b.evaluate(`window.soundbox.state.editStep = 4`);
  await put(4, 67);
  await keydown('CapsLock');
  check('CapsLock at another cell writes that pitch', (await notesAtRow(4)).includes(67 + NOTE_OFFSET));
  check('CapsLock honours the edit step', await st('pianoRoll.cursorRow') === 8);
  await b.evaluate(`window.soundbox.state.editStep = 1`);

  // Refusals: no duplicate unison, and the reason is said out loud.
  await put(0, 60);
  const before = (await notesAtRow(0)).length;
  await keydown('CapsLock');
  check('CapsLock does not double a note already at the cursor', (await notesAtRow(0)).length === before);
  check('...and says why', /already at the cursor/.test(await b.evaluate(`document.getElementById('pianoroll-hint').textContent`)));
  check('...and does not advance the row', await st('pianoRoll.cursorRow') === 0);

  // --- note keys: the cursor follows the pitch played ---
  await put(2, 60);
  await keydown('KeyZ');           // C at the current octave
  await keyup('KeyZ');
  const zPitch = await st('octave') * 12;
  check('a note key writes its own pitch, not the cursor pitch', (await notesAtRow(2)).includes(zPitch + NOTE_OFFSET));
  check('the cursor jumps to the pitch played', await st('pianoRoll.cursorPitch') === zPitch);
  check('the row advances once the key is released', await st('pianoRoll.cursorRow') === 3);

  // --- a held handful of keys is one chord on one row ---
  await put(6, 60);
  await keydown('KeyZ');
  await keydown('KeyC');
  await keydown('KeyG');
  const chord = await notesAtRow(6);
  check(`three held keys write three notes on one row (${chord.length})`, chord.length === 3);
  check('the row has not advanced while keys are held', await st('pianoRoll.cursorRow') === 6);
  // KeyG is 6 semitones up in the chromatic table (Z=0, C=4, G=6).
  check('the cursor sits on the last key played', await st('pianoRoll.cursorPitch') === zPitch + 6);
  await keyup('KeyZ'); await keyup('KeyC');
  check('the row waits for the last key', await st('pianoRoll.cursorRow') === 6);
  await keyup('KeyG');
  check('the row advances when the last key is released', await st('pianoRoll.cursorRow') === 7);

  // --- the key map is the shared one: a scale layout remaps the piano roll ---
  check('state.noteKeys is wired up', await b.evaluate(`typeof window.soundbox.state.noteKeys`) === 'function');
  // scaleMode 0 is chromatic; pick the first mode with an interval table.
  await b.evaluate(`(() => { const s = window.soundbox.state; s.scaleMode = 1; s.scaleRoot = 0; })()`);
  const scaleNote = await b.evaluate(`window.soundbox.state.noteKeys()['KeyX']`);
  check(`a scale layout changes what KeyX means (offset ${scaleNote})`, scaleNote !== 2);
  await put(10, 60);
  await keydown('KeyX');
  await keyup('KeyX');
  check('the piano roll writes the scale note, not the chromatic one',
    (await notesAtRow(10)).includes(scaleNote + (await st('octave')) * 12 + NOTE_OFFSET));

  console.log('console:', b.consoleMsgs.length ? b.consoleMsgs : '(clean)');
  if (b.consoleMsgs.length) fail++;
} finally {
  await b.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
