// Scale + chord note input:
// tools/soundbox/scales.js driving panels/tracker.js's note entry and
// panels/keyboard.js's header controls. Same technique as test-tracker.mjs --
// synthesize real KeyboardEvents on document, drive the panel's own controls
// through their handlers, assert on state.song.
//
// The one thing worth stating up front, because every expected note below
// depends on it: a note number is `offset + state.octave * 12 +
// engine.NOTE_OFFSET` (87), and offset 0 is a C. So with the default octave
// the base note N below is a C, and everything is measured in semitones from
// there.
import { launch } from '../cdp.mjs';
import { BASE } from '../helpers.mjs';

let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'ok ' : 'FAIL'} ${name}`); };

const b = await launch(BASE + '/soundbox/');

const mousedownOn = sel =>
  b.evaluate(`document.querySelector(${JSON.stringify(sel)}).dispatchEvent(new MouseEvent('mousedown', {bubbles:true}))`);
const keydown = code =>
  b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:${JSON.stringify(code)}, bubbles:true}))`);
const keyup = code =>
  b.evaluate(`document.dispatchEvent(new KeyboardEvent('keyup', {code:${JSON.stringify(code)}, bubbles:true}))`);
// A note key press is keydown+keyup: panels/keyboard.js's physical-key
// highlight never clears without the release.
const play = async code => { await keydown(code); await keyup(code); };

const setScale = i => b.evaluate(`(() => { const s = document.getElementById('kb-scale'); s.value = ${i}; s.onchange(); })()`);
const clickBtn = id => b.evaluate(`document.getElementById(${JSON.stringify(id)}).onclick()`);
const setChord = on => b.evaluate(`(() => { const c = document.getElementById('kb-chord'); c.checked = ${on}; c.onchange(); })()`);
const setTone = (i, on) => b.evaluate(`(() => { const c = document.querySelector('.kb-tone[data-tone="${i}"]'); c.checked = ${on}; c.onchange(); })()`);
const selectRow = row => mousedownOn(`#pat-scroll .pat-col:first-child td[data-col="0"][data-row="${row}"]:not(.trk-fx)`);

