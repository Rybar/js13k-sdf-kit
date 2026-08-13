// Piano roll note length (panels/pianoroll.js noteLengthRows + drawChannelNotes):
// how wide a note block is drawn.
//
// In v2 this is mostly a real answer rather than an envelope estimate, and the
// rules are checked here in the order noteLengthRows applies them:
//
//   1. a GATE command beside the note states its length in rows outright;
//   2. otherwise the next event in the same voice column ends it -- a note-off
//      or the next note taking the voice over;
//   3. otherwise a voice with a sustain level holds, so it is drawn to the end
//      of the pattern;
//   4. and one with no sustain level decays on its own, over
//      (attack^2 + decay^2 + release^2) * 4 samples divided by song.rowLen.
//
// FX are not counted. Nothing about the song data changes, so this suite reads
// the canvas: it measures the run of channel-coloured pixels to the right of a
// note, in pixels.
import { launch } from '../cdp.mjs';
import { BASE, sleep } from '../helpers.mjs';

let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'ok ' : 'FAIL'} ${name}`); };

const b = await launch(BASE + '/soundbox/');

// Same constants panels/pianoroll.js draws with.
const KEY_W = 50, CELL_W = 16, CELL_H = 9, SEMIS = 96, LOW = 12;
const PITCH = 60;

// The instrument on channel 0, and the note grid, written directly -- this
// suite is about drawing, not about entry (test-pianoroll.mjs covers that).
// `sus` is the sustain *level* now, not a hold time, and it is what decides
// whether rule 3 or rule 4 above applies.
const setEnv = (a, d, r, sus = 0) => b.evaluate(`(() => {
  const st = window.soundbox.state;
  const i = st.song.instruments[st.song.channels[0].ins];
  const e = window.soundbox.engine;
  i[e.ENV_ATTACK] = ${a}; i[e.ENV_DECAY] = ${d};
  i[e.ENV_RELEASE] = ${r}; i[e.ENV_SUSTAIN_LEVEL] = ${sus};
})()`);
// Clears every note and effect first: these rules are about what surrounds a
// note, so a leftover from an earlier check would change the answer.
const putNote = row => b.evaluate(`(() => {
  const st = window.soundbox.state, p = st.song.channels[0].pat[0];
  p.n.fill(0); p.e.fill(0);
  p.n[${row}] = ${PITCH} + window.soundbox.engine.NOTE_OFFSET;
})()`);
// A command beside the note in the same voice column. Voice column 0's slot
// `row` maps to e[row * 2] and e[row * 2 + 1].
const putFx = (row, cmd, val) => b.evaluate(`(() => {
  const p = window.soundbox.state.song.channels[0].pat[0];
  p.e[${row} * 2] = ${cmd}; p.e[${row} * 2 + 1] = ${val};
})()`);
const putNoteOff = row => b.evaluate(`(() => {
  const e = window.soundbox.engine;
  window.soundbox.state.song.channels[0].pat[0].n[${row}] = e.NOTE_OFF;
})()`);
// Redraw through the header toggle, which is also what sets the option.
const setNoteLen = on => b.evaluate(`(() => {
  const c = document.getElementById('pianoroll-notelen');
  c.checked = ${on};
  c.dispatchEvent(new Event('change', {bubbles: true}));
})()`);

// Width in pixels of the coloured run starting at a note's left edge. Channel 0
// is red (#ff4444), the grid behind it is neutral grey, so "red" is the test.
const widthAt = row => b.evaluate(`(() => {
  const c = document.getElementById('pianoroll-canvas');
  const g = c.getContext('2d');
  const y = (${SEMIS} - 1 - (${PITCH} - ${LOW})) * ${CELL_H} + 4;
  const x0 = ${KEY_W} + ${row} * ${CELL_W} + 2;
  const d = g.getImageData(x0, y, c.width - x0, 1).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (!(d[i] > d[i + 1] + 30 && d[i] > d[i + 2] + 30)) break;
    n++;
  }
  return n;
})()`);
// Red level at one pixel, for head-vs-tail brightness.
const redAt = (row, dx) => b.evaluate(`(() => {
  const c = document.getElementById('pianoroll-canvas');
  const y = (${SEMIS} - 1 - (${PITCH} - ${LOW})) * ${CELL_H} + 4;
  return c.getContext('2d').getImageData(${KEY_W} + ${row} * ${CELL_W} + 2 + ${dx}, y, 1, 1).data[0];
})()`);

try {
  for (let i = 0; i < 50; i++) {
    if (await b.evaluate(`!!window.soundbox`).catch(() => false)) break;
    await sleep(200);
  }
  check('booted', await b.evaluate(`!!window.soundbox`));

  const gateBtn = await b.evaluate(`(() => { const r = document.getElementById('audio-gate-start').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  await b.click(...gateBtn);

  // Channel 0 plays pattern 1 at sequence row 0, so the piano roll has notes to draw.
  await b.evaluate(`window.soundbox.state.song.channels[0].seq[0] = 1`);
  await b.evaluate(`(() => { const s = document.getElementById('view-mode'); s.value = 'pianoroll'; s.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  for (let i = 0; i < 25 && !(await b.evaluate(`!!document.getElementById('pianoroll-canvas')`)); i++) await sleep(100);
  check('piano roll is on screen', await b.evaluate(`!!document.getElementById('pianoroll-canvas')`));
  check('the length toggle is in the header', await b.evaluate(`!!document.getElementById('pianoroll-notelen')`));

  const rowLen = await b.evaluate(`window.soundbox.state.song.rowLen`);
  const rowsFor = (a, d, r) => (a * a + d * d + r * r) * 4 / rowLen;
  const CMD = await b.evaluate(`({GATE: window.soundbox.engine.GATE})`);

  // --- rule 4: no sustain level, nothing else ends it, so the envelope does.
  // A ~4-row decay draws about four cells wide. ---
  await putNote(2);
  await setEnv(0, 74, 0);
  await setNoteLen(true);
  const long = await widthAt(2);
  const wantLong = Math.round(rowsFor(0, 74, 0) * CELL_W - 4);
  check(`a ~4-row envelope draws ~${wantLong}px wide (got ${long})`, Math.abs(long - wantLong) <= 3);
  check('the note head is brighter than its tail', (await redAt(2, 2)) > (await redAt(2, wantLong - 6)) + 20);

  // --- attack, decay and release all count ---
  await setEnv(43, 43, 43);
  await setNoteLen(true);
  const three = await widthAt(2);
  const wantThree = Math.round(rowsFor(43, 43, 43) * CELL_W - 4);
  check(`attack + decay + release together give ~${wantThree}px (got ${three})`, Math.abs(three - wantThree) <= 3);

  // --- a short envelope is narrower than one cell ---
  await setEnv(0, 30, 0);
  await setNoteLen(true);
  const short = await widthAt(2);
  check(`a sub-row envelope draws narrower than a cell (${short}px < ${CELL_W - 4}px)`, short > 0 && short < CELL_W - 4);

  // --- rule 1: a GATE states the length, whatever the envelope says. This is
  // the one that matters most -- it is the length the musician actually wrote,
  // and the estimate above is only what happens when nobody wrote one. ---
  await putNote(2);
  await setEnv(0, 30, 0);          // an envelope far shorter than the gate
  await putFx(2, CMD.GATE, 3);
  await setNoteLen(true);
  const gated = await widthAt(2);
  check(`a GATE of 3 rows draws 3 cells wide (${gated}px, want ${3 * CELL_W - 4}px)`,
    Math.abs(gated - (3 * CELL_W - 4)) <= 2);

  // --- rule 2: a note-off further down the column ends it there, and beats
  // the envelope in both directions. ---
  await putNote(2);
  await setEnv(0, 74, 0);          // long enough to run well past row 5
  await putNoteOff(5);
  await setNoteLen(true);
  const stopped = await widthAt(2);
  check(`a note-off three rows later cuts the block to 3 cells (${stopped}px)`,
    Math.abs(stopped - (3 * CELL_W - 4)) <= 2);

  // --- rule 3: a sustaining voice with nothing to end it holds to the end of
  // the pattern. This is the case v1 could not express at all. ---
  await putNote(2);
  await setEnv(0, 30, 0, 255);     // short decay, but it sustains
  await setNoteLen(true);
  const held = await widthAt(2);
  check(`a sustaining note with no note-off runs to the end of the pattern (${held}px)`,
    held > 10 * CELL_W);

  // --- the toggle goes back to one block per cell ---
  await putNote(2);
  await setEnv(0, 74, 0);
  await setNoteLen(false);
  check(`the toggle off draws one cell (${await widthAt(2)}px)`, (await widthAt(2)) === CELL_W - 4);

  // --- a long note at the last row stops at the end of the pattern ---
  const lastRow = await b.evaluate(`window.soundbox.state.song.patternLen - 1`);
  await putNote(lastRow);
  await setNoteLen(true);
  check(`a long note on the last row is clipped to the pattern (${await widthAt(lastRow)}px)`,
    (await widthAt(lastRow)) <= CELL_W - 4);

  console.log('console:', b.consoleMsgs.length ? b.consoleMsgs : '(clean)');
  if (b.consoleMsgs.length) fail++;
} finally {
  await b.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
