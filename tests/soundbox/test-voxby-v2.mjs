// Milestone 1 of plans/voxby-synth-v2.md: the v2 format, the ADSR envelope,
// note-off, GATE, the instrument pool and the channel effect strip.
//
// Pure Node -- no browser, no tools server. Songs are built by hand here,
// because no editor writes this format yet. That is the point of the
// milestone: the player is proven before the editor is touched.
//
// Everything is measured as RMS (root-mean-square level) over a row range,
// which is how you ask "is this actually sounding?" without caring about the
// exact waveform.
import VoxbyPlayer from '../../src/js/core/voxby.js';

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
};

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
// One pattern of 16 rows. Every test row index must stay below PATTERN_LEN,
// because a slot is `row + col * PATTERN_LEN` -- row 8 of an 8-row pattern is
// column 1, not row 8.
const ROW_LEN = 2000, PATTERN_LEN = 16, PATTERNS = 1;
const ROWS = PATTERN_LEN * PATTERNS;

// A plain sine voice. Everything not named is silent or neutral, so a test
// only states the parameter it is about.
const instr = ({ attack = 0, decay = 0, sustain = 255, release = 10,
                 expDecay = 0, wave = 0, vol = 192 } = {}) =>
  [wave, vol, 128, 0,   0, 0, 128, 0, 0,   0,
   attack, decay, sustain, release, expDecay,   0, 0];

// A clean mixer strip: open low-pass, unity drive, no delay or pan.
//
// FX_FREQ is picked with care. 0 closes the filter and silences the channel
// entirely. Too high and the state-variable filter self-oscillates: the
// coefficient is 1.5 * sin(freq), and past about 1.0 the filter rings forever,
// so nothing a test does ever goes quiet. 134 puts the cutoff near 4 kHz, well
// above the test pitch, and leaves the filter stable.
const cleanFx = () => [0, 0, 0, 0,   2, 134, 0, 0, 32,   0, 0,   0, 0];

const emptyPat = () => ({
  n: new Array(PATTERN_LEN * 4).fill(0),
  e: new Array(PATTERN_LEN * 4 * 2).fill(0),
});

// pitch | velocity << 8 | (instrument + 1) << 15. A velocity or instrument of
// 0 in the stored value means "unchanged", so `null` is how a test says that.
const pack = (pitch, vel = 0, ins = null) =>
  pitch | (vel << 8) | (ins === null ? 0 : (ins + 1) << 15);

const NOTE_OFF = 1;
const GATE = 6, PARAM = 32;

// `edit` receives one pattern per channel and fills in notes and effects.
function makeSong(instruments, channelCount, edit) {
  const channels = [];
  for (let c = 0; c < channelCount; c++) {
    channels.push({
      fx: cleanFx(),
      ins: 0,
      seq: new Array(PATTERNS).fill(1),
      pat: [emptyPat()],
    });
  }
  const song = {
    rowLen: ROW_LEN,
    patternLen: PATTERN_LEN,
    endPattern: PATTERNS - 1,
    numChannels: channelCount,
    instruments,
    channels,
  };
  if (edit) edit(...channels.map(c => c.pat[0]));
  return song;
}

// Write a note or an effect at a (row, column) slot.
const slot = (row, col) => row + col * PATTERN_LEN;
const putNote = (pat, row, col, value) => { pat.n[slot(row, col)] = value; };
const putFx = (pat, row, col, cmd, val) => {
  pat.e[slot(row, col) * 2] = cmd;
  pat.e[slot(row, col) * 2 + 1] = val;
};

const fakeCtx = {
  createBuffer(channels, len) {
    const data = [];
    for (let i = 0; i < channels; i++) data.push(new Float32Array(len));
    return { getChannelData: i => data[i] };
  },
};

function render(song) {
  const p = new VoxbyPlayer();
  p.init(song);
  while (p.generate() < 1);
  return p.createAudioBuffer(fakeCtx).getChannelData(0);
}

// RMS over the global rows [g0, g1).
function rowRms(buf, g0, g1) {
  const a = g0 * ROW_LEN, b = Math.min(g1 * ROW_LEN, buf.length);
  let s = 0;
  for (let i = a; i < b; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / (b - a));
}

