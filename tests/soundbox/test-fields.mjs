// The v2 tracker's sub-columns (tools/soundbox/panels/tracker.js).
//
// A voice column is five cells wide now -- Note, Ins, Vol, Cmd, Val -- and
// each one takes a different kind of typing. This suite covers the entry
// rules for the four that are new, plus the note-off key, because those are
// the whole point of Milestone 5 and nothing else exercises them.
//
// Grid columns: voice v's fields are at v*5 + 0..4. Voice 0 is therefore
// columns 0-4, voice 1 columns 5-9, and so on.
import { launch } from '../cdp.mjs';
import { BASE } from '../helpers.mjs';

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'ok ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
};

const b = await launch(BASE + '/soundbox/');

const mousedownOn = sel =>
  b.evaluate(`(() => { document.querySelector(${JSON.stringify(sel)})
    .dispatchEvent(new MouseEvent('mousedown', {bubbles:true}));
    document.dispatchEvent(new MouseEvent('mouseup', {bubbles:true})); })()`);
const keydown = (code, opts = {}) =>
  b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:${JSON.stringify(code)}, bubbles:true, ...${JSON.stringify(opts)}}))`);
const keyup = code =>
  b.evaluate(`document.dispatchEvent(new KeyboardEvent('keyup', {code:${JSON.stringify(code)}, bubbles:true}))`);
const play = async code => { await keydown(code); await keyup(code); };

// Put the cursor on grid column `col` of row `row`, channel 0.
const cell = (col, row) => mousedownOn(`#pat-scroll .pat-col:first-child td[data-col="${col}"][data-row="${row}"]`);
// What that cell prints.
const text = (col, row) =>
  b.evaluate(`document.querySelector('#pat-scroll .pat-col:first-child td[data-col="${col}"][data-row="${row}"]').textContent`);
// The raw stored values behind voice column `v` at `row`.
const slot = (v, row) => b.evaluate(`(() => {
  const s = window.soundbox.state, p = s.song.channels[0].pat[0], L = s.song.patternLen;
  const i = ${row} + ${v} * L;
  const e = window.soundbox.engine;
  return { n: p.n[i], pitch: e.pitchOf(p.n[i]), vel: e.velOf(p.n[i]), ins: e.insOf(p.n[i]),
           cmd: p.e[i * 2], val: p.e[i * 2 + 1] };
})()`);

