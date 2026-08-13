// What Space / "Play selected" plays (panels/tracker.js's getPlayRange).
//
// The rule under test: hearing what is on screen. The sequence row being edited,
// on every channel that is not muted, in both views and whichever grid holds the
// cursor -- not a solo of the focused channel, which is what it used to be. A
// dragged or shift+arrowed block in the sequencer overrides that; a single
// clicked cell does not, because that is only where the cursor came to rest.
//
// Muted channels are dropped through the range's `cols` whitelist, since the
// player's firstCol..lastCol span cannot skip a channel in the middle. Channels
// with nothing assigned at the row are dropped too -- they would render silence
// and cost a column of work.
//
// Same technique as test-tracker.mjs: real MouseEvent/KeyboardEvent objects
// dispatched in-page, assertions on window.soundbox.
import { launch } from '../cdp.mjs';
import { BASE } from '../helpers.mjs';

let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'ok ' : 'FAIL'} ${name}`); };

const b = await launch(BASE + '/soundbox/');

const mousedownOn = sel =>
  b.evaluate(`document.querySelector(${JSON.stringify(sel)}).dispatchEvent(new MouseEvent('mousedown', {bubbles:true, button:0}))`);
const clickOn = sel =>
  b.evaluate(`document.querySelector(${JSON.stringify(sel)}).dispatchEvent(new MouseEvent('click', {bubbles:true, button:0}))`);
const keydown = (code, opts = {}) =>
  b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:${JSON.stringify(code)}, bubbles:true, ...${JSON.stringify(opts)}}))`);
const st = k => b.evaluate(`window.soundbox.state.${k}`);
const range = () => b.evaluate(`JSON.stringify(window.soundbox.getPlayRange())`).then(JSON.parse);

try {
  for (let i = 0; i < 50; i++) {
    if (await b.evaluate(`!!window.soundbox`).catch(() => false)) break;
    await new Promise(r => setTimeout(r, 200));
  }
  check('booted', await b.evaluate(`!!window.soundbox`));

  const gateBtn = await b.evaluate(`(() => { const r = document.getElementById('audio-gate-start').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  await b.click(...gateBtn);

  // An arrangement to play: four channels with a pattern at sequence row 2,
  // channel 4 deliberately left empty there so the row's "everything" is
  // channels 0-3. recalcSongRanges keeps song.numChannels in step.
  await b.evaluate(`(() => {
    const s = window.soundbox.state;
    for (const ch of [0, 1, 2, 3]) s.song.channels[ch].seq[2] = ch + 1;
    s.song.channels[5].seq[6] = 1;   // a later row, so numChannels covers ch5
    window.soundbox.engine.recalcSongRanges(s.song);
    s.notify();
  })()`);

  // --- the default: this row, every unmuted channel ---
  await mousedownOn('#seq-tbody td[data-col="1"][data-row="2"]');
  check('clicking a sequencer cell selects that row', await st('selRow') === 2);
  let r = await range();
  check('a single clicked cell is not a selection: the whole row plays',
    r.firstRow === 2 && r.lastRow === 2 && r.firstCol === 0 && r.lastCol === 3);
  check('...covering every channel with a pattern at that row', JSON.stringify(r.cols) === '[0,1,2,3]');

  // The pattern grid is where the old behaviour soloed one channel.
  await keydown('Tab'); // sequence -> pattern
  check('the pattern grid has the cursor', await st('editMode') === 'pattern');
  r = await range();
  check('editing a pattern still plays the whole row, not just that channel',
    JSON.stringify(r.cols) === '[0,1,2,3]' && r.firstRow === 2 && r.lastRow === 2);

  // --- muting: a channel toggled off in the sequencer header drops out ---
  await clickOn('#seq-thead th[data-channel="1"]');
  check('clicking a channel number mutes it', await st('channelsEnabled[1]') === false);
  r = await range();
  check('a muted channel is left out of the range', JSON.stringify(r.cols) === '[0,2,3]');
  check('...and the column span still covers the rest', r.firstCol === 0 && r.lastCol === 3);

  await clickOn('#seq-thead th[data-channel="0"]');
  r = await range();
  check('muting an edge channel narrows the span too',
    JSON.stringify(r.cols) === '[2,3]' && r.firstCol === 2 && r.lastCol === 3);
  await clickOn('#seq-thead th[data-channel="0"]');
  await clickOn('#seq-thead th[data-channel="1"]');
  check('clicking again unmutes', await st('channelsEnabled[0]') === true && await st('channelsEnabled[1]') === true);

  // --- an explicit sequencer selection wins ---
  await mousedownOn('#seq-tbody td[data-col="1"][data-row="2"]');
  await keydown('ArrowDown', { shiftKey: true });
  await keydown('ArrowRight', { shiftKey: true });
  r = await range();
  check('a shift+arrow block in the sequencer plays exactly that block',
    r.firstRow === 2 && r.lastRow === 3 && r.firstCol === 1 && r.lastCol === 2);
  check('...with no channel whitelist (the block says what to play)', r.cols === undefined);

  // Collapsing the selection puts the default back.
  await mousedownOn('#seq-tbody td[data-col="1"][data-row="2"]');
  r = await range();
  check('collapsing the selection restores the whole-row default', JSON.stringify(r.cols) === '[0,1,2,3]');

  // --- the same answer in the piano roll, where there is no tracker cursor ---
  await b.evaluate(`(() => { const s = document.getElementById('view-mode'); s.value = 'pianoroll'; s.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  for (let i = 0; i < 25 && !(await b.evaluate(`!!document.getElementById('pianoroll-canvas')`)); i++) {
    await new Promise(r2 => setTimeout(r2, 100));
  }
  check('piano roll is on screen', await b.evaluate(`!!document.getElementById('pianoroll-canvas')`));
  r = await range();
  check('the piano roll plays the same row across the same channels',
    r.firstRow === 2 && r.lastRow === 2 && JSON.stringify(r.cols) === '[0,1,2,3]');
  await clickOn('#seq-thead th[data-channel="2"]');
  r = await range();
  check('muting still works from the piano roll view', JSON.stringify(r.cols) === '[0,1,3]');
  await clickOn('#seq-thead th[data-channel="2"]');

  // --- a row with nothing on it ---
  await mousedownOn('#seq-tbody td[data-col="0"][data-row="4"]');
  r = await range();
  check('an empty sequence row falls back to the focused channel alone',
    r.firstRow === 4 && r.lastRow === 4 && r.firstCol === r.lastCol && r.cols === undefined);

  // --- and it really renders: Space on a multi-channel row plays ---
  await mousedownOn('#seq-tbody td[data-col="0"][data-row="2"]');
  await keydown('Space');
  let played = false;
  for (let i = 0; i < 60 && !played; i++) {
    await new Promise(r2 => setTimeout(r2, 50));
    played = await st('playing');
  }
  check('Space renders and plays the multi-channel row', played);
  await keydown('Space');
  check('Space stops it again', await st('playing') === false);

  console.log('console:', b.consoleMsgs.length ? b.consoleMsgs : '(clean)');
  if (b.consoleMsgs.length) fail++;
} finally {
  await b.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