const SILENT = 1e-6;
const NOTE = 128;   // an arbitrary mid pitch

// ---------------------------------------------------------------------------
// A — a note with no note-off sounds indefinitely
// ---------------------------------------------------------------------------
{
  const song = makeSong([instr({ sustain: 255 })], 1, pat => {
    putNote(pat, 0, 0, pack(NOTE));
  });
  const buf = render(song);
  check('a held note is sounding on the first row', rowRms(buf, 0, 1) > SILENT);
  check('a note with no note-off is still sounding on the last row',
    rowRms(buf, ROWS - 1, ROWS) > SILENT,
    `last row RMS ${rowRms(buf, ROWS - 1, ROWS).toExponential(2)}`);
}

// ---------------------------------------------------------------------------
// B — sustain level 0 ends the note without a note-off (drums)
// ---------------------------------------------------------------------------
{
  const song = makeSong([instr({ decay: 20, sustain: 0 })], 1, pat => {
    putNote(pat, 0, 0, pack(NOTE));
  });
  const buf = render(song);
  check('a sustain-level-0 note sounds at its start', rowRms(buf, 0, 1) > SILENT);
  check('a sustain-level-0 note ends by itself, with no note-off',
    rowRms(buf, 2, ROWS) < SILENT,
    `later RMS ${rowRms(buf, 2, ROWS).toExponential(2)}`);
}

// ---------------------------------------------------------------------------
// C — note-off releases the voice
// ---------------------------------------------------------------------------
{
  const song = makeSong([instr({ sustain: 255, release: 10 })], 1, pat => {
    putNote(pat, 0, 0, pack(NOTE));
    putNote(pat, 4, 0, NOTE_OFF);
  });
  const buf = render(song);
  check('the note sustains up to the note-off row', rowRms(buf, 3, 4) > SILENT);
  check('the note is gone two rows after the note-off',
    rowRms(buf, 6, ROWS) < SILENT,
    `after RMS ${rowRms(buf, 6, ROWS).toExponential(2)}`);
}

// ---------------------------------------------------------------------------
// D — GATE N releases after N rows, matching an explicit note-off
// ---------------------------------------------------------------------------
{
  const gated = makeSong([instr({ sustain: 255, release: 10 })], 1, pat => {
    putNote(pat, 0, 0, pack(NOTE));
    putFx(pat, 0, 0, GATE, 4);
  });
  const explicit = makeSong([instr({ sustain: 255, release: 10 })], 1, pat => {
    putNote(pat, 0, 0, pack(NOTE));
    putNote(pat, 4, 0, NOTE_OFF);
  });
  const a = render(gated), b = render(explicit);
  let same = a.length === b.length;
  for (let i = 0; same && i < a.length; i++) if (a[i] !== b[i]) same = false;
  check('GATE 4 is sample-identical to a note-off four rows later', same);
}

// --- D2 — a fractional GATE releases part-way through a row ----------------
{
  // Half a row, not rounded up to a whole one. This is what lets a converted
  // SoundBox song keep its note lengths, which are set in samples and fall
  // nowhere near a row boundary.
  const song = makeSong([instr({ sustain: 255, release: 4 })], 1, pat => {
    putNote(pat, 0, 0, pack(NOTE));
    putFx(pat, 0, 0, GATE, 0.5);
  });
  const buf = render(song);
  const first = rowRmsAt(buf, 0, ROW_LEN / 2);
  const second = rowRmsAt(buf, ROW_LEN / 2 + 200, ROW_LEN);
  check('GATE 0.5 releases half way through the first row',
    first > SILENT && second < SILENT,
    `${first.toFixed(6)} then ${second.toExponential(2)}`);
}

