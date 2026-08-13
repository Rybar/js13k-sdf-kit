// Chord flavors and the pad strip: tools/soundbox/chords.js driving
// panels/keyboard.js's pad row and panels/tracker.js's digit-row binding.
// Same technique as test-scale.mjs -- synthesize real KeyboardEvents on
// document, drive the panel's own controls through their handlers, assert on
// state.song -- with real CDP pointer input for the pad hover, which is what
// the piano's chord outline hangs off.
//
// Every expected note below is `offset + state.octave * 12 +
// engine.NOTE_OFFSET` (87), and offset 0 is a C -- so with the default octave
// and the default root, N is the C the pads are built on and everything is
// semitones from there.
import { launch } from '../cdp.mjs';
import { BASE } from '../helpers.mjs';

let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'ok ' : 'FAIL'} ${name}`); };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const b = await launch(BASE + '/soundbox/');

const mousedownOn = sel =>
  b.evaluate(`(() => { document.querySelector(${JSON.stringify(sel)})
    .dispatchEvent(new MouseEvent('mousedown', {bubbles:true}));
    document.dispatchEvent(new MouseEvent('mouseup', {bubbles:true})); })()`);
const keydown = code =>
  b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:${JSON.stringify(code)}, bubbles:true}))`);
const setSelect = (id, v) =>
  b.evaluate(`(() => { const s = document.getElementById(${JSON.stringify(id)}); s.value = ${JSON.stringify(String(v))}; s.onchange(); })()`);
const clickBtn = id => b.evaluate(`document.getElementById(${JSON.stringify(id)}).onclick()`);
const setStep = n => b.evaluate(`(() => { const i = document.getElementById('kb-step'); i.value = ${n}; i.oninput(); })()`);
const selectRow = row => mousedownOn(`#pat-scroll .pat-col:first-child td[data-col="0"][data-row="${row}"]:not(.trk-fx)`);
const rowNotes = row =>
  b.evaluate(`(() => { const s = window.soundbox.state, L = s.song.patternLen, n = s.song.channels[0].pat[0].n;
    return [0,1,2,3].map(c => n[${row} + c * L]); })()`);
const cursorRow = () => b.evaluate(`+document.querySelector('#pat-scroll .pat-col.focused td.cursor').dataset.row`);
// The pads actually on screen -- the slots past the flavor's pad count are
// hidden rather than removed (the buttons are built once, see keyboard.js).
const padsShown = () => b.evaluate(`[...document.querySelectorAll('.kb-pad')].filter(p => !p.hidden).length`);
const padLabels = () =>
  b.evaluate(`[...document.querySelectorAll('.kb-pad')].filter(p => !p.hidden).map(p => p.children[0].textContent)`);
const padRomans = () =>
  b.evaluate(`[...document.querySelectorAll('.kb-pad')].filter(p => !p.hidden).map(p => p.children[1].textContent)`);
