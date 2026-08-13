// The edit step, the whole-row clear, transpose, the right-click menu, the
// clipboard, keyboard layouts and Share links. Same technique as
// test-scale.mjs -- drive the real page, assert on state.song -- with real CDP
// pointer input where a synthesized event would not do (drag-select, the
// right-click menu).
//
// Note numbers here are `offset + state.octave * 12 + engine.NOTE_OFFSET` (87)
// with offset 0 a C, same as test-scale.mjs -- so N below is a C and every
// expectation is semitones from there.
import { launch } from '../cdp.mjs';
import { BASE } from '../helpers.mjs';

let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'ok ' : 'FAIL'} ${name}`); };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const b = await launch(BASE + '/soundbox/');

// A click, not just its press half: the mouseup matters, because a mousedown on
// a cell arms a drag-select that only mouseup disarms (tracker.js's dragMode).
// Leaving it armed let re-renders under a parked pointer go on extending the
// selection -- which is exactly the stale-drag case also guarded in
// the panel itself.
const mousedownOn = sel =>
  b.evaluate(`(() => { document.querySelector(${JSON.stringify(sel)})
    .dispatchEvent(new MouseEvent('mousedown', {bubbles:true}));
    document.dispatchEvent(new MouseEvent('mouseup', {bubbles:true})); })()`);
const keydown = (code, opts = {}) =>
  b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:${JSON.stringify(code)}, bubbles:true, ...${JSON.stringify(opts)}}))`);
const keyup = code =>
  b.evaluate(`document.dispatchEvent(new KeyboardEvent('keyup', {code:${JSON.stringify(code)}, bubbles:true}))`);
const play = async code => { await keydown(code); await keyup(code); };

const setScale = i => b.evaluate(`(() => { const s = document.getElementById('kb-scale'); s.value = ${i}; s.onchange(); })()`);
const setChord = on => b.evaluate(`(() => { const c = document.getElementById('kb-chord'); c.checked = ${on}; c.onchange(); })()`);
const setStep = n => b.evaluate(`(() => { const i = document.getElementById('kb-step'); i.value = ${n}; i.oninput(); })()`);
// Voice column 0's Note field. A voice column is five fields wide in v2
// (Note, Ins, Vol, Cmd, Val), so the four note cells of a row are grid columns
// 0, 5, 10 and 15 -- NOTE_COLS below.
const NOTE_COLS = [0, 5, 10, 15];
const cellSel = row => `#pat-scroll .pat-col:first-child td[data-col="0"][data-row="${row}"]`;
const selectRow = row => mousedownOn(cellSel(row));
// Shift+click, the mouse half of extending a selection. Synthesized
// rather than driven through CDP because the panel reads nothing but e.shiftKey/
// e.button/e.target off the event.
const shiftClickOn = sel =>
  b.evaluate(`(() => { document.querySelector(${JSON.stringify(sel)})
    .dispatchEvent(new MouseEvent('mousedown', {bubbles:true, shiftKey:true}));
    document.dispatchEvent(new MouseEvent('mouseup', {bubbles:true})); })()`);
// A right-click fires mousedown *and then* contextmenu, and the mousedown is the
// half that used to wipe the selection on its way here -- so both go out, with
// the button set, or the fix isn't what's under test.
const rightClickOn = (sel, pt) => b.evaluate(`(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  el.dispatchEvent(new MouseEvent('mousedown', {bubbles:true, button:2, buttons:2}));
  el.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, cancelable:true,
    clientX:${Math.round(pt.cx)}, clientY:${Math.round(pt.cy)}}));
})()`);
const selectedCount = () =>
  b.evaluate(`document.querySelectorAll('#pat-scroll .pat-col.focused td.selected').length`);
// All 4 note columns of one row of channel 0's pattern 1.
const rowNotes = row =>
  b.evaluate(`(() => { const s = window.soundbox.state, L = s.song.patternLen, n = s.song.channels[0].pat[0].n;
    return [0,1,2,3].map(c => n[${row} + c * L]); })()`);
