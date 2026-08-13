// Editing a note's length in the piano roll by dragging its right edge
// (Milestone 6 of plans/voxby-synth-v2.md).
//
// test-notelen.mjs covers how long a note is *drawn*. This suite covers what
// dragging that edge *writes*, which is the half that changes the song:
//
//   - a note-off in the same voice column at the row the note ends on;
//   - a GAT command beside the note when it runs to the end of the pattern,
//     because there is no row left to hold a note-off;
//   - nothing at all when the end row already holds a note in that column,
//     since a note-on already releases the column's previous voice.
//
// Real CDP pointer input, because a grip five pixels wide is exactly the sort
// of thing a synthesized event can pass straight through.
import { launch } from '../cdp.mjs';
import { BASE, sleep } from '../helpers.mjs';

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'ok ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
};

const b = await launch(BASE + '/soundbox/');

// The same constants panels/pianoroll.js draws with.
const KEY_W = 50, CELL_W = 16, SEMIS = 96, LOW = 12;
const PITCH = 60;                       // C4, the note every check uses
let cellH = 9;

// Canvas pixel coordinates of a cell, in page space.
const at = async (row, pitch, dx = 0) => {
  const r = await b.evaluate(`(() => { const c = document.getElementById('pianoroll-canvas').getBoundingClientRect();
    return { x: c.x, y: c.y }; })()`);
  return {
    x: r.x + KEY_W + row * CELL_W + dx,
    y: r.y + (SEMIS - 1 - (pitch - LOW)) * cellH + cellH / 2,
  };
};

// Voice column 0 of the focused channel's pattern, as plain numbers.
const col0 = () => b.evaluate(`(() => {
  const s = window.soundbox.state, ch = s.song.channels[s.selInstrument];
  const p = ch.pat[ch.seq[s.selRow] - 1], L = s.song.patternLen, e = window.soundbox.engine;
  return {
    notes: [...p.n.slice(0, L)],
    offs: [...p.n.slice(0, L)].map(v => v === e.NOTE_OFF),
    cmds: Array.from({length: L}, (_, r) => p.e[r * 2]),
    vals: Array.from({length: L}, (_, r) => p.e[r * 2 + 1]),
  };
})()`);

// Clear the pattern and put one C4 at `row` in voice column 0.
const seed = row => b.evaluate(`(() => {
  const s = window.soundbox.state, ch = s.song.channels[s.selInstrument];
  const p = ch.pat[ch.seq[s.selRow] - 1], e = window.soundbox.engine;
  p.n.fill(0); p.e.fill(0);
  p.n[${row}] = ${PITCH} + e.NOTE_OFFSET;
  s.notify();
})()`);

// Drag the right edge of the note starting at `fromRow` out to `toRow`.
async function dragEdge(fromRow, toRow, lenRows = 1) {
  // The edge sits at the right-hand end of the drawn block.
  const grip = await at(fromRow, PITCH, Math.min(lenRows * CELL_W - 2, CELL_W * 40));
  const target = await at(toRow, PITCH, CELL_W / 2);
  await b.press(grip.x, grip.y);
  await b.move(target.x, target.y);
  await b.release(target.x, target.y);
  await sleep(50);
}

