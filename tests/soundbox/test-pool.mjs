// The instrument pool UI (Milestone 7 of plans/voxby-synth-v2.md).
//
// v2 gives a song a pool of voices instead of one instrument per channel, so
// the panel has two selectors that answer different questions: Channel picks
// whose *strip* the FX controls edit, Voice picks which pool entry the voice
// controls edit. This suite is mostly about keeping those two apart, because
// conflating them is the mistake that would make editing one channel silently
// change another.
import { launch } from '../cdp.mjs';
import { BASE, sleep } from '../helpers.mjs';

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'ok ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
};

const b = await launch(BASE + '/soundbox/');

const song = expr => b.evaluate(`window.soundbox.state.song.${expr}`);
const st = k => b.evaluate(`window.soundbox.state.${k}`);
const click = id => b.evaluate(`document.getElementById(${JSON.stringify(id)}).onclick()`);
const pick = (id, v) => b.evaluate(`(() => { const s = document.getElementById(${JSON.stringify(id)});
  s.value = ${JSON.stringify(String(v))}; s.onchange(); })()`);
const setSlider = (id, v) => b.evaluate(`(() => { const el = document.getElementById(${JSON.stringify(id)});
  el.value = ${v}; el.oninput(); })()`);

try {
  for (let i = 0; i < 50; i++) {
    if (await b.evaluate(`!!window.soundbox`).catch(() => false)) break;
    await sleep(200);
  }
  check('booted', await b.evaluate(`!!window.soundbox`));
  const gateBtn = await b.evaluate(`(() => { const r = document.getElementById('audio-gate-start').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  await b.click(...gateBtn);

  // --- the pool starts with one voice ------------------------------------
  check('a blank song has one voice in the pool', await song('instruments.length') === 1);
  check('the pool selector lists it',
    await b.evaluate(`document.getElementById('instr-pool').options.length`) === 1);
  check('the channel plays it', await song('channels[0].ins') === 0);

  // --- naming ------------------------------------------------------------
  await b.evaluate(`(() => { const el = document.getElementById('instr-name');
    el.value = 'Bass'; el.oninput(); })()`);
  check('typing a name stores it on the voice', await song('instrumentNames[0]') === 'Bass');
  check('and the pool list reads it back',
    /Bass/.test(await b.evaluate(`document.getElementById('instr-pool').options[0].textContent`)));

  // --- adding ------------------------------------------------------------
  await click('instr-add');
  check('add puts a second voice in the pool', await song('instruments.length') === 2);
  check('add selects the new voice for editing', await st('selVoice') === 1);
  check('the new voice is a copy of the one it was added from',
    JSON.stringify(await song('instruments[0]')) === JSON.stringify(await song('instruments[1]')));
  check('it is named after its source, so the pool stays readable',
    await song('instrumentNames[1]') === 'Bass 2');
  check('adding does NOT change what the channel plays', await song('channels[0].ins') === 0,
    'that is the Use button\'s job, not a side effect of adding');

  // --- editing the selected voice only -----------------------------------
  await setSlider('osc1_vol', 33);
  check('a voice slider edits the selected voice', await song('instruments[1][1]') === 33);
  check('...and leaves the other one alone', await song('instruments[0][1]') !== 33);

  // --- assigning ---------------------------------------------------------
  check('Use is enabled while the channel plays a different voice',
    await b.evaluate(`document.getElementById('instr-assign').disabled`) === false);
  await click('instr-assign');
  check('Use makes the channel play the selected voice', await song('channels[0].ins') === 1);
  check('and then has nothing left to do',
    await b.evaluate(`document.getElementById('instr-assign').disabled`) === true);

  // --- the strip belongs to the channel, not the voice --------------------
  await setSlider('fx_drive', 77);
  check('a strip slider edits the focused channel', await song('channels[0].fx[8]') === 77);
  await pick('instr-channel', 1);
  check('another channel has its own strip', await song('channels[1].fx[8]') !== 77);
  check('focusing a channel follows its default voice, so one click is enough',
    await st('selVoice') === await song('channels[1].ins'));
  await pick('instr-channel', 0);
  check('going back restores the voice that channel plays', await st('selVoice') === 1);

  // --- two channels can share one voice ----------------------------------
  await pick('instr-channel', 1);
  await pick('instr-pool', 1);
  await click('instr-assign');
  check('a second channel can play the same voice',
    await song('channels[0].ins') === 1 && await song('channels[1].ins') === 1);
  await setSlider('osc1_vol', 44);
  check('editing that shared voice changes it for both, because it is one voice',
    await song('instruments[1][1]') === 44);

  // --- removal is refused while anything names it ------------------------
  await click('instr-del');
  check('removing a voice two channels play is refused', await song('instruments.length') === 2);
  check('and the refusal says why', await b.evaluate(`document.getElementById('instr-name').placeholder`) !== 'name');

  // Point both channels back at voice 0 and try again.
  await pick('instr-pool', 0);
  await click('instr-assign');
  await pick('instr-channel', 0);
  await pick('instr-pool', 0);
  await click('instr-assign');
  await pick('instr-pool', 1);
  await click('instr-del');
  check('an unused voice can be removed', await song('instruments.length') === 1);
  check('its name goes with it', await song('instrumentNames.length') === 1);

  // --- a note naming a voice also blocks removal -------------------------
  await click('instr-add');
  await b.evaluate(`(() => {
    const s = window.soundbox.state, e = window.soundbox.engine;
    s.song.channels[0].seq[0] = 1;
    s.song.channels[0].pat[0].n[0] = e.packNote(140, 100, 1);   // names voice 1
    s.notify();
  })()`);
  await b.evaluate(`window.soundbox.state.selVoice = 1`);
  await click('instr-del');
  check('a voice a note names cannot be removed either', await song('instruments.length') === 2);

  // --- the last voice cannot be removed ----------------------------------
  await b.evaluate(`(() => { const s = window.soundbox.state;
    s.song.channels[0].pat[0].n[0] = 0; s.song.channels[0].ins = 0; s.notify(); })()`);
  await b.evaluate(`window.soundbox.state.selVoice = 1`);
  await click('instr-del');
  check('...but with nothing naming it, it goes', await song('instruments.length') === 1);
  await click('instr-del');
  check('the last voice in the pool is kept, since a song needs one',
    await song('instruments.length') === 1);

  // --- names survive an export/import round trip -------------------------
  await b.evaluate(`(() => { const el = document.getElementById('instr-name');
    el.value = 'Lead'; el.oninput(); })()`);
  const withName = await b.evaluate(`window.soundbox.engine.songToJS(window.soundbox.state.song)`);
  check('a named voice writes its name into the export', /instrumentNames/.test(withName));
  // A real serialize/deserialize, not a clone: share links pack the song to
  // text and back, so a name that only survived a structuredClone would still
  // be lost the moment the song left the page.
  check('the name survives being packed into a share link and read back',
    await b.evaluate(`(() => {
      const e = window.soundbox.engine;
      return e.urlDataToSong(e.songToURLData(window.soundbox.state.song)).instrumentNames[0];
    })()`) === 'Lead');
  // An unnamed pool costs nothing in the export, which matters because the
  // export is also what ships inside a game.
  await b.evaluate(`(() => { const el = document.getElementById('instr-name');
    el.value = ''; el.oninput(); })()`);
  check('an unnamed pool writes no names field at all',
    !/instrumentNames/.test(await b.evaluate(`window.soundbox.engine.songToJS(window.soundbox.state.song)`)));

  console.log('console:', b.consoleMsgs.length ? b.consoleMsgs : '(clean)');
  if (b.consoleMsgs.length) fail++;
} finally {
  await b.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
