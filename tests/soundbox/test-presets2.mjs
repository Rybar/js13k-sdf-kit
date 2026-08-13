// SoundBox's instrument presets converted to v2 (tools/soundbox/presets2.js).
//
// The interesting claim is the classification. A v1 instrument states a note's
// length; a v2 voice states a shape and is ended by something else. Which of
// those a preset wants is not in its numbers, so presets2.js reads it off the
// upstream list's own LEADS / PADS / DRUMS / F/X sections. This suite pins
// that mapping and then renders every converted preset on both players, to
// check it makes sound and comes out no louder than the SoundBox original.
//
// What it cannot check is whether a preset sounds *right*. Nobody has listened
// to the converted set. See presets2.js's own header.
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import * as e2 from '../../tools/soundbox/engine2.js';
import { v2Presets, convertPreset } from '../../tools/soundbox/presets2.js';
import VoxbyPlayer from '../../src/js/core/voxby.js';
import MusicPlayer from '../../src/js/core/musicplayer.js';

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
};

// presets.js is a classic script that assigns a bare global.
const src = readFileSync(new URL('../../tools/soundbox/presets.js', import.meta.url), 'utf8');
const sandbox = { gInstrumentPresets: null };
createContext(sandbox);
runInContext('var gInstrumentPresets;' + src, sandbox);
const raw = sandbox.gInstrumentPresets;

const list = v2Presets(raw);
const playable = list.filter(p => p.voice);
const byName = Object.fromEntries(playable.map(p => [p.name, p]));

// --- shape ----------------------------------------------------------------
check('every upstream entry survives the conversion', list.length === raw.length,
  `${list.length} of ${raw.length}`);
check('the section headers are still there and hold no voice',
  list.filter(p => !p.voice).length === 4);
check('every playable preset converts to a 17-number voice',
  playable.every(p => p.voice.length === e2.NUM_INSTR_PARAMS));
check('...and a 13-number channel strip',
  playable.every(p => p.fx.length === e2.NUM_FX_PARAMS));
check('every parameter is a real number',
  playable.every(p => p.voice.every(Number.isFinite) && p.fx.every(Number.isFinite)));

// --- the classification ---------------------------------------------------
const drums = playable.filter(p => p.section === 'DRUMS');
check('every drum converts as percussive, so it ends without a note-off',
  drums.length > 0 && drums.every(p => p.percussive && p.voice[e2.ENV_SUSTAIN_LEVEL] === 0),
  `${drums.length} drums`);

check('a pad is held at full level, waiting to be released',
  byName['Base string'].voice[e2.ENV_SUSTAIN_LEVEL] === 255
  && byName['Base string'].voice[e2.ENV_DECAY] === 0);
check('...and so is Stars', byName['Stars'].voice[e2.ENV_SUSTAIN_LEVEL] === 255);

// The one that shows the section is not the only signal: Evil brass is filed
// under PADS but holds for a fraction of a second, so it is a stab.
check('a short-held preset converts as percussive whatever section it is in',
  byName['Evil brass'].percussive === true
  && byName['Evil brass'].voice[e2.ENV_SUSTAIN_LEVEL] === 0);

check('a percussive preset keeps its total length as a decay',
  byName['Softy'].voice[e2.ENV_DECAY] > 0 && byName['Softy'].voice[e2.ENV_SUSTAIN_LEVEL] === 0);

// --- the strip passes straight through -------------------------------------
{
  const bd = raw.find(p => p.name === 'Bass drum 1');
  check('the channel strip is the old parameters 16 to 28, in order',
    JSON.stringify(byName['Bass drum 1'].fx) === JSON.stringify(bd.i.slice(16, 29)));
}

// --- the arithmetic --------------------------------------------------------
{
  // A percussive conversion folds the old hold and release into one decay, so
  // the note lasts the same time it used to. index^2 * 4 is the sample count.
  const p = raw.find(x => x.name === 'Snare 1');
  const want = p.i[11] * p.i[11] * 4 + p.i[12] * p.i[12] * 4;
  const idx = byName['Snare 1'].voice[e2.ENV_DECAY];
  const got = idx ** 2 * 4;
  // A v1 time is an index whose real length is index^2 * 4, so the conversion
  // has to round to a whole index and can be out by up to half a step. That is
  // the bound checked here rather than a flat percentage: half a step is a
  // bigger fraction of a short note than of a long one.
  const halfStep = ((idx + 0.5) ** 2 - idx ** 2) * 4;
  check('a converted percussive note lasts as long as the v1 one, to within a rounding step',
    Math.abs(got - want) <= halfStep,
    `${want} samples -> ${got}, within ${Math.round(halfStep)}`);
}

// --- every preset actually makes a sound -----------------------------------
// The real risk of a bad envelope conversion is silence: a voice whose gate
// never opens, or one that dies before its attack finishes. Each preset is
// rendered on its own for four rows and measured.
const fakeCtx = {
  createBuffer(channels, len) {
    const data = [];
    for (let i = 0; i < channels; i++) data.push(new Float32Array(len));
    return { getChannelData: i => data[i] };
  },
};
const rms = a => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * a[i];
  return Math.sqrt(s / a.length);
};
const peak = a => {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]));
  return m;
};

