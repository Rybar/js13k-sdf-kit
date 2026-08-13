// Voxby keyboard panel: tools/soundbox/panels/keyboard.js, rendered into
// #keyboard-panel. Same technique as test-tracker.mjs/test-instrument.mjs:
// dispatch real mousedown/keydown events through window.soundbox's DOM,
// assert on state/DOM afterward.
import { launch } from '../cdp.mjs';
import { BASE } from '../helpers.mjs';

let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'ok ' : 'FAIL'} ${name}`); };

const b = await launch(BASE + '/soundbox/');

const mousedownOn = sel =>
  b.evaluate(`document.querySelector(${JSON.stringify(sel)}).dispatchEvent(new MouseEvent('mousedown', {bubbles:true}))`);
const mouseup = () => b.evaluate(`document.dispatchEvent(new MouseEvent('mouseup', {bubbles:true}))`);
const keydown = (code, opts = {}) =>
  b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:${JSON.stringify(code)}, bubbles:true, ...${JSON.stringify(opts)}}))`);
const keyup = (code, opts = {}) =>
  b.evaluate(`document.dispatchEvent(new KeyboardEvent('keyup', {code:${JSON.stringify(code)}, bubbles:true, ...${JSON.stringify(opts)}}))`);
const labelAt = (octave, offset) =>
  b.evaluate(`document.querySelector('.kb-white[data-octave="${octave}"][data-offset="${offset}"] .kb-label, .kb-black[data-octave="${octave}"][data-offset="${offset}"] .kb-label').textContent`);
const labelsAt = (octave, offset) =>
  b.evaluate(`Array.from(document.querySelector('.kb-white[data-octave="${octave}"][data-offset="${offset}"] .kb-label, .kb-black[data-octave="${octave}"][data-offset="${offset}"] .kb-label').querySelectorAll('span')).map(s => s.textContent)`);
const isActive = sel => b.evaluate(`document.querySelector('${sel}').classList.contains('active')`);

