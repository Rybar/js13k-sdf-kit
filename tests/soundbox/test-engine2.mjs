// Milestone 4 of plans/voxby-synth-v2.md: the v2 data model in
// tools/soundbox/engine2.js. Pure Node -- no browser, no tools server.
//
// The model is proven before any panel is wired to it, the same way the player
// was proven before the model. The strongest check here is the last one: a
// SoundBox song, converted and rendered through the v2 player, must sound like
// the original rendered through the v1 player.
// engine2's share links deflate their payload through the `fflate` global the
// editor page loads. Node has the same algorithm in zlib -- fflate's
// deflateSync/inflateSync are raw DEFLATE, with no zlib header, which is what
// deflateRawSync/inflateRawSync produce. Stubbing it here rather than skipping
// the share-link checks keeps them testing the real code path.
import { deflateRawSync, inflateRawSync } from 'node:zlib';
globalThis.fflate = {
  deflateSync: (u8) => new Uint8Array(deflateRawSync(u8, { level: 9 })),
  inflateSync: (u8) => new Uint8Array(inflateRawSync(u8)),
};

import * as e2 from '../../tools/soundbox/engine2.js';
import MusicPlayer from '../../src/js/core/musicplayer.js';
import VoxbyPlayer from '../../src/js/core/voxby.js';
import v1tada from '../../tools/soundbox/songs/tada.js';
import v1glitch from '../../tools/soundbox/songs/super-glitch-box.js';

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
};

// ---------------------------------------------------------------------------
// A — a new song has the shape every panel will assume
// ---------------------------------------------------------------------------
{
  const s = e2.makeNewSong();
  check('a new song has one instrument in the pool', s.instruments.length === 1);
  check('an instrument is 17 numbers', s.instruments[0].length === e2.NUM_INSTR_PARAMS);
  check('a channel strip is 13 numbers', s.channels[0].fx.length === e2.NUM_FX_PARAMS);
  check('every channel slot exists, dense', s.channels.length === e2.MAX_CHANNELS);
  check('a pattern holds four note columns',
    s.channels[0].pat[0].n.length === s.patternLen * 4);
  check('a pattern holds a command and a value per note slot',
    s.channels[0].pat[0].e.length === s.patternLen * 8);
  check('the first channel starts on pattern 1', s.channels[0].seq[0] === 1);
}

// ---------------------------------------------------------------------------
// B — note packing round-trips, and 0 fields mean "unchanged"
// ---------------------------------------------------------------------------
{
  const n = e2.packNote(140, 96, 3);
  check('a packed note keeps its pitch', e2.pitchOf(n) === 140);
  check('a packed note keeps its velocity', e2.velOf(n) === 96);
  check('a packed note keeps its instrument', e2.insOf(n) === 3);

  const plain = e2.packNote(140);
  check('a plain note is just its pitch', plain === 140);
  check('a plain note reports velocity 0, meaning unchanged', e2.velOf(plain) === 0);
  check('a plain note reports instrument -1, meaning unchanged', e2.insOf(plain) === -1);

  check('instrument 0 is distinguishable from unspecified',
    e2.insOf(e2.packNote(140, 0, 0)) === 0);
  check('a packed note never collides with the note-off sentinel',
    e2.packNote(140, 127, 63) !== e2.NOTE_OFF);
}

