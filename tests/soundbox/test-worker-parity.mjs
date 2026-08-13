// tools/soundbox/player-worker.js must render exactly what
// src/js/core/voxby.js renders.
//
// They are separate files on purpose -- the worker is a classic script the
// editor page loads with `new Worker(...)`, and voxby.js is the ES module a
// game imports -- but they run the same algorithm, and the worker adds only a
// render window on top of it so the editor can play one sequence row for
// Space.
//
// If they drift, the editor lies about what the game will play, and nothing
// else in the suite would catch it: the browser suites only ever hear the
// worker, and tests/soundbox/test-voxby-v2.mjs only ever hears the module.
// This is the one place both render the same song and the samples are
// compared.
//
// Pure Node: the worker is evaluated in a vm context with the two globals it
// touches (postMessage, onmessage) stubbed out.
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import * as e2 from '../../tools/soundbox/engine2.js';
import VoxbyPlayer from '../../src/js/core/voxby.js';

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
};

// --- load the worker ------------------------------------------------------
const src = readFileSync(new URL('../../tools/soundbox/player-worker.js', import.meta.url), 'utf8');
const sandbox = { postMessage() {}, Math, Int32Array, onmessage: null };
createContext(sandbox);
runInContext(src, sandbox);

// Render `song` through the worker, optionally windowed, and return the mix
// buffer it produces.
function renderWorker(song, opts) {
  let buf = null;
  sandbox.postMessage = msg => { if (msg.buffer) buf = msg.buffer; };
  sandbox.onmessage({ data: { cmd: 'generate', song: structuredClone(song), opts } });
  return buf;
}

// The same song through the module the game ships. voxby.js renders the whole
// song and hands back an AudioBuffer, so this stops at the mix buffer's own
// interleaved layout by asking for a fake context that just keeps the arrays.
const fakeCtx = {
  createBuffer(channels, len) {
    const data = [];
    for (let i = 0; i < channels; i++) data.push(new Float32Array(len));
    return { getChannelData: i => data[i] };
  },
};
function renderModule(song) {
  const p = new VoxbyPlayer();
  p.init(structuredClone(song));
  while (p.generate() < 1);
  const b = p.createAudioBuffer(fakeCtx);
  return [b.getChannelData(0), b.getChannelData(1)];
}

// The worker's buffer is interleaved Int32 at 1/32768 scale, which is exactly
// what createAudioBuffer divides down -- so the two are compared in that form.
function workerChannels(buf) {
  const n = buf.length / 2;
  const l = new Float32Array(n), r = new Float32Array(n);
  for (let i = 0; i < n; i++) { l[i] = buf[i * 2] / 32768; r[i] = buf[i * 2 + 1] / 32768; }
  return [l, r];
}

const maxDiff = (a, b) => {
  let m = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
};
const rms = a => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * a[i];
  return Math.sqrt(s / a.length);
};

// --- a song exercising the features the two players have to agree on ------
const ROW_LEN = 3000, PATTERN_LEN = 8;

// Where a (row, voice column) lands in a pattern's two arrays.
const nslot = (row, col) => row + col * PATTERN_LEN;
const eslot = (row, col) => (row + col * PATTERN_LEN) * 2;

function makeSong() {
  const song = e2.makeNewSong();
  song.rowLen = ROW_LEN;
  e2.setPatternLength(song, PATTERN_LEN);
  song.instruments = [
    // A held voice: sustains until something releases it.
    [2, 192, 128, 0, 0, 0, 128, 0, 0, 0, 3, 4, 200, 20, 0, 0, 0],
    // A percussive one: no sustain level, so it ends on its own.
    [3, 160, 128, 0, 0, 0, 128, 0, 0, 90, 0, 24, 0, 10, 0, 0, 0],
  ];

  // Channel 0: notes, a note-off, a gate, a slide and a vibrato.
  const a = song.channels[0];
  a.ins = 0;
  a.seq[0] = 1; a.seq[1] = 2;
  const p1 = a.pat[0], p2 = a.pat[1];

  p1.n[nslot(0, 0)] = e2.packNote(140, 100, 0);
  p1.n[nslot(4, 0)] = e2.NOTE_OFF;
  p1.n[nslot(0, 1)] = e2.packNote(128, 60, 1);
  p1.e[eslot(0, 1)] = e2.GATE;
  p1.e[eslot(0, 1) + 1] = 1.5;            // a fractional gate
  p1.n[nslot(2, 2)] = e2.packNote(135);
  p1.e[eslot(2, 2)] = e2.SLIDE;
  p1.e[eslot(2, 2) + 1] = 8;              // a free bend

  p2.n[nslot(0, 0)] = e2.packNote(145, 127, 0);
  p2.e[eslot(0, 0)] = e2.VIBRATO;
  p2.e[eslot(0, 0) + 1] = (4 << 8) | 12;
  p2.n[nslot(3, 1)] = e2.packNote(133);
  p2.e[eslot(3, 1)] = e2.SLIDE_TO;
  p2.e[eslot(3, 1) + 1] = 20;
  p2.n[nslot(6, 0)] = e2.NOTE_OFF;

  // Channel 1: a drum part, plus the tempo change and a strip write. Both are
  // global-ish effects, which is exactly where a windowed render could differ.
  const bch = song.channels[1];
  bch.ins = 1;
  bch.seq[0] = 1; bch.seq[1] = 1;
  const q = bch.pat[0];
  for (let r = 0; r < PATTERN_LEN; r += 2) q.n[nslot(r, 0)] = e2.packNote(130, 110, 1);
  q.e[eslot(4, 1)] = e2.TEMPO;
  q.e[eslot(4, 1) + 1] = 2000;            // speeds up half way through
  q.e[eslot(2, 2)] = e2.PARAM + e2.FX_DRIVE;
  q.e[eslot(2, 2) + 1] = 48;

  e2.recalcSongRanges(song);
  return song;
}