const padCenter = i => b.evaluate(`(() => {
  const el = [...document.querySelectorAll('.kb-pad')].filter(p => !p.hidden)[${i}];
  const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
const shadowed = () => b.evaluate(`document.querySelectorAll('.kb-shadow').length`);
const suggested = () =>
  b.evaluate(`[...document.querySelectorAll('.kb-pad.suggest')].filter(p => !p.hidden).map(p => p.children[1].textContent)`);
const setSmooth = on => b.evaluate(`(() => { const c = document.getElementById('kb-smooth'); c.checked = ${on}; c.onchange(); })()`);
const setShape = v => setSelect('kb-shape', v);
const chordName = () => b.evaluate(`document.getElementById('kb-chord-name').textContent`);

try {
  for (let i = 0; i < 50; i++) {
    if (await b.evaluate(`!!window.soundbox`).catch(() => false)) break;
    await new Promise(r => setTimeout(r, 200));
  }
  check('booted', await b.evaluate(`!!window.soundbox`));

  // A pad sounds what it writes, and that goes through the jammer.
  const gate = await b.evaluate(`(() => { const r = document.getElementById('audio-gate-start').getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  await b.click(...gate);

  const N = await b.evaluate(`window.soundbox.state.octave * 12 + window.soundbox.engine.NOTE_OFFSET`);

  // --- the flavor list, and the empty state ---
  // None + the ten genres in chords.js's FLAVORS.
  check('the keyboard header lists None plus every flavor',
    await b.evaluate(`document.querySelectorAll('#kb-flavor option').length`) === 11);
  check('None is first, so the strip starts empty',
    await b.evaluate(`document.querySelector('#kb-flavor option').textContent`) === 'None');
  check('no flavor is set to start with', await b.evaluate(`window.soundbox.state.flavor`) === 0);
  check('so no pads are shown', await padsShown() === 0);
  check('and the strip says what to do instead',
    await b.evaluate(`!document.getElementById('kb-pads-hint').hidden`));

  // --- give channel 0 a pattern to write into, and focus it in pattern mode ---
  await b.evaluate(`window.soundbox.state.song.channels[0].seq[0] = 1; window.soundbox.state.notify()`);
  await mousedownOn('#seq-tbody td[data-col="0"][data-row="0"]');
  await selectRow(0);
  check('pattern edit mode', await b.evaluate(`window.soundbox.state.editMode`) === 'pattern');

  // --- picking a flavor fills the strip and sets the scale it plays over.
  // Pop is major, so its pads are the major key's own triads. ---
  await setSelect('kb-flavor', 1);   // Pop
  check('picking a flavor fills the pad strip', await padsShown() === 8);
  check('and hides the hint', await b.evaluate(`document.getElementById('kb-pads-hint').hidden`));
  check('picking a flavor sets the scale it plays over (Pop -> Major)',
    await b.evaluate(`window.soundbox.state.scaleMode`) === 8);
  check('the pads are the chords of the current key',
    eq(await padLabels(), ['C', 'G', 'Am', 'F', 'Dm', 'Em', 'Gsus4', 'B♭']));
  check('each labelled with the degree it is, so the numeral is learnable',
    eq(await padRomans(), ['I', 'V', 'vi', 'IV', 'ii', 'iii', 'Vsus4', '♭VII']));
  // A plain major triad is spelled by its letter alone -- "CM" is not how
  // anybody writes it -- and a flat degree is spelled downwards: Pop's ♭VII in
  // C is B♭, not the A# a sharps-only table would give (scales.js's FLAT_NAMES).
  check('a flat degree is spelled flat rather than as its sharp enharmonic',
    (await padLabels())[7] === 'B♭');

  // --- the digit row writes pads. 1 is the first pad, and a chord is a row
  // unit: all four note columns at once, from column 0 rightward.
  // Voice leading off for this block, so every chord is in root position and
  // the expected notes are the chord's own intervals; it gets its own block
  // below. ---
  check('voice leading is on by default', await b.evaluate(`window.soundbox.state.smoothVoicing`) === true);
  await setSmooth(false);
  await keydown('Digit1');
  check('a digit writes its pad across the row\'s note columns',
    eq(await rowNotes(0), [N, N + 4, N + 7, 0]));
  check('and names it in the readout', await chordName() === 'C');
  check('and advances the cursor by the edit step', await cursorRow() === 1);
  await selectRow(4);
  await keydown('Digit3');
  check('a different digit is a different pad (3 = vi)',
    eq(await rowNotes(4), [N + 9, N + 12, N + 16, 0]));
  check('named as the chord it is', await chordName() === 'Am');

  // The edit step applies here like every other entry path.
  await setStep(4);
  await selectRow(8);
  await keydown('Digit1');
  check('the edit step applies to pads too', await cursorRow() === 12);
  await setStep(1);

  // --- clicking a pad does exactly what its digit does ---
  await selectRow(16);
  const p3 = await padCenter(3);   // IV
  await b.press(...p3);
  await b.release(...p3);
  check('clicking a pad writes the same chord its digit would',
    eq(await rowNotes(16), [N + 5, N + 9, N + 12, 0]));
  check('and names it', await chordName() === 'F');

  // --- hovering a pad outlines its chord on the piano without writing it.
  // The same shadow the on-screen piano draws on hover, so a chord can be read
  // as a shape before committing to it. ---
  await selectRow(20);
  await b.move(...await padCenter(0));
  check('hovering a pad shadows its notes on the piano', await shadowed() === 3);
  check('and writes nothing', eq(await rowNotes(20), [0, 0, 0, 0]));
  await b.move(...await padCenter(4));   // ii, also a triad
  check('moving to another pad moves the shadow rather than adding to it',
    await shadowed() === 3);
  await b.move(5, 5);
  check('leaving the strip clears the shadow', await shadowed() === 0);

  // --- the root transposes the whole set at once: pads are degrees, not
  // pitches, so one control moves every chord together ---
  await clickBtn('kb-root-up');
  check('the root moves every pad at once',
    eq(await padLabels(), ['C#', 'G#', 'A#m', 'F#', 'D#m', 'Fm', 'G#sus4', 'B']));
  await selectRow(24);
  await keydown('Digit1');
  check('and a pad pressed in the new key writes there',
    eq(await rowNotes(24), [N + 1, N + 5, N + 8, 0]));
  await clickBtn('kb-root-down');

  // --- a digit with no pad behind it keeps its chromatic meaning. Every
  // flavor is 8 pads long, so 9 and 0 fall through to the note rows. ---
  await setSelect('kb-scale', 0);   // chromatic, where the digit row is sharps
  await selectRow(28);
  await keydown('Digit9');
  check('a digit past the end of the pad set is still a sharp',
    eq(await rowNotes(28), [N + 25, 0, 0, 0]));

  // --- with no flavor the digit row is untouched ---
  await setSelect('kb-flavor', 0);
  check('clearing the flavor empties the strip', await padsShown() === 0);
  await selectRow(29);
  await keydown('Digit2');
  check('and the digit row goes back to being sharps',
    eq(await rowNotes(29), [N + 13, 0, 0, 0]));

  // --- the flavors that exist are the point of the feature, so check they
  // are all playable rather than only the one driven above: every pad of
  // every flavor resolves to a real chord with a name and at least 3 notes. ---
  const allFlavors = await b.evaluate(`(() => {
    const s = window.soundbox.state, out = [];
    const flavors = document.querySelectorAll('#kb-flavor option').length;
    const sel = document.getElementById('kb-flavor');
    for (let f = 1; f < flavors; f++) {
      sel.value = String(f); sel.onchange();
      const pads = [...document.querySelectorAll('.kb-pad')].filter(p => !p.hidden);
      out.push({ f, n: pads.length,
                 named: pads.every(p => p.children[0].textContent.length > 0),
                 roman: pads.every(p => p.children[1].textContent.length > 0) });
    }
    sel.value = '0'; sel.onchange();
    return out;
  })()`);
  check('every flavor fills the strip', allFlavors.every(x => x.n >= 6 && x.n <= 10));
  check('every pad of every flavor names its chord', allFlavors.every(x => x.named));
  check('and the degree it is', allFlavors.every(x => x.roman));

  // --- voice leading. Root position for every chord is the loudest tell of
  // beginner chord writing; Smooth places each chord's notes near the ones
  // before them instead. Same chord either way -- the pitch classes are
  // identical, only the register moves.
  // (Rows here are picked out of the ones the blocks above left alone:
  // patternLen is 32, so there is no room to just keep counting up.) ---
  await setSelect('kb-flavor', 1);   // Pop again, and a fresh chord context
  await setSmooth(false);
  await selectRow(1);
  await keydown('Digit1');           // I  = C E G
  await selectRow(2);
  await keydown('Digit4');           // IV = F A C, a fourth up in root position
  const rootPos = await rowNotes(2);
  check('with Smooth off the second chord is in root position',
    eq(rootPos, [N + 5, N + 9, N + 12, 0]));

  await setSmooth(true);
  // Re-picking the flavor resets the chord context, so this pair starts from
  // the same place the Smooth-off pair did. Without it the I below would be
  // voice-led against the IV above and the two runs would not be comparable --
  // which is the whole point of the feature, but not what is under test here.
  await setSelect('kb-flavor', 1);
  await selectRow(5);
  await keydown('Digit1');
  check('the first chord after a reset is in root position, having nothing to lead from',
    eq(await rowNotes(5), [N, N + 4, N + 7, 0]));
  await selectRow(6);
  await keydown('Digit4');
  const smooth = await rowNotes(6);
  const pcs = ns => ns.filter(Boolean).map(n => n % 12).sort();
  check('with Smooth on it is the same chord', eq(pcs(smooth), pcs(rootPos)));
  const nearer = await b.evaluate(`(() => {
    const dist = (a, p) => a.filter(Boolean).reduce((s, n) =>
      s + Math.min(...p.map(q => Math.abs(q - n))), 0);
    const prev = ${JSON.stringify([N, N + 4, N + 7])};
    return dist(${JSON.stringify(smooth)}, prev) < dist(${JSON.stringify(rootPos)}, prev);
  })()`);
  check(`voiced nearer the chord before it (${smooth} vs ${rootPos})`, nearer);
  check('and still inside the playable note range',
    smooth.filter(Boolean).every(n => n >= 1 && n <= 255));

  // The point of searching around each chord's *own* root position rather than
  // around the previous chord: a long progression can't walk off the keyboard.
  // Driven onto one row over and over, since what is under test is the voicing
  // and there aren't twelve spare rows in a 32-row pattern.
  await setSelect('kb-flavor', 10);  // Andalusian, which walks steadily downward
  let low = 999, high = 0;
  for (let i = 0; i < 12; i++) {
    await selectRow(30);
    await keydown(['Digit1', 'Digit2', 'Digit3', 'Digit4'][i % 4]);
    for (const n of (await rowNotes(30)).filter(Boolean)) {
      low = Math.min(low, n); high = Math.max(high, n);
    }
  }
  check(`twelve chords running stay within an octave of where they started (${low}-${high}, N=${N})`,
    low > N - 12 && high < N + 24);

  // --- the suggestion highlight: after a chord, the pads that tend to follow
  // it are marked. A hint, not a restriction -- every other pad still works. ---
  await setSelect('kb-flavor', 1);   // Pop, and resetChordContext with it
  check('nothing is suggested before a chord has been played', (await suggested()).length === 0);
  await selectRow(9);
  await keydown('Digit5');           // ii
  const afterII = await suggested();
  check(`a chord suggests what tends to follow it (ii -> ${afterII})`,
    afterII.length > 0 && afterII.length <= 3);
  check('and a ii suggests its V', afterII.some(r => r === 'V' || r === 'Vsus4'));
  check('a chord never suggests itself', !afterII.includes('ii'));
  await selectRow(10);
  await keydown('Digit2');           // V
  check('the suggestion follows the chord just played, not the one before',
    (await suggested()).includes('I'));
  // Jazz writes its own table where the idiom beats the acoustics.
  await setSelect('kb-flavor', 3);
  await selectRow(13);
  await keydown('Digit1');           // ii7
  check('a flavor with its own moves table uses it (jazz ii -> V, and only V)',
    eq(await suggested(), ['V7']));
  await setSelect('kb-flavor', 1);
  check('changing flavor clears the suggestion, since pad 3 of one set says nothing about pad 3 of another',
    (await suggested()).length === 0);

  // --- wide voicing: the same chord's notes fanned across two octaves instead
  // of packed into one. A bass note with the rest above it, which is how a
  // chord is played with both hands on a keyboard. ---
  await setSelect('kb-flavor', 3);   // Jazz: pad 2 is Imaj7
  await setSmooth(false);
  await setShape('close');
  await selectRow(22);
  await keydown('Digit3');
  const closeI = await rowNotes(22);
  check('a close Imaj7 is stacked in thirds inside an octave',
    eq(closeI, [N, N + 4, N + 7, N + 11]));

  await setShape('wide');
  await selectRow(23);
  await keydown('Digit3');
  const wideI = await rowNotes(23);
  // Every other voice lifted an octave: C E G B becomes C G E' B'.
  check(`the same chord fanned across two octaves (${wideI})`,
    eq(wideI, [N, N + 7, N + 16, N + 23]));
  check('which is nearly two octaves wide', wideI[3] - wideI[0] > 21);
  const pcSet = ns => [...new Set(ns.filter(Boolean).map(n => ((n - N) % 12 + 12) % 12))].sort((a, c) => a - c);
  check('made of exactly the notes the close voicing had, moved',
    eq(pcSet(wideI), pcSet(closeI)));
  check('and named the same, since a voicing is how a chord is played',
    await chordName() === 'Cmaj7');

  // Unlike quartal, wide re-arranges the tones the R/3/5/7 toggles chose, so
  // it stacks on top of them rather than replacing them.
  await b.evaluate(`(() => { const c = document.querySelector('.kb-tone[data-tone="0"]'); c.checked = false; c.onchange(); })()`);
  await selectRow(25);
  await keydown('Digit3');
  const rootless = await rowNotes(25);
  check(`a rootless wide voicing drops the root and fans what is left (${rootless})`,
    !pcSet(rootless).includes(0) && rootless.filter(Boolean).length === 3);
  await b.evaluate(`(() => { const c = document.querySelector('.kb-tone[data-tone="0"]'); c.checked = true; c.onchange(); })()`);
  await setShape('close');

  // --- quartal voicing: the chord restacked in fourths instead of thirds --
  // the wide, open, modal sound. A different question from the R/3/5/7 toggles,
  // which pick tones out of a close voicing; this is built from the mode the
  // chord implies (scales.js's quartalVoicing), so it replaces them. ---
  await setSelect('kb-flavor', 3);   // Jazz: pad 0 is ii7, pad 2 is Imaj7
  await setSmooth(false);
  await setShape('close');
  await selectRow(14);
  await keydown('Digit1');
  const closeII = await rowNotes(14);
  check('a close ii7 is stacked in thirds inside an octave',
    eq(closeII, [N + 2, N + 5, N + 9, N + 12]));

  await setShape('quartal');
  await setSelect('kb-flavor', 3);   // reset the chord context
  await selectRow(15);
  await keydown('Digit1');
  const quartalII = await rowNotes(15);
  // Dm7 in fourths is D-G-C-F, the "So What" chord: three perfect fourths.
  check(`a quartal ii7 is stacked in fourths (${quartalII})`,
    eq(quartalII, [N + 2, N + 7, N + 12, N + 17]));
  const steps = ns => ns.filter(Boolean).slice(1).map((n, i) => n - ns[i]);
  check('every step of the stack is a fourth', steps(quartalII).every(x => x === 5));
  check('and it is much wider than the close voicing',
    quartalII[3] - quartalII[0] > closeII[3] - closeII[0] + 4);
  check('the pad still names the same chord, since a voicing is how a chord is played',
    await chordName() === 'Dm7');

  // A major chord anchors its stack on the third, not the root: the fourth
  // above a major root is its avoid note, while starting a step up is the
  // rootless voicing every pianist reaches for.
  await selectRow(17);
  await keydown('Digit3');           // Imaj7 = Cmaj7
  check('a major chord anchors its stack on the third (Cmaj7 -> E A D G)',
    eq(await rowNotes(17), [N + 4, N + 9, N + 14, N + 19]));

  // Chords a stack of fourths would misrepresent keep their own notes instead,
  // opened out. A dim7 restacked from a mode comes back with a natural fifth --
  // a different chord than the pad says it is.
  await setSelect('kb-flavor', 9);   // Spooky: pad 3 is vii°7
  await selectRow(18);
  await keydown('Digit4');
  const dim = await rowNotes(18);
  const pcOf = ns => new Set(ns.filter(Boolean).map(n => ((n - N) % 12 + 12) % 12));
  check(`a diminished chord keeps its own notes rather than being restacked (${dim})`,
    eq([...pcOf(dim)].sort((a, c) => a - c), [2, 5, 8, 11]));
  check('and is still opened out wide', dim[3] - dim[0] > 12);

  // Smoothing may move a quartal stack, but never take it apart: the shape is
  // the whole reason for asking for one.
  await setSmooth(true);
  await setSelect('kb-flavor', 3);
  await selectRow(19);
  await keydown('Digit3');           // Imaj7, nothing to lead from
  await selectRow(21);
  await keydown('Digit1');           // ii7, voice-led
  const led = await rowNotes(21);
  check(`smoothing moves a quartal stack without inverting it (${led})`,
    steps(led).every(x => x === 5));
  await setShape('close');
  await setSmooth(true);

  // --- none of this is song data. How a chord is voiced is a per-user habit
  // and is remembered; the flavor itself is not, because picking one sets the
  // scale, and reloading into someone else's flavor is not what a fresh boot
  // should mean (submodule 9cd87f7). ---
  await setSelect('kb-flavor', 2);
  const prefs = JSON.parse(await b.evaluate(`localStorage.getItem('soundbox-prefs')`));
  check(`voicing settings persist as preferences (${JSON.stringify(prefs)})`,
    prefs.voicing === 'close' && prefs.smoothVoicing === true);
  check('the flavor does not persist', prefs.flavor === undefined);

  console.log('console:', b.consoleMsgs.length ? b.consoleMsgs : '(clean)');
  if (b.consoleMsgs.length) fail++;
} finally {
  await b.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