// ---------------------------------------------------------------------------
// C — resizing patterns keeps each column's data in its own column
// ---------------------------------------------------------------------------
{
  const s = e2.makeNewSong();
  const pat = s.channels[0].pat[0];
  for (let col = 0; col < 4; col++) {
    pat.n[e2.noteSlot(32, 5, col)] = 100 + col;
    pat.e[e2.fxSlot(32, 5, col)] = e2.GATE;
    pat.e[e2.fxSlot(32, 5, col) + 1] = 4;
  }
  e2.setPatternLength(s, 16);
  const now = s.channels[0].pat[0];
  let ok = true;
  for (let col = 0; col < 4; col++) {
    if (now.n[e2.noteSlot(16, 5, col)] !== 100 + col) ok = false;
    if (now.e[e2.fxSlot(16, 5, col)] !== e2.GATE) ok = false;
    if (now.e[e2.fxSlot(16, 5, col) + 1] !== 4) ok = false;
  }
  check('shrinking a pattern moves every column, not just the array', ok);
  check('the arrays are resized to match', now.n.length === 64 && now.e.length === 128);

  e2.setPatternLength(s, 32);
  check('growing back keeps what survived',
    s.channels[0].pat[0].n[e2.noteSlot(32, 5, 2)] === 102);
}

// ---------------------------------------------------------------------------
// D — derived ranges follow the sequence
// ---------------------------------------------------------------------------
{
  const s = e2.makeNewSong();
  s.channels[3].seq[7] = 2;
  e2.recalcSongRanges(s);
  check('numChannels follows the highest channel used', s.numChannels === 4);
  check('endPattern follows the last sequence row used', s.endPattern === 7);
}

// ---------------------------------------------------------------------------
// E — the instrument pool refuses a removal that would corrupt a note
// ---------------------------------------------------------------------------
{
  const s = e2.makeNewSong();
  const a = e2.addInstrument(s), b = e2.addInstrument(s);
  check('adding returns the new index', a === 1 && b === 2);

  s.channels[0].pat[0].n[0] = e2.packNote(140, 0, 2);
  check('removing an instrument a note names is refused',
    e2.removeInstrument(s, 2) === false && s.instruments.length === 3);

  check('removing an unused instrument works', e2.removeInstrument(s, 1) === true);
  check('the note that named instrument 2 now names 1',
    e2.insOf(s.channels[0].pat[0].n[0]) === 1,
    `pool is ${s.instruments.length} long`);
  check('the note keeps its pitch through the renumber',
    e2.pitchOf(s.channels[0].pat[0].n[0]) === 140);

  const s2 = e2.makeNewSong();
  s2.channels[5].ins = 0;
  check("a channel's default instrument also blocks a removal",
    e2.removeInstrument(s2, 0) === false);
}

// ---------------------------------------------------------------------------
// F — export and re-import round-trip
// ---------------------------------------------------------------------------
const evalExport = text => {
  const body = text.slice(text.indexOf('export default') + 14).trim().replace(/;$/, '');
  return eval('(' + body + ')');
};

function buildSample() {
  const s = e2.makeNewSong();
  e2.addInstrument(s);
  s.instruments[1][e2.ENV_SUSTAIN_LEVEL] = 0;
  s.channels[0].seq[0] = 1;
  s.channels[0].seq[1] = 1;
  s.channels[1].seq[0] = 1;
  s.channels[1].ins = 1;
  const p0 = s.channels[0].pat[0];
  p0.n[e2.noteSlot(32, 0, 0)] = e2.packNote(140, 100, 1);
  p0.n[e2.noteSlot(32, 8, 0)] = e2.NOTE_OFF;
  p0.e[e2.fxSlot(32, 0, 0)] = e2.SLIDE;
  p0.e[e2.fxSlot(32, 0, 0) + 1] = -16;
  p0.e[e2.fxSlot(32, 4, 1)] = e2.TEMPO;
  p0.e[e2.fxSlot(32, 4, 1) + 1] = 3000;
  s.channels[1].pat[0].n[e2.noteSlot(32, 2, 3)] = e2.packNote(150);
  e2.recalcSongRanges(s);
  return s;
}