// Noise is in the mix (the drum instrument has NOISE_VOL 90), so it is pinned
// for the comparison. Both players call Math.random exactly once per noisy
// sample, so a constant makes them line up sample for sample.
const realRandom = Math.random;
Math.random = () => 0.5;
sandbox.Math = Object.create(Math);
sandbox.Math.random = () => 0.5;

const song = makeSong();

try {
  // --- the whole song, both players ---------------------------------------
  const [wl, wr] = workerChannels(renderWorker(song));
  const [ml, mr] = renderModule(song);

  check('both players produce the same number of samples',
    wl.length === ml.length, `worker ${wl.length}, module ${ml.length}`);
  check('the song is not silent, so the comparison means something',
    rms(ml) > 0.001, `rms ${rms(ml).toFixed(6)}`);

  const dl = maxDiff(wl, ml), dr = maxDiff(wr, mr);
  // Both truncate to integers at the same points, so this is exact equality,
  // not a tolerance. A non-zero worst-case difference means the two have
  // genuinely diverged somewhere.
  check('the editor renders the left channel exactly as the game will',
    dl === 0, `worst sample difference ${dl}`);
  check('the editor renders the right channel exactly as the game will',
    dr === 0, `worst sample difference ${dr}`);

  // --- a windowed render: the feature the worker adds ---------------------
  // One sequence row of the song, which is what Space plays. It must equal the
  // matching stretch of the full render -- the tempo change lives on sequence
  // row 0, so a window starting at row 1 only lines up if the worker replays
  // the tempo history ahead of its own first row.
  const rowsPerStep = PATTERN_LEN;
  const full = renderWorker(song);
  const win = renderWorker(song, { firstRow: 1, lastRow: 1, firstCol: 0, lastCol: 1 });
  const [fl] = workerChannels(full);
  const [winL] = workerChannels(win);

  // Sequence row 0 runs at ROW_LEN for four rows, then at 2000 for four.
  const offset = 4 * ROW_LEN + 4 * 2000;
  check('a one-row window is as long as that row is in the full render',
    winL.length === fl.length - offset,
    `window ${winL.length}, expected ${fl.length - offset}`);

  // That length is the whole alignment statement: eight rows at 2000 samples
  // each, starting after sequence row 0's four rows at ROW_LEN and four at
  // 2000. A window that started at the wrong row, or ran at the song's opening
  // tempo instead of the changed one, could not come out that length.
  //
  // The samples themselves are deliberately *not* compared, because they
  // genuinely differ, and that difference is worth pinning rather than
  // tolerating: a window starts with no voices sounding, so a note held across
  // the boundary is simply not heard. Channel 0's third voice column takes a
  // note on sequence row 0 with no note-off and a sustain level, so it is still
  // ringing when row 1 begins -- in the full render, and never in the window.
  let held = 0;
  for (let i = 0; i < winL.length; i++) {
    held = Math.max(held, Math.abs(winL[i] - fl[offset + i]));
  }
  check('a windowed render does not inherit a voice still ringing from before it',
    held > 0.01, `difference against the full render ${held.toFixed(4)}`);

  // ...and with nothing carried across the boundary at all, the two agree
  // exactly. That needs a song built for it rather than the one above: no
  // delay line to keep echoing, and a single short percussive note that starts
  // and ends inside sequence row 1.
  const clean = e2.makeNewSong();
  clean.rowLen = ROW_LEN;
  e2.setPatternLength(clean, PATTERN_LEN);
  clean.instruments = [[3, 200, 128, 0, 0, 0, 128, 0, 0, 0, 0, 20, 0, 8, 0, 0, 0]];
  const cc = clean.channels[0];
  cc.ins = 0;
  cc.fx = [0, 0, 0, 0, 2, 120, 0, 0, 32, 0, 0, 0, 0];   // no LFO, no pan, no delay
  cc.seq[0] = 1; cc.seq[1] = 2;
  cc.pat[1].n[nslot(1, 0)] = e2.packNote(140, 127, 0);
  e2.recalcSongRanges(clean);

  const cleanFull = workerChannels(renderWorker(clean))[0];
  const cleanWin = workerChannels(renderWorker(clean,
    { firstRow: 1, lastRow: 1, firstCol: 0, lastCol: 0 }))[0];
  let quiet = 0;
  for (let i = 0; i < cleanWin.length; i++) {
    quiet = Math.max(quiet, Math.abs(cleanWin[i] - cleanFull[PATTERN_LEN * ROW_LEN + i]));
  }
  check('with nothing carried across the boundary, a window is sample-identical',
    quiet === 0, `worst difference ${quiet}`);

  // --- the channel whitelist ----------------------------------------------
  const only0 = workerChannels(renderWorker(song,
    { firstRow: 0, lastRow: 1, firstCol: 0, lastCol: 1, cols: [0] }))[0];
  const only1 = workerChannels(renderWorker(song,
    { firstRow: 0, lastRow: 1, firstCol: 0, lastCol: 1, cols: [1] }))[0];
  check('a muted channel is left out of the mix entirely',
    rms(only0) > 0.001 && rms(only1) > 0.001 && rms(only0) !== rms(only1),
    `ch0 ${rms(only0).toFixed(6)}, ch1 ${rms(only1).toFixed(6)}`);
  let sumDiff = 0;
  for (let i = 0; i < fl.length; i++) {
    sumDiff = Math.max(sumDiff, Math.abs(only0[i] + only1[i] - fl[i]));
  }
  check('the two channels rendered apart sum to the pair rendered together',
    sumDiff < 1e-4, `worst difference ${sumDiff}`);

  // --- the editor's own copy of the row table ----------------------------
  // engine2.rowTable is what the tracker follows playback with, now that
  // elapsed time cannot simply be divided by song.rowLen. It is a third copy
  // of the same walk, so it is checked against the render it has to line up
  // with: the table's total length must be the buffer's.
  {
    const table = e2.rowTable(song, 0, song.endPattern);
    check('the editor\'s row table is as long as the render',
      table.rowStart[table.rows] * 2 === full.length,
      `${table.rowStart[table.rows] * 2} vs ${full.length}`);
    check('it has one entry per row of the song',
      table.rows === song.patternLen * (song.endPattern + 1));
    // Sequence row 0 runs four rows at ROW_LEN then four at 2000.
    check('it puts the tempo change where the render does',
      table.rowStart[4] === 4 * ROW_LEN && table.rowStart[8] === offset,
      `row 4 at ${table.rowStart[4]}, row 8 at ${table.rowStart[8]}`);
    check('a sample maps back to the row it falls in',
      e2.rowAtSample(table, 0) === 0
      && e2.rowAtSample(table, 4 * ROW_LEN) === 4
      && e2.rowAtSample(table, 4 * ROW_LEN + 1999) === 4
      && e2.rowAtSample(table, 4 * ROW_LEN + 2000) === 5);
    // Dividing by song.rowLen -- what the tracker used to do -- lands on row 5
    // where the truth is row 8, which is the drift this table exists to fix.
    check('...and that is not what dividing by the opening tempo would say',
      Math.floor(offset / ROW_LEN) !== 8, `division gives ${Math.floor(offset / ROW_LEN)}`);

    // A window starting later must agree with the full table about where its
    // own rows land, offset by where it starts.
    const win1 = e2.rowTable(song, 1, 1);
    check('a windowed table runs at the tempo already reached before it',
      win1.rowStart[win1.rows] === table.rowStart[table.rows] - offset,
      `${win1.rowStart[win1.rows]} vs ${table.rowStart[table.rows] - offset}`);
  }

  // --- the tempo pre-pass reads every channel, not just the rendered ones --
  // The TEMPO command lives on channel 1. Rendering channel 0 alone must still
  // run at the speed channel 1 sets, or Space and Play disagree.
  const soloLen = renderWorker(song,
    { firstRow: 0, lastRow: 1, firstCol: 0, lastCol: 0, cols: [0] }).length;
  check('a tempo set on another channel still applies when that channel is muted',
    soloLen === full.length, `solo ${soloLen}, full ${full.length}`);
} finally {
  Math.random = realRandom;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