// ---------------------------------------------------------------------------
// E — a new note releases the column's previous voice, so voices never stack
// ---------------------------------------------------------------------------
{
  const one = makeSong([instr({ sustain: 255, release: 4 })], 1, pat => {
    putNote(pat, 8, 0, pack(NOTE));
  });
  const two = makeSong([instr({ sustain: 255, release: 4 })], 1, pat => {
    putNote(pat, 0, 0, pack(NOTE));
    putNote(pat, 8, 0, pack(NOTE));
  });
  // By row 12 the first note's release is long over, so both songs should hold
  // exactly one sounding voice. If a note-on stacked instead of releasing, the
  // two-note song would be twice as loud.
  const ra = rowRms(render(one), 12, ROWS), rb = rowRms(render(two), 12, ROWS);
  check('a retriggered column holds one voice, not two',
    Math.abs(ra - rb) / ra < 0.01, `${ra.toFixed(6)} vs ${rb.toFixed(6)}`);
}

// ---------------------------------------------------------------------------
// F — velocity scales the voice
// ---------------------------------------------------------------------------
{
  const at = vel => {
    const song = makeSong([instr({ sustain: 255 })], 1, pat => {
      putNote(pat, 0, 0, pack(NOTE, vel));
    });
    return rowRms(render(song), 1, 4);
  };
  const full = at(127), half = at(64);
  check('velocity 64 is about half as loud as velocity 127',
    Math.abs(half / full - 64 / 127) < 0.02, `ratio ${(half / full).toFixed(4)}`);
}

// ---------------------------------------------------------------------------
// G — the instrument pool: one channel, two instruments, per note
// ---------------------------------------------------------------------------
{
  const loud = instr({ sustain: 255, vol: 192 });
  const quiet = instr({ sustain: 255, vol: 48 });
  const song = makeSong([loud, quiet], 1, pat => {
    putNote(pat, 0, 0, pack(NOTE, 127, 0));   // instrument 0
    putNote(pat, 8, 0, pack(NOTE, 127, 1));   // instrument 1, same channel
  });
  const buf = render(song);
  const a = rowRms(buf, 1, 4), b = rowRms(buf, 10, 14);
  check('a note can name its own instrument inside one channel',
    b < a * 0.5, `${a.toFixed(6)} then ${b.toFixed(6)}`);
  check('the quieter instrument is still audible', b > SILENT);
}

// ---------------------------------------------------------------------------
// H — an unchanged instrument field keeps the column's last instrument
// ---------------------------------------------------------------------------
{
  const loud = instr({ sustain: 255, vol: 192 });
  const quiet = instr({ sustain: 255, vol: 48 });
  const song = makeSong([loud, quiet], 1, pat => {
    putNote(pat, 0, 0, pack(NOTE, 127, 1));   // switch to instrument 1
    putNote(pat, 8, 0, pack(NOTE, 127));      // field 0: keep instrument 1
  });
  const buf = render(song);
  const a = rowRms(buf, 1, 4), b = rowRms(buf, 10, 14);
  check('an instrument field of 0 keeps the one the column last used',
    Math.abs(a - b) / a < 0.05, `${a.toFixed(6)} vs ${b.toFixed(6)}`);
}

// ---------------------------------------------------------------------------
// I — a channel's default instrument applies before any note names one
// ---------------------------------------------------------------------------
{
  const loud = instr({ sustain: 255, vol: 192 });
  const quiet = instr({ sustain: 255, vol: 48 });
  const song = makeSong([loud, quiet], 1, pat => {
    putNote(pat, 0, 0, pack(NOTE));
  });
  song.channels[0].ins = 1;                   // default to the quiet one
  const withDefault = rowRms(render(song), 1, 4);
  const song0 = makeSong([loud, quiet], 1, pat => {
    putNote(pat, 0, 0, pack(NOTE));
  });
  const withoutDefault = rowRms(render(song0), 1, 4);
  check("a channel's default instrument is used when a note names none",
    withDefault < withoutDefault * 0.5,
    `${withoutDefault.toFixed(6)} vs ${withDefault.toFixed(6)}`);
}