{
  const s = buildSample();
  const back = e2.songFromJS(evalExport(e2.songToJS(s)));
  check('the export re-imports', !!back);
  check('rowLen, patternLen and channel count survive the round trip',
    back.rowLen === s.rowLen && back.patternLen === s.patternLen
    && back.numChannels === s.numChannels && back.endPattern === s.endPattern);
  check('the instrument pool survives',
    JSON.stringify(back.instruments) === JSON.stringify(s.instruments));
  check('a negative effect value survives the round trip',
    back.channels[0].pat[0].e[e2.fxSlot(32, 0, 0) + 1] === -16,
    'holes must not swallow a signed slide rate');
  check('notes, effects and the note-off sentinel survive',
    JSON.stringify(back.channels[0].pat[0]) === JSON.stringify(s.channels[0].pat[0]));
  check('a second channel and its default instrument survive',
    back.channels[1].ins === 1
    && back.channels[1].pat[0].n[e2.noteSlot(32, 2, 3)] === 150);
  check('the export marks itself as needing the v2 player',
    e2.songToJS(s).includes('voxby.js'));
}

// ---------------------------------------------------------------------------
// G — share links round-trip
// ---------------------------------------------------------------------------
{
  const s = buildSample();
  const back = e2.urlDataToSong(e2.songToURLData(s));
  check('a share link re-imports', !!back);
  check('a share link keeps the notes and effects',
    JSON.stringify(back.channels[0].pat[0]) === JSON.stringify(s.channels[0].pat[0]));
  check('a share link is URL-safe',
    !/[+/=]/.test(e2.songToURLData(s)));
  check('a corrupt share link returns undefined, not a throw',
    e2.urlDataToSong('not-base64-at-all!!') === undefined);
}

// ---------------------------------------------------------------------------
// H — converting a SoundBox song
// ---------------------------------------------------------------------------
const fakeCtx = {
  createBuffer(channels, len) {
    const data = [];
    for (let i = 0; i < channels; i++) data.push(new Float32Array(len));
    return { getChannelData: i => data[i] };
  },
};
function renderWith(Player, song) {
  const p = new Player();
  p.init(structuredClone(song));
  while (p.generate() < 1);
  const b = p.createAudioBuffer(fakeCtx);
  return b.getChannelData(0);
}
const rms = a => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * a[i];
  return Math.sqrt(s / a.length);
};

{
  const v2 = e2.convertV1(v1tada);
  check('a converted song has one instrument per source channel',
    v2.instruments.length === v1tada.numChannels,
    `${v2.instruments.length} instruments for ${v1tada.numChannels} channels`);
  check('the converted envelope holds at full level until its gate',
    v2.instruments[0][e2.ENV_DECAY] === 0
    && v2.instruments[0][e2.ENV_SUSTAIN_LEVEL] === 255);
  check('the channel strip is the old parameters 16 to 28',
    JSON.stringify(v2.channels[0].fx) === JSON.stringify(v1tada.songData[0].i.slice(16, 29)));

  // Every converted note carries a GATE, because that is what reproduces v1's
  // fixed note length.
  const pat = v2.channels[0].pat[0];
  let noteCount = 0, gated = 0;
  for (let k = 0; k < pat.n.length; k++) {
    if (pat.n[k]) { noteCount++; if (pat.e[k * 2] === e2.GATE) gated++; }
  }
  check('every converted note gets a gate length', noteCount > 0 && gated === noteCount,
    `${gated} of ${noteCount} notes`);
}

// The real test: does it still sound like the song? A fractional gate makes
// this exact rather than merely close, so the bar is 1% -- tight enough that
// rounding the gate back to whole rows would fail it loudly.
for (const [name, song] of [['tada', v1tada], ['super-glitch-box', v1glitch]]) {
  const before = rms(renderWith(MusicPlayer, song));
  const after = rms(renderWith(VoxbyPlayer, e2.convertV1(song)));
  const rel = Math.abs(after - before) / before;
  check(`${name}: converted and replayed on v2, the level matches within 1%`,
    rel < 0.01, `${before.toFixed(6)} -> ${after.toFixed(6)} (${(rel * 100).toFixed(2)}%)`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