try {
  for (let i = 0; i < 50; i++) {
    if (await b.evaluate(`!!window.soundbox`).catch(() => false)) break;
    await sleep(200);
  }
  check('booted', await b.evaluate(`!!window.soundbox`));
  const gateBtn = await b.evaluate(`(() => { const r = document.getElementById('audio-gate-start').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  await b.click(...gateBtn);

  // Channel 0 plays pattern 1 at sequence row 0 in a blank song.
  await b.evaluate(`window.soundbox.state.song.channels[0].seq[0] = 1`);
  await b.evaluate(`(() => { const s = document.getElementById('view-mode'); s.value = 'pianoroll'; s.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  for (let i = 0; i < 25 && !(await b.evaluate(`!!document.getElementById('pianoroll-canvas')`)); i++) await sleep(100);
  check('piano roll is on screen', await b.evaluate(`!!document.getElementById('pianoroll-canvas')`));
  cellH = await b.evaluate(`+document.getElementById('pianoroll-zoom').value`);

  // Lengths have to be on screen for there to be an edge to drag.
  await b.evaluate(`(() => { const c = document.getElementById('pianoroll-notelen');
    if (!c.checked) { c.checked = true; c.dispatchEvent(new Event('change', {bubbles:true})); } })()`);
  // A sustaining instrument, so an un-lengthened note runs to the end of the
  // pattern and the checks below are about what the drag writes, not about an
  // envelope dying on its own.
  await b.evaluate(`(() => { const s = window.soundbox.state, e = window.soundbox.engine;
    const i = s.song.instruments[s.song.channels[0].ins];
    i[e.ENV_SUSTAIN_LEVEL] = 255; i[e.ENV_DECAY] = 0; i[e.ENV_ATTACK] = 0; i[e.ENV_RELEASE] = 20;
    s.notify(); })()`);
  await b.evaluate(`window.soundbox.refreshPianoRoll()`);

  const NOTE = PITCH + await b.evaluate(`window.soundbox.engine.NOTE_OFFSET`);
  const GATE = await b.evaluate(`window.soundbox.engine.GATE`);
  const patternLen = await b.evaluate(`window.soundbox.state.song.patternLen`);

  // --- a length inside the pattern becomes a note-off ---------------------
  await seed(4);
  // The note sustains, so it currently runs to the end of the pattern: its
  // right edge is off at the far side of the grid.
  await dragEdge(4, 7, patternLen - 4);
  let c = await col0();
  check('dragging the right edge writes a note-off where the note ends',
    c.offs[8] === true, `note-off rows ${c.offs.map((v, i) => v ? i : -1).filter(i => i >= 0)}`);
  check('the note itself is untouched', c.notes[4] === NOTE);
  check('no gate is written when a note-off will do', c.cmds[4] === 0);

  // --- dragging again replaces the old note-off, never stacks -------------
  await dragEdge(4, 5, 4);
  c = await col0();
  const offRows = c.offs.map((v, i) => v ? i : -1).filter(i => i >= 0);
  check('a second drag moves the note-off rather than adding another',
    offRows.length === 1 && offRows[0] === 6, `note-off rows ${offRows}`);

  // --- a note dragged to the end of the pattern uses a gate ---------------
  // Shortened first, then dragged back out. A sustaining note already runs to
  // the end of the pattern, so dragging its edge there would ask for the
  // length it already has and correctly write nothing at all.
  await seed(4);
  await dragEdge(4, 7, patternLen - 4);
  check('the note is short before the gate check', (await col0()).offs[8] === true);
  await dragEdge(4, patternLen - 1, 4);
  c = await col0();
  check('a note running to the end of the pattern is given a gate instead',
    c.cmds[4] === GATE, `command ${c.cmds[4]}`);
  check('the gate states the length in rows', c.vals[4] === patternLen - 4,
    `gate ${c.vals[4]}, expected ${patternLen - 4}`);
  check('and no note-off is written, because there is no row for one',
    c.offs.every(v => !v));

  // --- a note already ended by the next note needs nothing written --------
  await b.evaluate(`(() => {
    const s = window.soundbox.state, ch = s.song.channels[s.selInstrument];
    const p = ch.pat[ch.seq[s.selRow] - 1], e = window.soundbox.engine;
    p.n.fill(0); p.e.fill(0);
    p.n[4] = ${NOTE};
    p.n[8] = ${NOTE} + 4;     // the next note in the same column
    s.notify();
  })()`);
  await b.evaluate(`window.soundbox.refreshPianoRoll()`);
  // The note at row 4 already ends at row 8, so dragging its edge to row 7
  // asks for the length it already has.
  await dragEdge(4, 7, 4);
  c = await col0();
  check('a note already ended by the next note gets no note-off of its own',
    c.offs.every(v => !v) && c.cmds[4] === 0);
  check('and the note that ends it is left alone', c.notes[8] === NOTE + 4);

  // --- deleting a note takes its note-off with it -------------------------
  await seed(4);
  await dragEdge(4, 6, patternLen - 4);
  check('a note-off is in place before the delete', (await col0()).offs[7] === true);
  const del = await at(4, PITCH, CELL_W / 2);
  await b.evaluate(`(() => {
    const c = document.getElementById('pianoroll-canvas');
    c.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, cancelable:true,
      clientX:${Math.round(del.x)}, clientY:${Math.round(del.y)}}));
  })()`);
  await sleep(50);
  c = await col0();
  check('deleting the note removes its note-off too',
    c.notes[4] === 0 && c.offs.every(v => !v),
    `notes ${c.notes.filter(Boolean).length}, offs ${c.offs.filter(Boolean).length}`);

  // --- a note dragged sideways carries its length ------------------------
  await seed(4);
  await dragEdge(4, 6, patternLen - 4);
  check('the note is three rows long before the move', (await col0()).offs[7] === true);
  // Select it, then drag the block (not its edge) two rows to the right.
  const body = await at(4, PITCH, CELL_W / 2);
  await b.press(body.x, body.y);
  await b.move(body.x + 2, body.y);
  await b.release(body.x + 2, body.y);
  await sleep(50);
  await b.evaluate(`(() => {
    const s = window.soundbox.state;
    s.pianoRoll.selectedNotes = [{ row: 4, pitch: ${PITCH}, col: 0, channel: s.selInstrument }];
  })()`);
  const from = await at(4, PITCH, CELL_W / 2), to = await at(6, PITCH, CELL_W / 2);
  await b.press(from.x, from.y);
  await b.move(to.x, to.y);
  await b.release(to.x, to.y);
  await sleep(50);
  c = await col0();
  check('a moved note lands at its new row', c.notes[6] === NOTE && c.notes[4] === 0);
  check('its length moves with it, rather than the note-off staying put',
    c.offs[9] === true && !c.offs[7],
    `note-off rows ${c.offs.map((v, i) => v ? i : -1).filter(i => i >= 0)}`);

  // --- with the length toggle off there is no edge to grab ---------------
  await seed(4);
  await b.evaluate(`(() => { const c = document.getElementById('pianoroll-notelen');
    c.checked = false; c.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  await dragEdge(4, 8, 1);
  c = await col0();
  check('with lengths hidden, dragging near a note writes no length',
    c.offs.every(v => !v) && c.cmds[4] === 0,
    'every block is one cell wide, so there is no length on screen to drag');
  await b.evaluate(`(() => { const c = document.getElementById('pianoroll-notelen');
    c.checked = true; c.dispatchEvent(new Event('change', {bubbles:true})); })()`);

  console.log('console:', b.consoleMsgs.length ? b.consoleMsgs : '(clean)');
  if (b.consoleMsgs.length) fail++;
} finally {
  await b.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