// ---------------------------------------------------------------------------
// J — four columns are four independent voice slots
// ---------------------------------------------------------------------------
{
  const song = makeSong([instr({ sustain: 255, vol: 96 })], 1, pat => {
    for (let col = 0; col < 4; col++) putNote(pat, 0, col, pack(NOTE + col * 4));
    putNote(pat, 8, 2, NOTE_OFF);             // silence column 2 only
  });
  const buf = render(song);
  const before = rowRms(buf, 1, 4), after = rowRms(buf, 12, ROWS);
  check('four columns sound together', before > SILENT);
  check('a note-off in one column leaves the other three sounding',
    after > SILENT && after < before,
    `${before.toFixed(6)} -> ${after.toFixed(6)}`);
}

// ---------------------------------------------------------------------------
// K — PARAM writes a channel effect parameter mid-song
// ---------------------------------------------------------------------------
{
  const song = makeSong([instr({ sustain: 255 })], 1, pat => {
    putNote(pat, 0, 0, pack(NOTE));
    putFx(pat, 8, 0, PARAM + 8, 8);           // FX_DRIVE 32 -> 8
  });
  const buf = render(song);
  const a = rowRms(buf, 2, 5), b = rowRms(buf, 12, ROWS);
  check('a PARAM command changes a channel effect parameter mid-song',
    b < a * 0.5, `${a.toFixed(6)} -> ${b.toFixed(6)}`);
}

// ---------------------------------------------------------------------------
// L — channels mix
// ---------------------------------------------------------------------------
{
  const one = makeSong([instr({ sustain: 255, vol: 96 })], 1, pat => {
    putNote(pat, 0, 0, pack(NOTE));
  });
  const two = makeSong([instr({ sustain: 255, vol: 96 })], 2, (p0, p1) => {
    putNote(p0, 0, 0, pack(NOTE));
    putNote(p1, 0, 0, pack(NOTE));
  });
  const ra = rowRms(render(one), 1, 4), rb = rowRms(render(two), 1, 4);
  check('two channels playing the same note are about twice as loud',
    Math.abs(rb / ra - 2) < 0.02, `ratio ${(rb / ra).toFixed(4)}`);
}

// ---------------------------------------------------------------------------
// M — a note-off on an empty column is data, not a crash
// ---------------------------------------------------------------------------
{
  const song = makeSong([instr({ sustain: 255 })], 1, pat => {
    putNote(pat, 2, 0, NOTE_OFF);             // nothing is sounding here
    putNote(pat, 4, 0, pack(NOTE));
  });
  let threw = null;
  try { render(song); } catch (e) { threw = e; }
  check('a note-off on a column that holds nothing is ignored', !threw,
    threw ? threw.message : '');
}

// ---------------------------------------------------------------------------
// N — the release starts from the level the envelope had reached
// ---------------------------------------------------------------------------
{
  // Released part-way through a long attack, the voice must fade from the low
  // level it had got to, not jump to full volume first.
  const song = makeSong([instr({ attack: 40, sustain: 255, release: 10 })], 1, pat => {
    putNote(pat, 0, 0, pack(NOTE));
    putNote(pat, 1, 0, NOTE_OFF);
  });
  const buf = render(song);
  const during = rowRms(buf, 0, 1), after = rowRms(buf, 1, 2);
  check('releasing during the attack fades from the current level',
    after < during, `${during.toFixed(6)} -> ${after.toFixed(6)}`);
}

// ===========================================================================
// Milestone 2 — slides and vibrato
//
// Pitch is measured by counting zero crossings, which is reliable for these
// near-sine voices. It needs enough cycles in the window to be accurate, so
// the pitch tests use a note three octaves up: 1397 Hz gives about 127
// crossings per row, where the 175 Hz note used above would give four.
// ===========================================================================
const HI = NOTE + 36;
const SLIDE_TO = 1, SLIDE = 2, VIBRATO = 3, TEMPO = 4, NOTE_DELAY = 5;

function freqRange(buf, a, b) {
  let crossings = 0;
  for (let i = a + 1; i < b; i++) if ((buf[i - 1] < 0) !== (buf[i] < 0)) crossings++;
  return crossings * 44100 / (2 * (b - a));
}
const rowFreq = (buf, g0, g1) => freqRange(buf, g0 * ROW_LEN, g1 * ROW_LEN);