try {
  for (let i = 0; i < 50; i++) {
    if (await b.evaluate(`!!window.soundbox`).catch(() => false)) break;
    await new Promise(r => setTimeout(r, 200));
  }
  check('booted', await b.evaluate(`!!window.soundbox`));

  // Dismiss the audio gate with a real trusted click, same as test-tracker.mjs
  // -- note entry previews through the jammer, which needs a resumed context.
  const gateBtn = await b.evaluate(`(() => { const r = document.getElementById('audio-gate-start').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  await b.click(...gateBtn);

  // Chromatic (off) + the 8 scales in scales.js's SCALES.
  check('the keyboard header lists Chromatic plus every scale',
    await b.evaluate(`document.querySelectorAll('#kb-scale option').length`) === 9);
  // Appended after the rest rather than filed with the other 7-note modes, so
  // that every already-saved state.scaleMode keeps pointing at its own scale.
  check('plain Major is the last one, after the modes',
    await b.evaluate(`[...document.querySelectorAll('#kb-scale option')].pop().textContent`) === 'Major');
  check('scale input defaults to off (Chromatic)', await b.evaluate(`window.soundbox.state.scaleMode`) === 0);
  check('chord input defaults to off', await b.evaluate(`window.soundbox.state.chordOn`) === false);

  // --- give channel 0 a pattern to type into, and focus its first row ---
  await b.evaluate(`window.soundbox.state.song.channels[0].seq[0] = 1; window.soundbox.state.notify()`);
  await mousedownOn('#seq-tbody td[data-col="0"][data-row="0"]');
  await keydown('Tab');
  await selectRow(0);

  const octave = await b.evaluate(`window.soundbox.state.octave`);
  const N = octave * 12 + 87;   // the C at the current octave
  // The four note columns of one pattern row -- the data model has always
  // held these (n[row + col*patternLen]); chord entry is the input half.
  const rowNotes = row => b.evaluate(`(() => {
    const s = window.soundbox.state.song, c = s.channels[0].pat[0];
    return [0, 1, 2, 3].map(k => c.n[${row} + k * s.patternLen]);
  })()`);
  const eq = (a, expected) => JSON.stringify(a) === JSON.stringify(expected);

  // --- chromatic mapping is untouched with both features off ---
  await play('KeyZ');
  check('chromatic layout still writes one note in column 0', eq(await rowNotes(0), [N, 0, 0, 0]));

  // --- scale mode: minor pentatonic (SCALES index 1, [0,3,5,7,10]).
  // Degrees run continuously across Z-M then Q-P, so KeyX is degree 1 (+3)
  // and KeyQ is degree 10, an octave and a half up (2 octaves of a 5-note
  // scale = +24). ---
  await setScale(1);
  await selectRow(1);
  await play('KeyX');
  check(`minor pentatonic maps KeyX to scale degree 1 (+3 semitones)`, eq(await rowNotes(1), [N + 3, 0, 0, 0]));
  await selectRow(2);
  await play('KeyQ');
  check('the top key row continues the degree numbering rather than repeating it (KeyQ = degree 10 = +24)',
    eq(await rowNotes(2), [N + 24, 0, 0, 0]));
  await selectRow(3);
  await play('KeyS');   // a black key in the chromatic layout
  check('the sharp keys of the chromatic layout go unmapped in scale mode', eq(await rowNotes(3), [0, 0, 0, 0]));

  // --- root transpose is independent of the octave selector ---
  await clickBtn('kb-root-up');
  await clickBtn('kb-root-up');
  check('root transpose reads out as a note name', await b.evaluate(`document.getElementById('kb-root').textContent`) === 'D');
  await selectRow(4);
  await play('KeyZ');
  check('transposing the root shifts the whole scale in half steps', eq(await rowNotes(4), [N + 2, 0, 0, 0]));
  await clickBtn('kb-oct-up');
  await selectRow(5);
  await play('KeyZ');
  check('the octave buttons still move the whole key set on top of the transpose',
    eq(await rowNotes(5), [N + 2 + 12, 0, 0, 0]));
  await clickBtn('kb-oct-down');
  await clickBtn('kb-root-down');
  await clickBtn('kb-root-down');

  // --- the on-screen piano shows which keys are in the scale ---
  check('every octave of the scale is tinted on the on-screen piano (5 notes x 8 octaves)',
    await b.evaluate(`document.querySelectorAll('.kb-in-scale').length`) === 40);
  await setScale(0);
  check('no keys are tinted with the scale off',
    await b.evaluate(`document.querySelectorAll('.kb-in-scale').length`) === 0);

  // --- chord mode, no scale: nothing to harmonize with, so a note key
  // writes the bare note and the digit row keeps its chromatic meaning ---
  await setChord(true);
  await selectRow(6);
  await play('KeyQ');   // chromatic KeyQ = offset 12, the C an octave up
  check('with no scale, a note key alone still writes just that note', eq(await rowNotes(6), [N + 12, 0, 0, 0]));
  await selectRow(8);
  await play('Digit2');
  check('and a digit is a sharp, not a chord quality', eq(await rowNotes(8), [N + 13, 0, 0, 0]));

  // --- voicing toggles: drop the root, pack what's left to the left ---
  await setScale(5);   // Dorian, whose chord on the root is an m7
  await setTone(0, false);
  await selectRow(11);
  await play('KeyZ');
  check('a rootless voicing writes 3rd/5th/7th packed into columns 0-2',
    eq(await rowNotes(11), [N + 3, N + 7, N + 10, 0]));
  await setTone(0, true);
  await setScale(0);

  // --- which toggle a chord tone answers to is its *function* in the stack,
  // not its index in the chord's array. Positionally, add9's fourth tone
  // consulted the "7" toggle and the 9/11/13 toggles could never fire at all.
  // No UI path reaches an extended chord yet, so this asks scales.js direct. ---
  check('a chord tone maps to the voicing slot it functions as',
    eq(await b.evaluate(`[0, 4, 7, 14, 17, 21].map(window.soundbox.scales.slotOf)`), [0, 1, 2, 4, 5, 6]));
  check('the altered fifths and the sus\'d third map by function too',
    eq(await b.evaluate(`[5, 6, 8, 9].map(window.soundbox.scales.slotOf)`), [1, 2, 2, 3]));
  check('the quality table is keyed by name now the digit row no longer binds it',
    await b.evaluate(`JSON.stringify(window.soundbox.scales.QUALITIES.maj7)`) === '["maj7",[0,4,7,11]]');
  check('and the two harmonic-minor qualities are in it rather than a second table',
    await b.evaluate(`!!window.soundbox.scales.QUALITIES.mMaj7 && !!window.soundbox.scales.QUALITIES.maj7s5`));

  // --- chord mode + scale: one keypress, quality from the scale. Dorian
  // (SCALES index 5) on its own root is a minor 7th. ---
  await setScale(5);
  await selectRow(12);
  await play('KeyZ');
  check('a scale chord takes its quality from the scale in one keypress (Dorian degree 0 = m7)',
    eq(await rowNotes(12), [N, N + 3, N + 7, N + 10]));
  check('and names it', await b.evaluate(`document.getElementById('kb-chord-name').textContent`) === 'Cm7');
  await selectRow(13);
  await play('KeyV');   // degree 3 of Dorian
  check('a different scale degree gives a different quality for free (Dorian degree 3 = dominant 7th)',
    eq(await rowNotes(13), [N + 5, N + 9, N + 12, N + 15]));

  // --- hovering a key shadows the chord it would enter (still Dorian +
  // chord mode from above). The shadow is its own class, not the `active`
  // one a struck key uses, so all three signals (scale tint, chord shadow,
  // key lit) can land on one key without fighting. ---
  const hoverKey = offset =>
    b.evaluate(`document.querySelector('[data-octave="${octave}"][data-offset="${offset}"]').dispatchEvent(new MouseEvent('mouseover', {bubbles:true}))`);
  const shadowed = () => b.evaluate(`[...document.querySelectorAll('.kb-shadow')].map(el => +el.dataset.octave * 12 + +el.dataset.offset).sort((a, b) => a - b)`);
  await hoverKey(0);
  check(`hovering a root shadows the whole chord on the piano (${await shadowed()})`,
    eq(await shadowed(), [octave * 12, octave * 12 + 3, octave * 12 + 7, octave * 12 + 10]));
  check('the shadow does not use the struck-key highlight',
    await b.evaluate(`document.querySelectorAll('.kb-shadow.active').length`) === 0);
  await hoverKey(5);
  check('hovering a different root moves the shadow rather than adding to it',
    (await shadowed()).length === 4);
  await b.evaluate(`document.getElementById('kb-piano').dispatchEvent(new MouseEvent('mouseleave', {bubbles:true}))`);
  check('leaving the piano clears the shadow', (await shadowed()).length === 0);
  await setChord(false);
  await hoverKey(0);
  check('nothing is shadowed with chord mode off', (await shadowed()).length === 0);
  await setChord(true);

  // --- the two scales added after the first cut. Blues is the minor
  // pentatonic plus a flat 5th, so its 6 notes put KeyV (degree 3) on the
  // ♭5 -- the note the plain pentatonic doesn't have. Natural minor is a
  // plain m7 on its own root, like Dorian, but differs at degree 3. ---
  await setChord(false);
  await setScale(3);   // Blues
  await selectRow(14);
  await play('KeyV');
  check('the blues scale puts the flat 5th on degree 3', eq(await rowNotes(14), [N + 6, 0, 0, 0]));
  check('all 6 blues notes are tinted across the piano',
    await b.evaluate(`document.querySelectorAll('.kb-in-scale').length`) === 48);
  await setScale(4);   // Natural minor
  await selectRow(15);
  await play('KeyN');   // degree 5 -- the 6th of the scale
  check('natural minor has a flat 6th (+8) where Dorian has a natural one (+9)',
    eq(await rowNotes(15), [N + 8, 0, 0, 0]));
  await setChord(true);
  await selectRow(16);
  await play('KeyZ');
  check('a natural-minor chord on the root is an m7', eq(await rowNotes(16), [N, N + 3, N + 7, N + 10]));

  // --- harmony from the parent scale: the scales with fewer than 7 notes
  // build chords from the 7-note scale they're carved out of, so stacking
  // every other degree stays tertian instead of collapsing into 4ths. The
  // chord tones are deliberately notes the key rows can't reach. ---
  await setScale(1);   // Minor pentatonic -> natural minor
  await selectRow(17);
  await play('KeyZ');
  check('a minor-pentatonic chord is a real m7, not a stack of 4ths',
    eq(await rowNotes(17), [N, N + 3, N + 7, N + 10]));
  check('and names it', await b.evaluate(`document.getElementById('kb-chord-name').textContent`) === 'Cm7');
  await selectRow(18);
  await play('KeyX');   // degree 1 -- the minor 3rd, bIII of the parent
  check('its second degree harmonizes as the relative major 7th',
    eq(await rowNotes(18), [N + 3, N + 7, N + 10, N + 14]));
  await setScale(2);   // Major pentatonic -> major
  await selectRow(19);
  await play('KeyZ');
  check('a major-pentatonic chord on the root is a maj7',
    eq(await rowNotes(19), [N, N + 4, N + 7, N + 11]));
  await setScale(3);   // Blues -- the b5 is a passing tone with no chord
  await selectRow(20);
  await play('KeyV');
  check('the blues flat 5th writes a single note, having no chord of its own',
    eq(await rowNotes(20), [N + 6, 0, 0, 0]));
  check('and the readout says so', await b.evaluate(`document.getElementById('kb-chord-name').textContent`) === 'F#');
  await hoverKey(6);
  check('and nothing is shadowed on hover, the same as any other note with no chord',
    (await shadowed()).length === 0);
  await setScale(7);   // Harmonic minor -- the one scale needing extra names
  await selectRow(21);
  await play('KeyZ');
  check('harmonic minor names its tonic minor-major 7th',
    await b.evaluate(`document.getElementById('kb-chord-name').textContent`) === 'CmMaj7');
  check('and spells it', eq(await rowNotes(21), [N, N + 3, N + 7, N + 11]));

  await setScale(5);   // back to Dorian for the persistence check below

  // --- preferences persist, and none of this dirties the song ---
  // The scale itself is deliberately NOT among them. A flavor sets the scale,
  // so a persisted scaleMode fought the persisted flavor on the next boot and
  // the app came up in a state the user never picked (submodule 9cd87f7).
  // Root, chord mode and the tone mask are per-user habits and do persist.
  const prefs = JSON.parse(await b.evaluate(`localStorage.getItem('soundbox-prefs')`));
  check(`scale settings persist to localStorage (${JSON.stringify(prefs)})`,
    prefs.chordOn === true && prefs.scaleRoot === 0);
  check('but the scale itself does not, so a flavor cannot be overridden at boot',
    prefs.scaleMode === undefined);

  console.log('console:', b.consoleMsgs.length ? b.consoleMsgs : '(clean)');
  if (b.consoleMsgs.length) fail++;
} finally {
  await b.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