try {
  for (let i = 0; i < 50; i++) {
    if (await b.evaluate(`!!window.soundbox`).catch(() => false)) break;
    await new Promise(r => setTimeout(r, 200));
  }
  check('booted', await b.evaluate(`!!window.soundbox`));
  const gateBtn = await b.evaluate(`(() => { const r = document.getElementById('audio-gate-start').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  await b.click(...gateBtn);

  const E = await b.evaluate(`(() => { const e = window.soundbox.engine;
    return { SLIDE_TO: e.SLIDE_TO, SLIDE: e.SLIDE, VIBRATO: e.VIBRATO, TEMPO: e.TEMPO,
             NOTE_DELAY: e.NOTE_DELAY, GATE: e.GATE, PARAM: e.PARAM, NOTE_OFF: e.NOTE_OFF,
             NOTE_OFFSET: e.NOTE_OFFSET }; })()`);

  // The blank song already sequences pattern 1 on channel 0 at row 0.
  await b.evaluate(`window.soundbox.state.editMode = 'pattern'`);
  await cell(0, 0);

  // --- the grid is five cells per voice, notes at every fifth column -------
  check('a focused channel draws 20 cells a row',
    await b.evaluate(`document.querySelectorAll('#pat-scroll .pat-col.focused tbody tr:first-child td').length`) === 20);
  check('an unfocused channel draws only its four note cells',
    // Scoped to one column: querySelectorAll would otherwise sweep all fifteen.
    await b.evaluate(`document.querySelectorAll('#pat-scroll .pat-col:not(.focused) tbody tr:first-child')[0].children.length`) === 4);

  // --- a note, then its velocity and instrument typed beside it -----------
  await cell(0, 0);
  await play('KeyZ');                 // writes a note and steps to row 1
  const octave = await b.evaluate(`window.soundbox.state.octave`);
  check('a piano key writes a pitch into the Note field',
    (await slot(0, 0)).pitch === octave * 12 + E.NOTE_OFFSET);

  await cell(2, 0);                   // voice 0, Vol
  await keydown('Digit4');
  await keydown('KeyA');              // 0x4A = 74
  check('two hex digits shift into the Vol field', (await slot(0, 0)).vel === 0x4a,
    `stored ${(await slot(0, 0)).vel}`);
  check('and the cell prints them as hex', await text(2, 0) === '4A');
  check('typing velocity leaves the pitch alone',
    (await slot(0, 0)).pitch === octave * 12 + E.NOTE_OFFSET);

  // Velocity caps at 127, so a shift that would overflow starts again from the
  // digit just typed rather than storing a value the player would mask off.
  await keydown('Digit9');            // 0x4A9 would overflow
  check('a velocity digit that would overflow starts the field again',
    (await slot(0, 0)).vel === 9);

  // The instrument field holds pool index + 1, so 0 can mean "unchanged".
  await b.evaluate(`window.soundbox.engine.addInstrument(window.soundbox.state.song)`);
  await cell(1, 0);                   // voice 0, Ins
  await keydown('Digit2');            // pool index 1
  check('a hex digit in the Ins field names an instrument from the pool',
    (await slot(0, 0)).ins === 1);
  check('the Ins cell prints the instrument index, not the stored field',
    await text(1, 0) === '01');

  // --- the note-off key ---------------------------------------------------
  await cell(0, 4);
  await keydown('Backquote');
  check('backquote writes a note-off', (await slot(0, 4)).n === E.NOTE_OFF);
  check('a note-off prints as ===', await text(0, 4) === '===');
  check('the note-off key advances by the edit step, like a note',
    await b.evaluate(`document.querySelector('#pat-scroll .pat-col.focused td.cursor').dataset.row`) === '5');
  // A note-off carries no velocity or instrument: those describe a sound
  // starting, and this is one ending.
  await cell(2, 4);
  await keydown('Digit7');
  check('a velocity typed onto a note-off is refused', (await slot(0, 4)).n === E.NOTE_OFF);

  // --- the command column takes a letter per command ----------------------
  await cell(3, 8);
  await keydown('KeyG');
  check('G types a GATE command', (await slot(0, 8)).cmd === E.GATE);
  check('the command cell shows a mnemonic', await text(3, 8) === 'GAT');
  await keydown('KeyS');
  check('S types a tone portamento', (await slot(0, 8)).cmd === E.SLIDE_TO);
  await keydown('KeyB');
  check('B types a free bend, since S is already taken', (await slot(0, 8)).cmd === E.SLIDE);
  await keydown('KeyV');
  check('V types vibrato', (await slot(0, 8)).cmd === E.VIBRATO);
  await keydown('KeyD');
  check('D types a note delay', (await slot(0, 8)).cmd === E.NOTE_DELAY);

  // --- the value column takes decimal, signed and fractional --------------
  await cell(3, 9);
  await keydown('KeyG');              // a gate, so the value means rows
  await cell(4, 9);
  await keydown('Digit2');
  check('a digit lands in the value field', (await slot(0, 9)).val === 2);
  await keydown('Period');
  await keydown('Digit5');
  check('a value can be fractional, which is what a sub-row gate needs',
    (await slot(0, 9)).val === 2.5, `stored ${(await slot(0, 9)).val}`);
  check('and it prints without trailing zeros', await text(4, 9) === '2.5');

  await cell(3, 10);
  await keydown('KeyB');              // a free bend: its rate is signed
  await cell(4, 10);
  await keydown('Digit1');
  await keydown('Digit6');
  check('a two-digit value reads as decimal, not hex', (await slot(0, 10)).val === 16);
  await keydown('Minus');
  check('Minus makes the value negative, for a downward bend',
    (await slot(0, 10)).val === -16);
  await keydown('Minus');
  check('and Minus again takes the sign off', (await slot(0, 10)).val === 16);

  // Minus is the octave-down shortcut everywhere else, so the value field has
  // to claim it back or a downward slide could not be typed at all.
  const oct = await b.evaluate(`window.soundbox.state.octave`);
  await keydown('Minus');
  check('Minus in the value field does not also drop the octave',
    await b.evaluate(`window.soundbox.state.octave`) === oct);
  await cell(0, 10);
  await keydown('Minus');
  check('but it still drops the octave anywhere else',
    await b.evaluate(`window.soundbox.state.octave`) === oct - 1);
  await keydown('Equal');

  // --- tempo is typed and shown as BPM, stored as a row length ------------
  await cell(3, 12);
  await keydown('KeyT');
  await cell(4, 12);
  await keydown('Digit1');
  await keydown('Digit4');
  await keydown('Digit0');
  const tempo = await slot(0, 12);
  check('a tempo is stored as a row length in samples, the unit the player uses',
    tempo.val === await b.evaluate(`window.soundbox.engine.calcSamplesPerRow(140)`),
    `stored ${tempo.val}`);
  check('but the cell shows the BPM that was typed', await text(4, 12) === '140');

  // --- a marker on an unfocused channel's note, since its other fields are
  // not drawn there at all ------------------------------------------------
  await b.evaluate(`(() => {
    const s = window.soundbox.state, e = window.soundbox.engine;
    s.song.channels[1].seq[0] = 1;
    s.song.channels[1].pat[0].n[0] = e.packNote(140);          // plain
    s.song.channels[1].pat[0].n[1] = e.packNote(140, 100);     // carries a velocity
    s.notify();
  })()`);
  await cell(0, 0);   // keep the focus on channel 0, so channel 1 stays narrow
  const marks = await b.evaluate(`(() => {
    const col = document.querySelectorAll('.pat-col')[1];
    const cells = [...col.querySelectorAll('tbody tr')].slice(0, 2)
      .map(tr => tr.children[0].classList.contains('has-fields'));
    return JSON.stringify(cells);
  })()`);
  check('a note with hidden fields is marked on an unfocused channel',
    marks === '[false,true]', marks);

  // --- pasting realigns onto the field it was copied from ----------------
  // Five fields hold five different kinds of number, so a block copied from
  // the Vol column must not land in the Cmd column just because the cursor
  // moved sideways.
  await b.evaluate(`(() => {
    const s = window.soundbox.state, p = s.song.channels[0].pat[0], e = window.soundbox.engine;
    p.n.fill(0); p.e.fill(0);
    p.n[16] = e.packNote(150, 99);    // the note whose velocity gets copied
    p.n[17] = e.packNote(150, 20);    // somewhere for it to land
    s.notify();
  })()`);
  await cell(2, 16);                  // the Vol cell holding 99
  await keydown('KeyC', { ctrlKey: true });
  await cell(3, 17);                  // a Cmd cell, one field to the right
  await keydown('KeyV', { ctrlKey: true });
  const pasted = await slot(0, 17);
  check('a paste lands on the field it was copied from, not the cursor field',
    pasted.vel === 99, `velocity ${pasted.vel}`);
  check('so a copied velocity never turns into a command',
    pasted.cmd === 0, `cmd ${pasted.cmd}`);
  check('and the note it attaches to is untouched', pasted.pitch === 150);

  console.log('console:', b.consoleMsgs.length ? b.consoleMsgs : '(clean)');
  if (b.consoleMsgs.length) fail++;
} finally {
  await b.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