const onset = (buf, thresh = 1e-4) => {
  for (let i = 0; i < buf.length; i++) if (Math.abs(buf[i]) > thresh) return i;
  return -1;
};

// --- O — SLIDE bends the pitch freely -------------------------------------
{
  const song = makeSong([instr({ sustain: 255 })], 1, pat => {
    putNote(pat, 0, 0, pack(HI));
    putFx(pat, 0, 0, SLIDE, 16);              // +1 semitone per row
  });
  const buf = render(song);
  const f0 = rowFreq(buf, 0, 1), f6 = rowFreq(buf, 6, 7);
  const want = 2 ** (6 / 12);
  check('SLIDE 16 raises the pitch one semitone per row',
    Math.abs(f6 / f0 / want - 1) < 0.03,
    `${f0.toFixed(0)} Hz -> ${f6.toFixed(0)} Hz, ratio ${(f6 / f0).toFixed(3)} want ${want.toFixed(3)}`);
}

// --- P — SLIDE_TO glides to the note and stops there -----------------------
{
  const song = makeSong([instr({ sustain: 255 })], 1, pat => {
    putNote(pat, 0, 0, pack(HI));
    putNote(pat, 2, 0, pack(HI + 12));        // the destination, not a note-on
    putFx(pat, 2, 0, SLIDE_TO, 32);           // 2 semitones per row: 6 rows
  });
  const buf = render(song);
  const f0 = rowFreq(buf, 0, 2), fEnd = rowFreq(buf, 12, 16);
  check('SLIDE_TO reaches the destination note and holds it',
    Math.abs(fEnd / f0 / 2 - 1) < 0.02,
    `${f0.toFixed(0)} Hz -> ${fEnd.toFixed(0)} Hz, ratio ${(fEnd / f0).toFixed(3)}`);
}

// --- Q — SLIDE_TO does not re-trigger the voice ----------------------------
{
  // A slow attack makes a re-trigger obvious: a fresh voice restarts from
  // silence and takes seven rows to reach full level, where a bent one is
  // already there. The control song is the same thing without the command.
  const slow = () => instr({ attack: 60, sustain: 255 });
  const slid = makeSong([slow()], 1, pat => {
    putNote(pat, 0, 0, pack(HI));
    putNote(pat, 10, 0, pack(HI + 12));
    putFx(pat, 10, 0, SLIDE_TO, 32);
  });
  const retriggered = makeSong([slow()], 1, pat => {
    putNote(pat, 0, 0, pack(HI));
    putNote(pat, 10, 0, pack(HI + 12));        // no command: a real note-on
  });
  const a = rowRms(render(slid), 10, 12), b = rowRms(render(retriggered), 10, 12);
  check('a SLIDE_TO destination note does not re-trigger the envelope',
    a > b * 2, `slid ${a.toFixed(6)} vs re-triggered ${b.toFixed(6)}`);
}

// --- Q2 — SLIDE_TO with nothing sounding just plays the note ---------------
{
  // Tracker behaviour: a tone portamento with no voice to bend is a note-on.
  const song = makeSong([instr({ sustain: 255 })], 1, pat => {
    putNote(pat, 4, 0, pack(HI));
    putFx(pat, 4, 0, SLIDE_TO, 32);
  });
  const buf = render(song);
  check('SLIDE_TO on an empty column plays the note instead',
    rowRms(buf, 0, 4) < SILENT && rowRms(buf, 6, ROWS) > SILENT,
    `before ${rowRms(buf, 0, 4).toExponential(2)}, after ${rowRms(buf, 6, ROWS).toFixed(6)}`);
}

// --- R — VIBRATO modulates the pitch periodically --------------------------
{
  const song = makeSong([instr({ sustain: 255 })], 1, pat => {
    putNote(pat, 0, 0, pack(HI));
    putFx(pat, 0, 0, VIBRATO, 16 * 256 + 32); // 1 cycle per row, 2 semitones
  });
  const buf = render(song);
  // One cycle per row, so within row 4 the pitch peaks a quarter of the way
  // through and troughs three quarters of the way through.
  const base = 4 * ROW_LEN;
  const peak = freqRange(buf, base + 250, base + 750);
  const trough = freqRange(buf, base + 1250, base + 1750);
  check('VIBRATO raises and lowers the pitch within one row',
    peak / trough > 1.15, `peak ${peak.toFixed(0)} Hz, trough ${trough.toFixed(0)} Hz`);
}