function renderPreset(p) {
  const song = e2.makeNewSong();
  song.rowLen = 4000;
  e2.setPatternLength(song, 8);
  song.instruments = [p.voice.slice()];
  const ch = song.channels[0];
  ch.ins = 0;
  ch.fx = p.fx.slice();
  ch.seq[0] = 1;
  ch.pat[0].n[0] = e2.packNote(140, 127, 0);
  // A held voice needs releasing, or the measurement is of a note that never
  // ends -- which is exactly what a note-off is for.
  if (!p.percussive) ch.pat[0].n[4] = e2.NOTE_OFF;
  e2.recalcSongRanges(song);

  const pl = new VoxbyPlayer();
  pl.init(song);
  while (pl.generate() < 1);
  return pl.createAudioBuffer(fakeCtx).getChannelData(0);
}

// The noise oscillator is `2 * Math.random() - 1`, so a constant 0.5 makes it
// exactly zero -- and four of these presets are noise-only, which made them
// render silent and look like a conversion bug. A small deterministic
// generator gives real noise and a repeatable run.
let seed = 12345;
const realRandom = Math.random;
Math.random = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
// The same preset on the v1 player, for a like-for-like level comparison.
// Some of upstream's own presets clip at full velocity -- Bass drum 2 peaks at
// 1.12 in SoundBox -- so an absolute ceiling would fail on a fault the
// conversion did not introduce. What the conversion is answerable for is not
// making anything *louder* than it already was.
function renderV1(rawPreset) {
  const song = {
    rowLen: 4000, patternLen: 8, endPattern: 0, numChannels: 1,
    songData: [{ i: rawPreset.i, p: [1], c: [{ n: [140], f: [] }] }],
  };
  const pl = new MusicPlayer();
  pl.init(song);
  while (pl.generate() < 1);
  return pl.createAudioBuffer(fakeCtx).getChannelData(0);
}

const silent = [], louder = [];
for (const p of playable) {
  seed = 12345;
  const a = renderPreset(p);
  if (rms(a) < 1e-4) silent.push(p.name);
  seed = 12345;
  const before = peak(renderV1(raw.find(r => r.name === p.name)));
  const after = peak(a);
  if (after > before * 1.05 + 0.01) {
    louder.push(`${p.name} (${before.toFixed(2)} -> ${after.toFixed(2)})`);
  }
}
Math.random = realRandom;

check(`every converted preset makes a sound (${playable.length} presets)`,
  silent.length === 0, silent.length ? 'silent: ' + silent.join(', ') : '');
check('no converted preset is louder than the SoundBox original',
  louder.length === 0, louder.length ? louder.join(', ') : '');

// --- a held preset really does hold ----------------------------------------
{
  const p = byName['Base string'];
  const song = e2.makeNewSong();
  // Long enough to get past the attack: this pad fades in over 158^2 * 4 =
  // about 100,000 samples, which is more than two seconds. A shorter render
  // measures a note that has not finished arriving yet.
  song.rowLen = 20000;
  e2.setPatternLength(song, 8);
  song.instruments = [p.voice.slice()];
  const ch = song.channels[0];
  ch.ins = 0; ch.fx = p.fx.slice(); ch.seq[0] = 1;
  ch.pat[0].n[0] = e2.packNote(140, 127, 0);   // no note-off at all
  e2.recalcSongRanges(song);
  const pl = new VoxbyPlayer();
  pl.init(song);
  while (pl.generate() < 1);
  const a = pl.createAudioBuffer(fakeCtx).getChannelData(0);
  const last = a.slice(a.length - 20000);
  check('a held preset with no note-off is still sounding at the end',
    rms(last) > 0.01, `final row rms ${rms(last).toFixed(4)}`);
}

// --- a percussive preset stops on its own ----------------------------------
{
  const p = byName['Hihat 1'];
  const song = e2.makeNewSong();
  song.rowLen = 8000;
  e2.setPatternLength(song, 8);
  song.instruments = [p.voice.slice()];
  const ch = song.channels[0];
  ch.ins = 0;
  // No delay, or its echoes would still be ringing at the end.
  ch.fx = p.fx.slice(); ch.fx[e2.FX_DELAY_AMT] = 0;
  ch.seq[0] = 1;
  ch.pat[0].n[0] = e2.packNote(140, 127, 0);   // no note-off either
  e2.recalcSongRanges(song);
  const pl = new VoxbyPlayer();
  pl.init(song);
  while (pl.generate() < 1);
  const a = pl.createAudioBuffer(fakeCtx).getChannelData(0);
  check('a percussive preset falls silent with no note-off at all',
    rms(a.slice(a.length - 8000)) < 1e-4,
    `final row rms ${rms(a.slice(a.length - 8000)).toExponential(2)}`);
}

// --- convertPreset on its own ----------------------------------------------
{
  // A 28-parameter preset (one predating ENV_EXP_DECAY) must not produce
  // undefined in the slots past it.
  const short = new Array(28).fill(1);
  const c = convertPreset(short, 'DRUMS');
  check('a short preset array converts without undefined parameters',
    c.voice.every(Number.isFinite) && c.fx.every(Number.isFinite));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