try {
  for (let i = 0; i < 50; i++) {
    if (await b.evaluate(`!!window.soundbox`).catch(() => false)) break;
    await new Promise(r => setTimeout(r, 200));
  }
  check('booted', await b.evaluate(`!!window.soundbox`));
  check('keyboard panel is no longer a .wip placeholder',
    await b.evaluate(`!document.getElementById('keyboard-panel').classList.contains('wip')`));

  // --- full engine octave range (1-8), not just a 2-octave
  // slice -- 8 octaves * (7 white + 5 black) = 56 white + 40 black ---
  check('renders 56 white keys (8 octaves)', await b.evaluate(`document.querySelectorAll('.kb-white').length`) === 56);
  check('renders 40 black keys (8 octaves)', await b.evaluate(`document.querySelectorAll('.kb-black').length`) === 40);

  // --- state.previewNote (used by tracker.js's physical-keyboard entry)
  // still does the octave-relative-offset -> note-number math ---
  const octave = await b.evaluate(`window.soundbox.state.octave`);
  const note = await b.evaluate(`window.soundbox.state.previewNote(0)`);
  check('previewNote(0) returns octave*12+NOTE_OFFSET',
    note === octave * 12 + await b.evaluate(`window.soundbox.engine.NOTE_OFFSET`));

  // --- clicking an on-screen key adds/removes the .active highlight and
  // does not throw ---
  await mousedownOn(`.kb-white[data-octave="${octave}"][data-offset="0"]`);
  check('clicking a white key highlights it', await b.evaluate(`document.querySelector('.kb-white[data-octave="${octave}"][data-offset="0"]').classList.contains('active')`));
  await mouseup();
  check('releasing the mouse clears the highlight', await b.evaluate(`document.querySelector('.kb-white[data-octave="${octave}"][data-offset="0"]').classList.contains('active')`) === false);

  // --- computer-key legend labels: KeyZ maps to offset 0 at whatever
  // octave is selected (NOTE_KEYS.KeyZ === 0), and the label re-anchors to
  // the new octave's key when the octave selector moves ---
  check('KeyZ labels the current octave\'s C key', await labelAt(octave, 0) === 'Z');
  await b.evaluate(`document.getElementById('kb-oct-up').onclick()`);
  check('octave-up button increments state.octave', await b.evaluate(`window.soundbox.state.octave`) === octave + 1);
  check('octave readout reflects the new octave', await b.evaluate(`document.getElementById('kb-octave').textContent`) === '' + (octave + 1));
  check('the Z label moved up to the new octave\'s C key', await labelAt(octave + 1, 0) === 'Z');
  check('the old octave\'s C key no longer shows the Z label', await labelAt(octave, 0) === '');
  await b.evaluate(`document.getElementById('kb-oct-down').onclick()`);
  check('octave-down button decrements state.octave back', await b.evaluate(`window.soundbox.state.octave`) === octave);

  // --- NOTE_KEYS' bottom row (Comma) and QWERTY row (KeyQ) both
  // map to the same note (offset 12 => one octave above wherever the
  // bottom row's Z currently sits) -- both labels should show on that one
  // key instead of one hiding the other (previously Q/W/E/etc never showed
  // up at all, since the bottom-row char always won) ---
  const [a, b2] = await labelsAt(octave + 1, 0);
  check('a key with two physical mappings shows both labels', a === ',' && b2 === 'Q');

  // --- pressing a physical note key highlights the on-screen
  // key it plays, and releasing it clears that highlight ---
  await keydown('KeyX'); // offset 2
  check('pressing a physical note key highlights the matching on-screen key',
    await isActive(`.kb-white[data-octave="${octave}"][data-offset="2"]`));
  await keyup('KeyX');
  check('releasing the physical key clears the highlight',
    await isActive(`.kb-white[data-octave="${octave}"][data-offset="2"]`) === false);

  // --- on-screen clicks write into the pattern grid in pattern edit mode, the
  // same as typing the note (see panels/keyboard.js's top comment on the import
  // that allows it) ---
  await b.evaluate(`document.getElementById('open-song').onclick()`);
  await b.evaluate(`document.querySelectorAll('.pick-card')[1].click()`);
  // The unsaved-changes prompt is an in-page modal, not a window.confirm CDP
  // would auto-accept -- the notes typed above dirtied the song, so the load
  // waits on a click here.
  await b.evaluate(`(() => { const ok = document.getElementById('ask-ok'); ok && ok.onclick(); })()`);
  // The picker's card handler is async (dynamic import), so the song lands some
  // time after the click and closeModal() is the last thing it does. Without this
  // wait the edits below race the load, which then replaces the song out from
  // under them -- the same race test-basic.mjs has to avoid.
  for (let i = 0; i < 50 && await b.evaluate(`!!document.querySelector('.pick-card')`); i++)
    await new Promise(r => setTimeout(r, 100));
  await mousedownOn('#seq-tbody td[data-col="0"][data-row="0"]');
  await keydown('Digit2'); // pattern 3 at sequence row 0, channel 0
  await mousedownOn('#pat-scroll .pat-col:first-child td[data-col="0"][data-row="0"]');
  check('pattern cell selected', await b.evaluate(`window.soundbox.state.editMode`) === 'pattern');
  await mousedownOn('.kb-white[data-octave="4"][data-offset="0"]');
  check('clicking an on-screen key in pattern mode writes the note at the cursor',
    await b.evaluate(`window.soundbox.state.song.channels[0].pat[2].n[0]`) === 4 * 12 + 0 + await b.evaluate(`window.soundbox.engine.NOTE_OFFSET`));
  await mouseup();

  // --- a physical note key on one of the four non-note fields sounds but
  // writes nothing. v2 has no separate fx edit mode: the Cmd and Val cells are
  // part of the pattern grid, so the cursor can sit on one while the piano is
  // still live. A note has exactly one field it can go in, and a velocity cell
  // is not it -- but the key must still play, or the keyboard reads as broken.
  //
  // The on-screen piano is deliberately different: clicking a key is an
  // unambiguous request to place that note, so it snaps the cursor onto the
  // voice's Note field and writes there. ---
  await mousedownOn('#pat-scroll .pat-col:first-child td[data-col="2"][data-row="1"]'); // voice 0, Vol
  check('a Vol cell can hold the cursor',
    await b.evaluate(`document.querySelector('#pat-scroll .pat-col.focused td.cursor').dataset.col`) === '2');
  const patBefore = await b.evaluate(`JSON.stringify(window.soundbox.state.song.channels[0].pat[2].n)`);
  // Held down, not tapped: the on-screen highlight is what proves the key
  // sounded, and it clears again on keyup.
  await keydown('KeyZ');
  check('a piano key held on a Vol cell still sounds, lighting the on-screen key',
    await isActive(`.kb-white[data-octave="${octave}"][data-offset="0"]`));
  await keyup('KeyZ');
  check('but it writes no note, because a Vol cell is not where a note goes',
    await b.evaluate(`JSON.stringify(window.soundbox.state.song.channels[0].pat[2].n)`) === patBefore);
  await mousedownOn('.kb-white[data-octave="4"][data-offset="2"]');
  await mouseup();
  check('clicking the on-screen piano snaps to the Note field and writes there',
    await b.evaluate(`window.soundbox.engine.pitchOf(window.soundbox.state.song.channels[0].pat[2].n[1])`)
      === 4 * 12 + 2 + await b.evaluate(`window.soundbox.engine.NOTE_OFFSET`));

  // --- focus.js: the keyboard belongs to the song, not to whatever control was
  // clicked last. Tweaking an instrument slider and going on hitting keys to hear
  // the change is the whole point, and a blanket "ignore keys while an INPUT has
  // focus" guard kills exactly that. What a focused control does keep is the keys
  // it genuinely uses itself. ---
  await mousedownOn('#pat-scroll .pat-col:first-child td[data-col="0"][data-row="4"]');
  await mouseup();
  await b.evaluate(`document.getElementById('osc1_vol').focus()`);
  await keydown('KeyZ');
  check('a note key still plays and writes with an instrument slider focused',
    await b.evaluate(`window.soundbox.state.song.channels[0].pat[2].n[4]`) > 0);
  check('and the on-screen key lights up for it',
    await isActive(`.kb-white[data-octave="${octave}"][data-offset="0"]`));
  await keyup('KeyZ');

  // The slider keeps its own arrow keys: the browser is already changing its
  // value, so the tracker cursor must not move as well.
  const rowBefore = await b.evaluate(`window.soundbox.state.selRow`);
  const patRowBefore = await b.evaluate(`document.querySelector('#pat-scroll .pat-col.focused td.cursor').dataset.row`);
  await keydown('ArrowDown');
  check('arrow keys stay with a focused slider instead of moving the cursor',
    await b.evaluate(`window.soundbox.state.selRow`) === rowBefore
    && await b.evaluate(`document.querySelector('#pat-scroll .pat-col.focused td.cursor').dataset.row`) === patRowBefore);

  // A field you type into still takes the keyboard outright -- a Z in the BPM box
  // is a Z, not a note.
  await b.evaluate(`document.getElementById('song-bpm').focus()`);
  const notesBefore = await b.evaluate(`window.soundbox.state.song.channels[0].pat[2].n.join(',')`);
  await keydown('KeyX');
  check('a note key typed into a text field writes nothing',
    await b.evaluate(`window.soundbox.state.song.channels[0].pat[2].n.join(',')`) === notesBefore);
  await b.evaluate(`document.activeElement.blur()`);

  // --- state.highlightNotes (what tracker.js's playback
  // follower calls) lights the on-screen key for a given absolute note
  // number directly, and an empty call clears it -- exercised here without
  // needing real audio playback (test-tracker.mjs covers the actual
  // playback-driven wiring end to end) ---
  const noteOffset = await b.evaluate(`window.soundbox.engine.NOTE_OFFSET`);
  await b.evaluate(`window.soundbox.state.highlightNotes([${3 * 12 + 4 + noteOffset}])`);
  check('state.highlightNotes lights the matching on-screen key', await isActive('.kb-white[data-octave="3"][data-offset="4"]'));
  await b.evaluate(`window.soundbox.state.highlightNotes([])`);
  check('an empty state.highlightNotes call clears it', await isActive('.kb-white[data-octave="3"][data-offset="4"]') === false);

  console.log('console:', b.consoleMsgs.length ? b.consoleMsgs : '(clean)');
  if (b.consoleMsgs.length) fail++;
} finally {
  await b.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