// --- S — NOTE_DELAY starts the voice part-way into its row -----------------
{
  const plain = makeSong([instr({ sustain: 255 })], 1, pat => {
    putNote(pat, 0, 0, pack(NOTE));
  });
  const delayed = makeSong([instr({ sustain: 255 })], 1, pat => {
    putNote(pat, 0, 0, pack(NOTE));
    putFx(pat, 0, 0, NOTE_DELAY, 1000);
  });
  const a = onset(render(plain)), b = onset(render(delayed));
  check('NOTE_DELAY holds the voice back by its value in samples',
    a < 50 && b > 950 && b < 1150, `onset ${a} -> ${b}`);
}

// ===========================================================================
// Milestone 3 — global tempo
// ===========================================================================

// --- T — TEMPO changes the row length, and so the song length --------------
{
  const plain = makeSong([instr({ sustain: 255 })], 1, pat => {
    putNote(pat, 0, 0, pack(NOTE));
  });
  const faster = makeSong([instr({ sustain: 255 })], 1, pat => {
    putNote(pat, 0, 0, pack(NOTE));
    putFx(pat, 4, 0, TEMPO, 1000);            // half length from row 4 on
  });
  const a = render(plain).length, b = render(faster).length;
  check('TEMPO shortens the rows that follow it',
    a === ROWS * ROW_LEN && b === 4 * ROW_LEN + 12 * 1000,
    `${a} -> ${b} samples`);
}

// --- U — a TEMPO on one channel moves every channel ------------------------
{
  // The tempo command is on channel 1. The note is on channel 0. If tempo were
  // per channel, channel 0 would not move at all.
  const song = makeSong([instr({ sustain: 255 })], 2, (p0, p1) => {
    putNote(p0, 8, 0, pack(NOTE));
    putFx(p1, 4, 0, TEMPO, 1000);
  });
  const got = onset(render(song));
  const want = 4 * ROW_LEN + 4 * 1000;        // rows 0-3 long, rows 4-7 short
  check('a TEMPO entered on one channel retimes the others',
    Math.abs(got - want) < 60, `note starts at ${got}, expected about ${want}`);
}

// --- V — two channels setting tempo on one row: the lowest one wins --------
{
  const song = makeSong([instr({ sustain: 255 })], 2, (p0, p1) => {
    putFx(p0, 4, 0, TEMPO, 1000);
    putFx(p1, 4, 0, TEMPO, 500);
  });
  check('the lowest channel wins when two set the tempo on one row',
    render(song).length === 4 * ROW_LEN + 12 * 1000,
    `${render(song).length} samples`);
}

// --- W — a gate length stays musical across a tempo change -----------------
{
  // GATE counts rows, not samples, so shortening the rows must shorten the
  // note. Four rows at half length is half the wall-clock time.
  const song = makeSong([instr({ sustain: 255, release: 4 })], 1, pat => {
    putNote(pat, 0, 0, pack(NOTE));
    putFx(pat, 0, 0, GATE, 4);      // must share the note's column
    putFx(pat, 0, 1, TEMPO, 1000);  // tempo is global, so any slot will do
  });
  const buf = render(song);
  check('GATE counts rows, so it follows a tempo change',
    buf.length === ROWS * 1000
    && rowRmsAt(buf, 0, 4000) > SILENT
    && rowRmsAt(buf, 4200, buf.length) < SILENT,
    `${buf.length} samples, tail RMS ${rowRmsAt(buf, 4200, buf.length).toExponential(2)}`);
}

// RMS over a raw sample range, for the tests where rows are not all one length.
function rowRmsAt(buf, a, b) {
  b = Math.min(b, buf.length);
  let s = 0;
  for (let i = a; i < b; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / (b - a));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
