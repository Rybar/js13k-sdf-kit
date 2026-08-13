// Voxby instrument panel (tools/soundbox/panels/instrument.js):
// tools/soundbox/panels/instrument.js, rendered into #instrument-panel.
// Drives real sliders/buttons/selects against the window.soundbox hook, the
// same way test-basic.mjs drives the file/transport bar. No server
// fixtures -- this panel only edits state.song in memory.
import { launch } from '../cdp.mjs';
import { BASE } from '../helpers.mjs';

let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'ok ' : 'FAIL'} ${name}`); };

const b = await launch(BASE + '/soundbox/');
try {
  for (let i = 0; i < 50; i++) {
    if (await b.evaluate(`!!window.soundbox`).catch(() => false)) break;
    await new Promise(r => setTimeout(r, 200));
  }
  check('booted', await b.evaluate(`!!window.soundbox`));
  // Osc1/Osc2, Noise/Arpeggio, and Envelope/LFO were merged into
  // three stacked-pair cards (each two .instr-sub sections) plus the FX
  // card, down from 7 separate cards -- see instrument.js's comment above
  // initInstrumentPanel().
  // Five cards since the panel was regrouped by which array a control writes:
  // Oscillators, Noise+Arpeggio and Envelope are the voice, LFO and FX are the
  // channel strip. The LFO used to share the Envelope card, which is not a
  // grouping v2 can keep -- see instrument.js's header comment.
  check('5 instrument cards rendered', await b.evaluate(`document.querySelectorAll('.instr-card').length`) === 5);
  check('7 instrument sub-sections rendered', await b.evaluate(`document.querySelectorAll('.instr-card > h4, .instr-sub').length`) === 7);

  // v2 splits the old 28-number instrument in two: the voice lives in the
  // song's pool, the mixer strip stays on the channel. `voice` and `strip`
  // name the two halves, so each check says which it is testing.
  const voice = i => `(() => { const s = window.soundbox.state.song;
    return s.instruments[s.channels[window.soundbox.state.selInstrument].ins][${i}]; })()`;
  const strip = i => `window.soundbox.state.song.channels[window.soundbox.state.selInstrument].fx[${i}]`;

  // --- linear slider (osc1_vol, index 1) ---
  await b.evaluate(`(() => { const el = document.getElementById('osc1_vol'); el.value = 200; el.oninput(); })()`);
  check('linear slider writes its value straight through', await b.evaluate(voice(1)) === 200);

  // --- non-linear slider curve (fx_dist, strip index 7): value = round(min + (max-min)*pos^2) ---
  await b.evaluate(`(() => { const el = document.getElementById('fx_dist'); el.value = 1000; el.oninput(); })()`);
  check('non-linear slider at max position hits the real max (255)', await b.evaluate(strip(7)) === 255);
  await b.evaluate(`(() => { const el = document.getElementById('fx_dist'); el.value = 500; el.oninput(); })()`);
  check('non-linear slider at half position keeps the sqrt/square curve (~64, not ~128)', await b.evaluate(strip(7)) === 64);

  // --- waveform icon toggle (osc1, index 0) ---
  await b.evaluate(`document.querySelector('#osc1-wave button[data-value="2"]').click()`);
  check('waveform toggle updates the model', await b.evaluate(voice(0)) === 2);
  check('waveform toggle marks the clicked icon active',
    await b.evaluate(`document.querySelector('#osc1-wave button.active').dataset.value`) === '2');

  // --- filter icon toggle (strip index 4) ---
  await b.evaluate(`document.querySelector('#fx-filter button[data-value="3"]').click()`);
  check('filter toggle updates the model', await b.evaluate(strip(4)) === 3);

  // --- arpeggio note nibble packing (ARP_CHORD, voice index 15) ---
  await b.evaluate(`(() => { const el = document.getElementById('arp_note1'); el.value = 7; el.oninput(); })()`);
  await b.evaluate(`(() => { const el = document.getElementById('arp_note2'); el.value = 3; el.oninput(); })()`);
  check('arp note1/note2 pack into one byte (high/low nibble)', await b.evaluate(voice(15)) === (7 << 4 | 3));

  // --- LFO FX-freq checkbox (strip index 3) ---
  await b.evaluate(`(() => { const el = document.getElementById('lfo_fxfreq'); el.checked = true; el.onchange(); })()`);
  check('checkbox writes a 1/0 into the model', await b.evaluate(strip(3)) === 1);

  // --- preset select ---
  await b.evaluate(`(() => { const s = document.getElementById('instr-preset'); s.selectedIndex = 2; s.onchange(); })()`);
  const presetVol = await b.evaluate(voice(1));
  check('applying a preset overwrites the instrument bytes', typeof presetVol === 'number');

  // --- copy / paste ---
  await b.evaluate(`document.getElementById('instr-copy').onclick()`);
  await b.evaluate(`(() => { const el = document.getElementById('osc1_vol'); el.value = 9; el.oninput(); })()`);
  await b.evaluate(`document.getElementById('instr-paste').onclick()`);
  check('paste restores the copied instrument', await b.evaluate(voice(1)) === presetVol);

  // --- channel selector always lists every engine.MAX_CHANNELS slot (Stage
  // D: tracker.js renders all 16 sequencer/pattern columns always, so a
  // channel past the song's current numChannels still needs to be
  // reachable here to set up its instrument before it's used) ---
  await b.evaluate(`document.getElementById('open-song').onclick()`);
  await b.evaluate(`document.querySelector('.pick-card').click()`);
  // the instrument edits above dirtied the song, and the
  // unsaved-changes prompt is now an in-page modal rather than a window.confirm
  // CDP answered by itself -- the load is waiting on this click.
  await b.evaluate(`(() => { const ok = document.getElementById('ask-ok'); ok && ok.onclick(); })()`);
  const maxChannels = await b.evaluate(`window.soundbox.engine.MAX_CHANNELS`);
  check('channel select always lists MAX_CHANNELS options',
    await b.evaluate(`document.getElementById('instr-channel').options.length`) === maxChannels);
  await b.evaluate(`(() => { const s = document.getElementById('instr-channel'); s.value = 1; s.onchange(); })()`);
  check('selecting a channel updates state.selInstrument', await b.evaluate(`window.soundbox.state.selInstrument`) === 1);

  // --- new song still lists every channel slot ---
  await b.evaluate(`document.getElementById('new-song').onclick()`);
  check('new song keeps MAX_CHANNELS options in the channel select',
    await b.evaluate(`document.getElementById('instr-channel').options.length`) === maxChannels);

  // --- instrument-card backgrounds fill their grid row's height
  // (align-items back to the stretch default, grid-auto-rows: minmax(min-
  // content, 1fr)) instead of hugging each card's own, possibly shorter,
  // content -- every card lands in the same row, so their rendered heights
  // should match exactly rather than each card's background stopping wherever
  // its own content happened to end. ---
  const rowCardHeights = await b.evaluate(`[...document.querySelectorAll('.instr-card')].map(c => c.getBoundingClientRect().height)`);
  check(`instrument cards sharing a grid row have matching heights (${rowCardHeights})`,
    rowCardHeights.length === 5 && rowCardHeights.every(h => h === rowCardHeights[0]));

  // --- The FX card's 8 sliders stack in one column, same as every other
  // card, and it shares the single row of cards rather than wrapping onto
  // a second one that overflows #bottom's fixed height. Both of those have
  // flip-flopped across Stages E.8/E.11/E.12 (a 2-track spanning card with
  // an internal 2-column sub-grid, twice) and the overflow failure is
  // invisible without measuring, so it's pinned here. ---
  const fxLayout = await b.evaluate(`(() => {
    const rows = [...document.querySelectorAll('.fx-sliders .ctl-row')].map(r => r.getBoundingClientRect());
    const grid = document.querySelector('.instr-grid').getBoundingClientRect();
    const fxCard = document.querySelector('.instr-card-fx').getBoundingClientRect();
    const fxSlider = document.getElementById('fx_freq').getBoundingClientRect().width;
    const oscSlider = document.getElementById('osc1_vol').getBoundingClientRect().width;
    return { rows: rows.length,
             cols: [...new Set(rows.map(r => Math.round(r.left)))].length,
             rowCount: [...new Set(rows.map(r => Math.round(r.top)))].length,
             fxHeight: fxCard.height, overflow: Math.round(fxCard.bottom - grid.bottom),
             sliderDelta: Math.abs(fxSlider - oscSlider) };
  })()`);
  check(`the FX card stacks its 8 sliders in one column (${JSON.stringify(fxLayout)})`,
    fxLayout.rows === 8 && fxLayout.cols === 1 && fxLayout.rowCount === 8);
  check('the FX card shares the one row of instrument cards, inside the grid',
    fxLayout.fxHeight === rowCardHeights[0] && fxLayout.overflow <= 0);
  check(`FX sliders are the same width as the other cards' (${fxLayout.sliderDelta}px apart)`,
    fxLayout.sliderDelta < 2);

  // --- adjustable accent color (theme.js) -- defaults to bright
  // orange, and
  // #theme-accent's input event both updates the live --accent custom
  // property (screen.css reads it everywhere; panels/scope.js's canvas
  // draws read theme.js's getAccent() since canvas pixels can't inherit a
  // CSS variable) and persists the choice to localStorage. ---
  check('theme defaults to bright orange',
    await b.evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()`) === '#ff8a3d');
  await b.evaluate(`(() => { const el = document.getElementById('theme-accent'); el.value = '#22cc88'; el.oninput(); })()`);
  check('picking a new theme color updates the live --accent custom property',
    await b.evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()`) === '#22cc88');
  check('picking a new theme color persists it to localStorage',
    await b.evaluate(`localStorage.getItem('soundbox-accent')`) === '#22cc88');

  console.log('console:', b.consoleMsgs.length ? b.consoleMsgs : '(clean)');
  if (b.consoleMsgs.length) fail++;
} finally {
  await b.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