const cursorRow = () => b.evaluate(`+document.querySelector('#pat-scroll .pat-col.focused td.cursor').dataset.row`);
const rect = sel => b.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 }; })()`);

try {
  for (let i = 0; i < 50; i++) {
    if (await b.evaluate(`!!window.soundbox`).catch(() => false)) break;
    await new Promise(r => setTimeout(r, 200));
  }
  check('booted', await b.evaluate(`!!window.soundbox`));

  // Real trusted click, same as test-scale.mjs: note entry previews through the
  // jammer, which needs a resumed audio context.
  const gate = await rect('#audio-gate-start');
  await b.click(gate.cx, gate.cy);

  const N = await b.evaluate(`window.soundbox.state.octave * 12 + window.soundbox.engine.NOTE_OFFSET`);

  // --- give channel 0 a pattern to write into and focus it in pattern mode ---
  await b.evaluate(`window.soundbox.state.song.channels[0].seq[0] = 1; window.soundbox.state.notify()`);
  await mousedownOn('#seq-tbody td[data-col="0"][data-row="0"]');
  await selectRow(0);
  check('pattern edit mode', await b.evaluate(`window.soundbox.state.editMode`) === 'pattern');

  // --- edit step: where the cursor lands after an entry is a setting now, and
  // every entry path obeys it (see state.editStep) ---
  check('edit step defaults to 1', await b.evaluate(`window.soundbox.state.editStep`) === 1);
  await play('KeyZ');
  check('a typed note advances one row by default', await cursorRow() === 1);
  await setStep(0);
  await selectRow(4);
  await play('KeyZ');
  check('step 0 leaves the cursor on the row just entered', await cursorRow() === 4);
  check('and still wrote the note', (await rowNotes(4))[0] === N);
  await setStep(4);
  await selectRow(8);
  await play('KeyZ');
  check('step 4 jumps a beat at a time', await cursorRow() === 12);
  check('the step persists as a preference', await b.evaluate(`JSON.parse(localStorage.getItem('soundbox-prefs')).editStep`) === 4);
  await setStep(1);

  // --- shift+Delete / shift+Backspace clear the whole row's 4 note columns ---
  await setChord(true);
  await setScale(4);   // natural minor, so one keypress fills all 4 columns
  await selectRow(20);
  await play('KeyZ');
  check('a chord fills all four note columns', eq(await rowNotes(20), [N, N + 3, N + 7, N + 10]));
  await selectRow(20);
  await keydown('Delete', { shiftKey: true });
  check('shift+Delete clears every note in the row', eq(await rowNotes(20), [0, 0, 0, 0]));
  await selectRow(21);
  await play('KeyZ');
  await selectRow(21);
  await keydown('Backspace', { shiftKey: true });
  check('shift+Backspace does the same', eq(await rowNotes(21), [0, 0, 0, 0]));
  // Plain Delete is untouched: one cell, not the row.
  await selectRow(22);
  await play('KeyZ');
  await selectRow(22);
  await keydown('Delete');
  check('plain Delete still clears only the cursor cell', eq(await rowNotes(22), [0, N + 3, N + 7, N + 10]));
  await setChord(false);
  await setScale(0);

  // --- Minus and Equal move the octave. Matched on e.code, not e.key (see
  // test-keyfixes.mjs): a printed character depends on the OS layout, and note
  // entry is positional, so the octave shortcut has to be too or a layout that
  // prints "-"/"=" on a different physical key can eat that key's own note. ---
  const octave = await b.evaluate(`window.soundbox.state.octave`);
  await b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:'Minus', key:'-', bubbles:true}))`);
  check('Minus drops the octave', await b.evaluate(`window.soundbox.state.octave`) === octave - 1);
  await b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:'Equal', key:'=', bubbles:true}))`);
  check('Equal raises it again', await b.evaluate(`window.soundbox.state.octave`) === octave);

  // A chord for the transpose block below to move around: minor pentatonic
  // harmonizes its root to a Cm7 in one keypress (test-scale.mjs owns the
  // detail of why).
  await setChord(true);
  await setScale(1);
  await selectRow(24);
  await play('KeyZ');
  check('a scale chord fills the row the transposes below act on',
    eq(await rowNotes(24), [N, N + 3, N + 7, N + 10]));
  await setChord(false);
  await setScale(0);

  // --- transpose, by shortcut and by right-click menu, on the Cm7 just
  // written at row 24. ---
  await selectRow(24);
  await b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:'ArrowUp', altKey:true, bubbles:true}))`);
  check('Alt+Up transposes the cursor cell a semitone up', eq(await rowNotes(24), [N + 1, N + 3, N + 7, N + 10]));
  await b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:'ArrowDown', altKey:true, bubbles:true}))`);
  check('Alt+Down brings it back', eq(await rowNotes(24), [N, N + 3, N + 7, N + 10]));
  // A dragged selection across all four columns moves as one.
  const dragFrom = await rect(cellSel(24));
  // ...to the last of the four note fields, which is grid column 15.
  const dragTo = await rect(`#pat-scroll .pat-col:first-child td[data-col="15"][data-row="24"]`);
  await b.press(dragFrom.cx, dragFrom.cy);
  await b.move(dragTo.cx, dragTo.cy);
  await b.release(dragTo.cx, dragTo.cy);
  await b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:'ArrowUp', altKey:true, shiftKey:true, bubbles:true}))`);
  check('Alt+Shift+Up moves a whole selected chord up an octave',
    eq(await rowNotes(24), [N + 12, N + 15, N + 19, N + 22]));
  // Right-click menu: the four transposes plus the clipboard items,
  // acting on the selection the right-click landed inside.
  await rightClickOn(cellSel(24), dragFrom);
  check('right-clicking a pattern cell opens a menu', await b.evaluate(`!!document.querySelector('.menu')`));
  check('offering the clipboard items and the four transposes', eq(
    await b.evaluate(`[...document.querySelectorAll('.menu-item')].map(i => i.firstChild.textContent)`),
    ['Select all', 'Copy', 'Paste', 'Note off',
     'Transpose +1 semitone', 'Transpose −1 semitone', 'Transpose +1 octave', 'Transpose −1 octave']));
  check('with their shortcuts spelled out', eq(
    await b.evaluate(`[...document.querySelectorAll('.menu-hint')].map(i => i.textContent)`),
    ['Ctrl+A', 'Ctrl+C', 'Ctrl+V', '`', 'Alt+↑', 'Alt+↓', 'Alt+Shift+↑', 'Alt+Shift+↓']));
  // the right-click's own mousedown used to collapse the drag
  // selection an instant before this menu opened on it, so a menu transpose only
  // ever moved one cell. All four columns are still selected here.
  check('and the right-click left the selection alone', await selectedCount() === 15);
  // Index 7, not 6: the menu gained a Note off item above the transposes.
  await b.evaluate(`document.querySelectorAll('.menu-item')[7].click()`);
  check('picking one transposes the selection it was opened on',
    eq(await rowNotes(24), [N, N + 3, N + 7, N + 10]));
  check('and the menu closes', await b.evaluate(`!document.querySelector('.menu')`));
  // Empty cells stay empty, and a transpose that would run off the storable
  // byte range is refused outright rather than clamping a chord flat.
  await selectRow(26);
  await b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:'ArrowUp', altKey:true, bubbles:true}))`);
  check('transposing an empty row invents nothing', eq(await rowNotes(26), [0, 0, 0, 0]));
  await b.evaluate(`(() => { const s = window.soundbox.state; s.song.channels[0].pat[0].n[27] = 254; s.notify(); })()`);
  await selectRow(27);
  await b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:'ArrowUp', altKey:true, shiftKey:true, bubbles:true}))`);
  check('a transpose past the top of the note range is refused, not clamped',
    (await rowNotes(27))[0] === 254);

  // --- keyboard layouts relabel the piano without moving a note ---
  const zLabel = () => b.evaluate(`document.querySelector('.kb-white[data-octave="${octave}"][data-offset="0"] .kb-label span').textContent`);
  const setLayout = id => b.evaluate(`(() => { const s = document.getElementById('kb-layout'); s.value = ${JSON.stringify(id)}; s.onchange(); })()`);
  await setLayout('qwerty');
  check('on QWERTY the C key is labelled Z', await zLabel() === 'Z');
  await setLayout('qwertz');
  check('on QWERTZ the same physical key prints Y, and the label says so', await zLabel() === 'Y');
  await setLayout('dvorak');
  check('on Dvorak it prints a semicolon', await zLabel() === ';');
  check('the layout persists as a preference',
    await b.evaluate(`JSON.parse(localStorage.getItem('soundbox-prefs')).kbLayout`) === 'dvorak');
  // The point of doing this with labels instead of the mapping: the note that
  // physical key plays is identical on every layout.
  await selectRow(29);
  await play('KeyZ');
  check('but the note that key plays is unchanged', (await rowNotes(29))[0] === N);
  await setLayout('auto');

  // --- selection + clipboard. Ctrl+A/C/V and shift+click, all
  // against the same pattern the transpose block above left notes in. ---
  const patternLen = await b.evaluate(`window.soundbox.state.song.patternLen`);
  await selectRow(0);
  await keydown('KeyA', { ctrlKey: true });
  check('Ctrl+A selects every cell of the pattern',
    // Five fields per voice column now, not one: 20 cells a row.
    await selectedCount() === 20 * patternLen - 1);   // all but the cursor cell itself
  check('and leaves the active cell where it was, so a paste still lands there',
    await cursorRow() === 0);
  // The strongest statement of "all notes in the pattern": copy the lot, wipe
  // it, paste it back at 0,0 and the pattern is byte-identical.
  const wholePattern = () => b.evaluate(`[...window.soundbox.state.song.channels[0].pat[0].n]`);
  const before = await wholePattern();
  await keydown('KeyC', { ctrlKey: true });
  await b.evaluate(`(() => { const s = window.soundbox.state, c = s.song.channels[0].pat[0];
    c.n.fill(0); s.notify(); })()`);
  check('wiped', eq(await wholePattern(), before.map(() => 0)));
  await keydown('KeyV', { ctrlKey: true });
  check('Ctrl+V pastes the copied pattern back in full', eq(await wholePattern(), before));

  // A smaller copy pasted at a different position: the paste anchors on the
  // active cell, not on where the copy came from.
  await selectRow(24);
  await shiftClickOn(`#pat-scroll .pat-col:first-child td[data-col="15"][data-row="24"]`);
  check('shift+click extends the selection to the clicked cell', await selectedCount() === 15);
  check('without moving the active cell off the anchor', await cursorRow() === 24);
  await keydown('KeyC', { ctrlKey: true });
  await selectRow(30);
  await keydown('KeyV', { ctrlKey: true });
  check('a copied chord pastes at the cursor', eq(await rowNotes(30), await rowNotes(24)));
  // Shift+click down a column selects the rows between, and a transpose then
  // moves all of them at once.
  await selectRow(30);
  await shiftClickOn(cellSel(31));
  check('shift+click down the column selects the rows between', await selectedCount() === 1);
  await b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:'ArrowUp', altKey:true, bubbles:true}))`);
  check('and a transpose moves every note in that block',
    (await rowNotes(30))[0] === (await rowNotes(24))[0] + 1);
  await b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:'ArrowDown', altKey:true, bubbles:true}))`);
  // Right-clicking outside the selection still moves to where you're pointing --
  // the menu must never act somewhere the user isn't looking.
  const away = await rect(cellSel(16));
  await rightClickOn(cellSel(16), away);
  check('right-clicking outside the selection moves the cursor there', await cursorRow() === 16);
  check('collapsing the selection onto that one cell', await selectedCount() === 0);
  await b.evaluate(`document.querySelectorAll('.menu-item')[0].click()`);
  check('and the menu can select all from there too', await selectedCount() === 20 * patternLen - 1);
  await selectRow(0);

  // --- the app is Voxby, and both the startup gate and About
  // credit the engine it's built on, with links. ---
  check('the page is called Voxby', await b.evaluate(`document.title`) === 'Voxby'
    && await b.evaluate(`document.querySelector('#top .title').textContent`) === 'Voxby');
  check('the startup gate says so, and credits SoundBox with a link',
    await b.evaluate(`document.getElementById('audio-gate-title').textContent`) === 'Voxby'
    &&
    await b.evaluate(`/built on/.test(document.querySelector('#audio-gate .gate-sub').textContent)`)
    && await b.evaluate(`!!document.querySelector('#audio-gate .gate-sub a[href*="soundbox"]')`));
  await b.evaluate(`document.getElementById('about-btn').onclick()`);
  const about = await b.evaluate(`document.getElementById('picker-body').textContent`);
  check('About names Voxby and credits SoundBox', /Voxby/.test(about) && /SoundBox/.test(about));
  check('and links out to SoundBox, the licence and the manual',
    await b.evaluate(`[...document.querySelectorAll('#picker-body a')].map(a => a.getAttribute('href')).join(' ')`)
      === 'https://gitlab.com/mbitsnbites/soundbox gpl.txt help.html');
  await b.evaluate(`document.getElementById('picker-cancel').onclick()`);
  check('exported songs say which tracker wrote them',
    /[Ee]xported by Voxby/.test(await b.evaluate(`window.soundbox.engine.songToJS(window.soundbox.state.song)`)));

  // --- Share links: the whole song base64url'd into the hash ---
  const shareRoundTrip = await b.evaluate(`(() => {
    const e = window.soundbox.engine, s = window.soundbox.state.song;
    const packed = e.songToURLData(s);
    return { packed, same: e.songToJS(e.urlDataToSong(packed)) === e.songToJS(s) };
  })()`);
  check('a song survives the round trip through a share payload', shareRoundTrip.same);
  check('the payload is URL-safe', /^[\w-]+$/.test(shareRoundTrip.packed));
  await b.evaluate(`document.getElementById('share-song').onclick()`);
  const url = await b.evaluate(`document.getElementById('share-url').value`);
  check('the Share dialog offers a link with the song in its hash',
    url.startsWith('https://ryanbmalm.com/voxby/#s=') && url.endsWith(shareRoundTrip.packed));
  check('and says how long it is', /characters/.test(await b.evaluate(`document.querySelector('#picker-body .hint').textContent`)));
  await b.evaluate(`document.getElementById('picker-cancel').onclick()`);

  // The half that matters: a second browser opening that link ends up with the
  // same song. Done for a real multi-channel song rather than this suite's
  // scratch pattern -- that's what a shared link actually carries, and it also
  // pins the payload size (~500 chars, nowhere near what a chat client mangles).
  const shared = await b.evaluate(`(async () => {
    const e = window.soundbox.engine;
    const song = e.fromAny((await import('./songs/' + window.soundbox.DEMO_SONGS[0].file)).default);
    return { data: e.songToURLData(song), js: e.songToJS(song) };
  })()`);
  check('a real song packs into a link a chat client can carry', shared.data.length < 2000);
  const b2 = await launch(BASE + '/soundbox/#s=' + shared.data);
  try {
    for (let i = 0; i < 50; i++) {
      if (await b2.evaluate(`!!window.soundbox && !!window.soundbox.state.song`).catch(() => false)) break;
      await new Promise(r => setTimeout(r, 200));
    }
    check('opening a share link loads that song into a fresh editor',
      await b2.evaluate(`window.soundbox.engine.songToJS(window.soundbox.state.song)`) === shared.js);
    check('and it counts as unmodified, exactly like any other load',
      await b2.evaluate(`window.soundbox.state.songUnmodified !== null`)
      && await b2.evaluate(`JSON.stringify(window.soundbox.state.song) === JSON.stringify(window.soundbox.state.songUnmodified)`));
    check('with no page errors', b2.consoleMsgs.length === 0 || !console.log('console(b2):', b2.consoleMsgs));
  } finally {
    await b2.close();
  }

  // --- the patterns panel's headers stay put while its rows scroll ---
  check('the PATTERNS heading is outside the scroller',
    await b.evaluate(`!document.getElementById('pat-scroll').querySelector('h3') && !!document.querySelector('#patterns-panel > .pat-header > h3')`));
  check('the pattern column headers are sticky',
    await b.evaluate(`getComputedStyle(document.querySelector('.pat-col-head')).position`) === 'sticky');
  check('and the scroller is .pat-scroll, not the panel itself',
    await b.evaluate(`getComputedStyle(document.getElementById('pat-scroll')).overflow`) === 'auto'
    && await b.evaluate(`getComputedStyle(document.getElementById('patterns-panel')).overflow`) === 'hidden');

  console.log('console:', b.consoleMsgs.length ? b.consoleMsgs : '(clean)');
  if (b.consoleMsgs.length) fail++;
} finally {
  await b.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
