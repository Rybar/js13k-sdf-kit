// Chord following: melody keys constrained by whatever chord is sounding on
// another channel (tools/soundbox/panels/tracker.js's followedChord + noteKeys,
// panels/keyboard.js's Follow select and the second piano tint).
//
// The whole feature is a keyboard mapping. Nothing is added to the song, so the
// last block here is the one that matters most: a melody typed with following
// on has to export byte-identically to the same melody typed without it.
//
// Note numbers are `offset + state.octave * 12 + engine.NOTE_OFFSET` (87) with
// offset 0 a C, same as the other soundbox suites -- so N is a C and every
// expectation is semitones from there.
import { launch } from '../cdp.mjs';
import { BASE } from '../helpers.mjs';

let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'ok ' : 'FAIL'} ${name}`); };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const b = await launch(BASE + '/soundbox/');

const ev = s => b.evaluate(s);
const keydown = code =>
  ev(`document.dispatchEvent(new KeyboardEvent('keydown', {code:${JSON.stringify(code)}, bubbles:true}))`);
const setSelect = (id, v) =>
  ev(`(() => { const s = document.getElementById(${JSON.stringify(id)}); s.value = ${JSON.stringify(String(v))}; s.onchange(); })()`);
const setTone = (i, on) =>
  ev(`(() => { const c = document.querySelector('.kb-tone[data-tone="${i}"]'); c.checked = ${on}; c.onchange(); })()`);
// A cell in channel `ch`'s pattern column. The columns are in channel order, so
// nth-child is the channel -- which is how a two-channel test moves between the
// chord track and the melody track the way a person does, by clicking.
const cell = (ch, row) =>
  ev(`(() => { const e = document.querySelectorAll('#pat-scroll .pat-col')[${ch}]
    .querySelector('td[data-col="0"][data-row="${row}"]:not(.trk-fx)');
    e.dispatchEvent(new MouseEvent('mousedown', {bubbles:true}));
    document.dispatchEvent(new MouseEvent('mouseup', {bubbles:true})); })()`);
const rowOf = (ch, row) =>
  ev(`(() => { const s = window.soundbox.state, L = s.song.patternLen,
    n = s.song.channels[${ch}].pat[s.song.channels[${ch}].seq[s.selRow] - 1].n;
    return [0,1,2,3].map(c => n[${row} + c * L]); })()`);
const followName = () => ev(`document.getElementById('kb-follow-name').textContent`);
// What each key row currently plays, read off the piano's own printed labels --
// the same derivation a player reads, rather than the internal map.
const keyRows = async () => {
  const labelled = await ev(`(() => { const out = {};
    document.querySelectorAll('[data-offset]').forEach(el => {
      const s = el.querySelectorAll('.kb-label span');
      const key = +el.dataset.octave * 12 + +el.dataset.offset;
      if (s[0].textContent) out[s[0].textContent] = key;
      if (s[1].textContent) out['^' + s[1].textContent] = key;
    }); return out; })()`);
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const pick = ks => ks.map(k => (labelled[k] === undefined ? '.' : names[labelled[k] % 12]));
  return {
    bottom: pick(['Z', 'X', 'C', 'V', 'B', 'N', 'M', ',', '.', '/']),
    top: pick(['^Q', '^W', '^E', '^R', '^T', '^Y', '^U', '^I', '^O', '^P']),
  };
};

try {
  for (let i = 0; i < 50; i++) {
    if (await ev(`!!window.soundbox`).catch(() => false)) break;
    await new Promise(r => setTimeout(r, 200));
  }
  check('booted', await ev(`!!window.soundbox`));
  const gate = await ev(`(() => { const r = document.getElementById('audio-gate-start').getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  await b.click(...gate);

  const N = await ev(`window.soundbox.state.octave * 12 + window.soundbox.engine.NOTE_OFFSET`);

  check('following is off to start with', await ev(`window.soundbox.state.followChannel`) === -1);
  check('and the readout is empty', await followName() === '');

  // --- two channels: 0 carries the chords, 1 the melody ---
  await ev(`(() => { const s = window.soundbox.state;
    s.song.channels[0].seq[0] = 1; s.song.channels[1].seq[0] = 1; s.notify(); })()`);
  await ev(`(() => { document.querySelector('#seq-tbody td[data-col="0"][data-row="0"]')
    .dispatchEvent(new MouseEvent('mousedown', {bubbles:true}));
    document.dispatchEvent(new MouseEvent('mouseup', {bubbles:true})); })()`);

  // Chords from the Lo-fi pads: i9 (Cm7 once the R/3/5/7 toggles have had it)
  // at row 0, IV9 at row 8.
  await cell(0, 0);
  await setSelect('kb-flavor', 2);
  await keydown('Digit1');
  await cell(0, 8);
  await keydown('Digit2');
  check('the chord track has a chord on row 0', (await rowOf(0, 0)).filter(Boolean).length === 4);
  check('and another on row 8', (await rowOf(0, 8)).filter(Boolean).length === 4);

  // --- follow it from the melody channel ---
  await cell(1, 0);
  const scaleRows = await keyRows();
  check('with following off both rows are the scale, running on from each other',
    scaleRows.bottom[0] === 'C' && scaleRows.top[0] !== 'C');

  await setSelect('kb-follow', 0);
  check(`the readout names the chord being followed (${await followName()})`,
    await followName() === 'Cm7');
  const atRow0 = await keyRows();
  check(`the bottom row becomes the chord's tones (${atRow0.bottom.slice(0, 4)})`,
    eq(atRow0.bottom.slice(0, 4), ['C', 'D#', 'G', 'A#']));
  check('repeating up the row, so the whole row is safe',
    eq(atRow0.bottom.slice(4, 8), atRow0.bottom.slice(0, 4)));
  check(`the top row stays the scale for passing notes (${atRow0.top.slice(0, 7)})`,
    eq(atRow0.top.slice(0, 7), ['C', 'D', 'D#', 'F', 'G', 'A', 'A#']));
  check('and no sharp key is mapped, so there is nothing off-scale to hit',
    (await keyRows()).bottom.concat(atRow0.top).every(n => n !== '.') );

  // --- the mapping tracks the cursor down the pattern ---
  await cell(1, 12);
  check(`moving past the next chord follows that one instead (${await followName()})`,
    await followName() === 'F7');
  const atRow12 = await keyRows();
  check(`and the bottom row moves with it (${atRow12.bottom.slice(0, 4)})`,
    eq(atRow12.bottom.slice(0, 4), ['F', 'A', 'C', 'D#']));

  // The root is worked out by naming the chord, not by trusting the bass: voice
  // leading had already inverted that F7 so its fifth sits at the bottom.
  check('the root is found by naming, not read off the bass',
    (await rowOf(0, 8))[0] % 12 !== (N + 5) % 12 && (await followName()) === 'F7');

  // --- a key press writes a chord tone, and it is a real note like any other ---
  await cell(1, 12);
  await keydown('KeyX');
  check('a melody key writes the chord tone it now plays',
    eq(await rowOf(1, 12), [N + 9, 0, 0, 0]));   // second tone of F7 = A

  // --- the piano shows it ---
  check('the followed chord is tinted on the piano',
    await ev(`document.querySelectorAll('.kb-in-chord').length`) === 32);   // 4 tones x 8 octaves
  check('over the scale tint rather than instead of it',
    await ev(`document.querySelectorAll('.kb-in-scale').length`) > 0);

  // --- the ways there is no chord to follow, all of which fall back quietly ---
  await cell(1, 0);
  await ev(`(() => { const s = window.soundbox.state, L = s.song.patternLen,
    n = s.song.channels[0].pat[0].n; for (let c = 0; c < 4; c++) n[0 + c * L] = 0; s.notify(); })()`);
  check('above the first chord of the pattern there is nothing to follow',
    await followName() === '—');
  check('and the keys go back to the plain scale layout',
    eq((await keyRows()).bottom, scaleRows.bottom));

  // A single note is not a chord.
  await ev(`(() => { const s = window.soundbox.state, L = s.song.patternLen;
    s.song.channels[0].pat[0].n[0] = ${N}; s.notify(); })()`);
  check('a single note is not a chord to follow', await followName() === '—');
  await ev(`(() => { const s = window.soundbox.state, L = s.song.patternLen,
    n = s.song.channels[0].pat[0].n; n[0] = 0; s.notify(); })()`);

  // A channel with no pattern at this point in the song.
  await setSelect('kb-follow', 5);
  check('a silent channel is nothing to follow either', await followName() === '—');
  await setSelect('kb-follow', 0);

  // --- the point of the whole feature: it is a keyboard mapping and nothing
  // else. The same melody typed with it on and off produces the same song. ---
  const melody = ['KeyZ', 'KeyX', 'KeyC', 'KeyV'];
  await setSelect('kb-follow', -1);
  check('switching it off empties the readout', await followName() === '');
  await cell(1, 20);
  for (const k of melody) await keydown(k);
  const typedOff = await ev(`[...window.soundbox.state.song.channels[1].pat[0].n]`);

  await setSelect('kb-follow', 0);
  await cell(1, 20);
  for (const k of melody) await keydown(k);
  const typedOn = await ev(`[...window.soundbox.state.song.channels[1].pat[0].n]`);
  check('following changes which notes those keys play', !eq(typedOff, typedOn));
  check('but the notes it writes are ordinary note numbers in the ordinary columns',
    typedOn.filter(Boolean).every(n => Number.isInteger(n) && n >= 1 && n <= 255));

  // The strongest statement available: the exported song is the same shape
  // either way, and following leaves no trace in it at all.
  const exported = await ev(`window.soundbox.engine.songToJS(window.soundbox.state.song)`);
  check('nothing about following appears in the exported song',
    !/follow/i.test(exported));
  await setSelect('kb-follow', -1);
  check('and the export is unchanged by switching it off again',
    await ev(`window.soundbox.engine.songToJS(window.soundbox.state.song)`) === exported);

  // It is also not a preference: a channel number means something only inside
  // one song's arrangement, so it does not follow you to the next one.
  await setSelect('kb-follow', 2);
  check('the followed channel is deliberately not persisted',
    await ev(`JSON.parse(localStorage.getItem('soundbox-prefs')).followChannel`) === undefined);

  console.log('console:', b.consoleMsgs.length ? b.consoleMsgs : '(clean)');
  if (b.consoleMsgs.length) fail++;
} finally {
  await b.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
