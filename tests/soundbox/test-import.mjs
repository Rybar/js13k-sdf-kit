// JS import: the round trip out
// of and back into the editor. Drives the real UI the way test-basic.mjs
// does -- click #export-js with the download intercepted to capture the text,
// then feed that exact text back through main.js's importSongFile() (the
// same function the open dialog's file input and the drag-and-drop handler
// call) and check what landed in state.song.
//
// The strongest available round-trip assertion is re-export equality:
// songToJS() is lossy on purpose (it trims trailing zeros, unused patterns
// and channels past numChannels), so an imported song can't be deepEqual to
// the pre-export in-memory one -- but songToJS(imported) must be
// byte-identical to the text that was imported, for every song.
//
// The tail of the suite covers the other JS formats the importer accepts: a
// SoundBox v1 export and an old sonant/sonant-x one. Both are converted on the
// way in -- the editor reads and writes the v2 format only, so importing a v1
// song *is* the conversion (engine2.js's fromAny -> convertV1). That is one-way
// by design: there is no route back out to a v1 file.
import { launch } from '../cdp.mjs';
import { BASE } from '../helpers.mjs';

let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'ok ' : 'FAIL'} ${name}`); };

// Export through the real UI with the download intercepted, return the text.
// #export-js only opens the "save file / open in tab" chooser; #export-save-file
// inside it is what actually downloads.
const exportJS = b => b.evaluate(`(async () => {
  let blob;
  // main.js downloads through a native <a download> now (FileSaver.js is
  // gone), so the blob is caught where it is created and the anchor's click
  // is stubbed out to stop a real download landing in the test run.
  const makeURL = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
  URL.createObjectURL = b => { blob = b; return makeURL.call(URL, b); };
  HTMLAnchorElement.prototype.click = function () {};
  const restore = () => { URL.createObjectURL = makeURL; HTMLAnchorElement.prototype.click = click; };
  document.getElementById('export-js').onclick();
  document.getElementById('export-save-file').onclick();
  restore();
  return await blob.text();
})()`);

// Hand the text to the importer as a real File, exactly as a picked/dropped
// file arrives. Resolves once the load has completed.
const importJS = (b, text, name = 'song.js') => b.evaluate(`(async () => {
  await window.soundbox.importSongFile(
    new File([${JSON.stringify(text)}], ${JSON.stringify(name)}, { type: 'text/javascript' }));
  return true;
})()`);

const b = await launch(BASE + '/soundbox/');
try {
  for (let i = 0; i < 50; i++) {
    if (await b.evaluate(`!!window.soundbox`).catch(() => false)) break;
    await new Promise(r => setTimeout(r, 200));
  }

  // --- round trip a real multi-channel song ---
  // The built-in library (tools/soundbox/songs/, covered at the end of this
  // suite) is curated and can be re-curated, so the round trip runs against an
  // inline fixture rather than whatever happens to be first in that list. Deliberately
  // sparse in every way a real export is -- holes in p[], n[]/f[] trimmed
  // well short of patternLen*4 / patternLen*2, channels past numChannels
  // omitted entirely -- so the re-inflate assertion below has work to do.
  const fixture = `export default {
    rowLen: 5513,
    patternLen: 16,
    endPattern: 2,
    numChannels: 3,
    songData: [
      {
        i: [0,192,128,0,3,192,140,0,0,0,5,6,58,0,0,0,0,0,0,0,0,0,2,14,0,32,0,0,0],
        p: [1, 2, 1],
        c: [{ n: [135, 0, 0, 0, 147] }, { n: [140] }]
      },
      {
        i: [2,160,116,1,0,0,0,0,0,0,4,10,47,0,0,0,0,0,0,0,0,0,2,255,0,32,0,0,0],
        p: [, 1, 1],
        c: [{ n: [128, 0, 0, 0, 0, 0, 0, 0, 132], f: [, , , , 28${','.repeat(16)}120] }]
      },
      {
        i: [0,0,128,0,0,0,128,0,60,0,0,0,60,0,0,0,0,0,0,0,0,0,3,0,0,32,0,0,0],
        p: [, , 1],
        c: [{ n: [, , , , 130] }]
      }
    ]
  };`;
  await importJS(b, fixture, 'fixture.js');
  const before = await b.evaluate(`(({rowLen, patternLen, endPattern, numChannels}) =>
    ({rowLen, patternLen, endPattern, numChannels}))(window.soundbox.state.song)`);
  const js = await exportJS(b);

  await importJS(b, js);
  const after = await b.evaluate(`(({rowLen, patternLen, endPattern, numChannels}) =>
    ({rowLen, patternLen, endPattern, numChannels}))(window.soundbox.state.song)`);
  check('import preserves song metadata (rowLen/patternLen/endPattern/numChannels)',
    JSON.stringify(before) === JSON.stringify(after));

  check('re-exporting the imported song reproduces the imported file byte for byte',
    (await exportJS(b)) === js);

  // The export is sparse (holes, trimmed tails, channels dropped past
  // numChannels); the editor assumes the dense fixed-size shape
  // makeNewSong()/binToSong() produce, so the importer has to re-inflate it.
  check('imported song is re-inflated to the dense internal shape', await b.evaluate(`(() => {
    const s = window.soundbox.state.song, e = window.soundbox.engine;
    return s.channels.length === e.MAX_CHANNELS
      && s.instruments.every(i => i.length === e.NUM_INSTR_PARAMS
                                && i.every(v => typeof v === 'number'))
      && s.channels.every(ch =>
           ch.fx.length === e.NUM_FX_PARAMS
           && ch.seq.length === e.MAX_SONG_ROWS
           && ch.seq.every(v => typeof v === 'number')
           && ch.pat.length === e.MAX_PATTERNS
           && ch.pat.every(p => p.n.length === s.patternLen * 4
                             && p.e.length === s.patternLen * 8
                             && p.n.every(v => typeof v === 'number')
                             && p.e.every(v => typeof v === 'number')));
  })()`));

  check('a clean import leaves no unsaved-changes state behind',
    await b.evaluate(`JSON.stringify(window.soundbox.state.song) === JSON.stringify(window.soundbox.state.songUnmodified)`));

  // --- a hand-edited export loads the edit ---
  // Blank song first, so its one pattern is empty and the edit is the only
  // note in the file. Prepending to the first `{n: [` writes note 135 (C-4,
  // i.e. 135 - NOTE_OFFSET = 48 semitones up from the grid's zero)
  // at channel 0 / pattern 1 / row 0, which is what the pattern grid shows
  // at sequencer row 0.
  await b.evaluate(`document.getElementById('new-song').onclick()`);
  const blank = await exportJS(b);
  const cellSel = '#pat-scroll .pat-col:first-child td[data-col="0"][data-row="0"]';
  check('blank song draws an empty first pattern cell',
    await b.evaluate(`document.querySelector(${JSON.stringify(cellSel)}).textContent`) === '');

  await importJS(b, blank.replace('{n: [', '{n: [135,'), 'edited.js');
  check('a hand-edited note survives import into the song data',
    await b.evaluate(`window.soundbox.state.song.channels[0].pat[0].n[0]`) === 135);
  check('the hand-edited note shows up in the tracker grid',
    await b.evaluate(`document.querySelector(${JSON.stringify(cellSel)}).textContent`) === 'C-4');

  // --- garbage in, friendly rejection out ---
  // This reports through the editor's own modal rather than window.alert (see
  // main.js's noticeModal), so the assertion reads the dialog's text out of the
  // page instead of the browser's dialog queue -- and b.dialogs staying empty is
  // itself part of what's checked: a native alert would block the renderer.
  const noticeText = () => b.evaluate(`document.getElementById('picker').classList.contains('open')
    ? document.getElementById('picker-body').textContent : ''`);
  const dialogsBefore = b.dialogs.length;
  await importJS(b, 'this is not a song(', 'garbage.js');
  check('a .js file that does not parse is rejected with a dialog, not an exception',
    /garbage\.js/.test(await noticeText()));
  await b.evaluate(`document.getElementById('picker-cancel').onclick()`);
  await importJS(b, 'export default { hello: 1 };', 'wrong.js');
  check('a .js module without a song-shaped default export is rejected too',
    /wrong\.js/.test(await noticeText()));
  await b.evaluate(`document.getElementById('picker-cancel').onclick()`);
  check('and neither of those went through a native alert', b.dialogs.length === dialogsBefore);
  check('a rejected import leaves the current song alone',
    await b.evaluate(`window.soundbox.state.song.channels[0].pat[0].n[0]`) === 135);

  // --- an export from an older SoundBox build ---
  // Same song shape, but `export default <name> = {...}`: an assignment to an
  // undeclared identifier, which a module (always strict) refuses to evaluate.
  await importJS(b, blank.replace('export default', 'export default mysong ='), 'old-build.js');
  check('an `export default name = {...}` song from an older build still loads',
    (await exportJS(b)) === blank);

  // Builds predating the exponential-decay envelope wrote 28-parameter
  // instruments. Dropping ENV_EXP_DECAY out of an export has to come back as a
  // zero *in that slot*, not as padding on the end -- otherwise every parameter
  // from ARP_CHORD on is silently reinterpreted.
  //
  // Run against the v1 fixture above rather than against a fresh export: the
  // editor writes v2 now, so it can no longer produce a file in the shape this
  // realignment exists to repair. The realignment itself is unchanged code in
  // engine.js, reached through engine2.fromAny().
  // The 29-parameter instrument from the fixture with ENV_EXP_DECAY (index 13)
  // taken out, which is exactly what those builds wrote.
  const shortInstr = fixture.replace(
    'i: [0,192,128,0,3,192,140,0,0,0,5,6,58,0,0,0,0,0,0,0,0,0,2,14,0,32,0,0,0]',
    'i: [0,192,128,0,3,192,140,0,0,0,5,6,58,0,0,0,0,0,0,0,0,2,14,0,32,0,0,0]');
  check('the legacy fixture really is one parameter shorter', shortInstr !== fixture);
  await importJS(b, shortInstr, 'no-exp-decay.js');
  const legacyExport = await exportJS(b);
  await importJS(b, fixture, 'fixture.js');
  // The strongest statement of "realigns", and one that cannot be wrong about
  // which index is which: the short file has to convert to the same song the
  // full one does. Padding at the end instead would shift ARP_CHORD onwards
  // and the two would differ.
  check('a 28-parameter instrument from a pre-ENV_EXP_DECAY build realigns',
    legacyExport === await exportJS(b));

  // The automation lane shifts with it: a v1 fx command is a parameter index
  // plus one, so a legacy command at or past the inserted slot has to move up
  // too. On the way into v2 an fx command becomes a PARAM command, whose
  // number is 32 plus the strip index -- so this checks both conversions at
  // once. 28 addresses FX_DELAY_AMT (v1 index 27), which is strip index 11.
  await importJS(b, fixture.replace('{ n: [135, 0, 0, 0, 147] }',
    `{ n: [135, 0, 0, 0, 147], f: [28${','.repeat(16)}42] }`), 'legacy-fx.js');
  check('an fx command from a v1 song converts to the matching PARAM command',
    await b.evaluate(`(() => {
      const e = window.soundbox.engine, st = window.soundbox.state;
      const p = st.song.channels[0].pat[0], L = st.song.patternLen;
      // convertV1 puts it in the first voice column of that row with a free
      // effect slot; the note in column 0 already carries a GATE.
      for (let c = 0; c < 4; c++) {
        const s = c * L * 2;
        if (p.e[s] === e.PARAM + e.FX_DELAY_AMT) return p.e[s + 1] === 42;
      }
      return false;
    })()`));

  // --- the other JS song format: an old sonant/sonant-x editor export ---
  // Named instrument properties instead of `i[]`, one note column per row, no
  // f[], envelope times in raw samples, filter frequency in Hz. engine.js's
  // sonantXToSong() converts it on the way in (same arithmetic as the vendored
  // sonantBinToSong() does for the binary flavor of the same format).
  const sonantX = `export default {
    rowLen: 5513,
    endPattern: 5,
    songData: [{
      osc1_oct: 7, osc1_det: 0, osc1_detune: 0, osc1_xenv: 1, osc1_vol: 255, osc1_waveform: 0,
      osc2_oct: 8, osc2_det: 1, osc2_detune: 9, osc2_xenv: 0, osc2_vol: 128, osc2_waveform: 2,
      noise_fader: 0,
      env_attack: 100, env_sustain: 0, env_release: 4800, env_master: 88,
      fx_filter: 2, fx_freq: 600, fx_resonance: 128,
      fx_delay_time: 0, fx_delay_amt: 0, fx_pan_freq: 0, fx_pan_amt: 0,
      lfo_osc1_freq: 0, lfo_fx_freq: 0, lfo_freq: 0, lfo_amt: 0, lfo_waveform: 0,
      p: [1, 0, 1],
      c: [{ n: [135, 0, 0, 147] }]
    }],
    songLen: 12
  };`;
  await importJS(b, sonantX, 'sonant.js');
  check('a sonant-x export imports with a derived song shape', await b.evaluate(`(() => {
    const s = window.soundbox.state.song;
    // endPattern comes from the sequencer data (last row with a pattern),
    // not from sonant's own differently-counted endPattern field.
    return s.rowLen === 5513 && s.patternLen === 32 && s.endPattern === 2 && s.numChannels === 1;
  })()`));
  check('sonant-x instrument properties convert to a v2 voice and strip', await b.evaluate(`(() => {
    const e = window.soundbox.engine, s = window.soundbox.state.song;
    const i = s.instruments[s.channels[0].ins], fx = s.channels[0].fx;
    return i[e.OSC1_SEMI] === 116 && i[e.OSC1_XENV] === 64 && i[e.OSC1_VOL] === 88
      && i[e.OSC2_SEMI] === 129 && i[e.OSC2_DETUNE] === 9 && i[e.OSC2_VOL] === 22
      && i[e.ENV_ATTACK] === 5 && i[e.ENV_RELEASE] === 35 && i[e.ARP_CHORD] === 0
      // The v2 envelope holds at full level and is ended by a gate, which is
      // what reproduces v1's fixed note length -- see engine2.js's convertV1.
      && i[e.ENV_DECAY] === 0 && i[e.ENV_SUSTAIN_LEVEL] === 255
      && fx[e.FX_FREQ] === 14 && fx[e.FX_RESONANCE] === 127
      && fx[e.FX_DRIVE] === 32 && fx[e.FX_DIST] === 0;
  })()`));
  check('sonant-x notes land in the first of the four voice columns', await b.evaluate(`(() => {
    const n = window.soundbox.state.song.channels[0].pat[0].n;
    return n[0] === 135 && n[3] === 147 && n.slice(32).every(v => v === 0);
  })()`));
  check('the converted sonant-x song shows up in the tracker grid',
    await b.evaluate(`document.querySelector(${JSON.stringify(cellSel)}).textContent`) === 'C-4');

  // Converting is one-way: the result is a v2 song, so exporting and
  // re-importing it has to be a fixed point.
  const converted = await exportJS(b);
  await importJS(b, converted, 'converted.js');
  check('a converted sonant-x song survives a further export/import unchanged',
    (await exportJS(b)) === converted);

  await importJS(b, sonantX.replace('fx_filter: 2', 'fx_filter: 4'), 'sonant-notch.js');
  check('a sonant filter mode SoundBox lacks falls back to an open lowpass',
    await b.evaluate(`(() => {
      const e = window.soundbox.engine, fx = window.soundbox.state.song.channels[0].fx;
      return fx[e.FX_FILTER] === 2 && fx[e.FX_FREQ] === 255;
    })()`));

  // --- drag and drop ---
  check('dropping a song file on the page imports it', await b.evaluate(`(async () => {
    const dt = new DataTransfer();
    dt.items.add(new File([${JSON.stringify(js)}], 'dropped.js', { type: 'text/javascript' }));
    document.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true }));
    const shown = document.getElementById('drop-hint').classList.contains('open');
    document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true }));
    for (let i = 0; i < 50 && window.soundbox.state.song.numChannels === 1; i++)
      await new Promise(r => setTimeout(r, 100));
    return shown
      && !document.getElementById('drop-hint').classList.contains('open')
      && window.soundbox.state.song.numChannels === ${after.numChannels};
  })()`));

  // --- the built-in song library ---
  // songs/index.js is a manifest, so a typo in a filename is a 404 nobody
  // notices until a card is clicked. Load every entry for real (the same
  // dynamic import + normalizeSong the dialog does) and check each one
  // actually produces a song.
  const library = await b.evaluate(`(async () => {
    const bad = [];
    for (const entry of window.soundbox.DEMO_SONGS) {
      const song = await window.soundbox.loadDemoSong(entry).catch(e => String(e));
      if (!song || typeof song !== 'object' || !song.channels || !song.instruments) bad.push(entry.file);
    }
    return { total: window.soundbox.DEMO_SONGS.length, bad,
             sections: [...new Set(window.soundbox.DEMO_SONGS.map(e => e.section))] };
  })()`);
  check(`every song in the built-in library loads (${library.total} entries${library.bad.length ? ', bad: ' + library.bad : ''})`,
    library.total > 0 && library.bad.length === 0);
  check(`the library is split into Songs and SFX (${library.sections})`,
    JSON.stringify(library.sections) === JSON.stringify(['Songs', 'SFX']));

  // And the dialog renders both sections plus one card per entry.
  const dialog = await b.evaluate(`(() => {
    document.getElementById('open-song').onclick();
    const sections = [...document.querySelectorAll('#picker-grid .pick-section')].map(e => e.textContent);
    const cards = document.querySelectorAll('#picker-grid .pick-card').length;
    document.getElementById('picker-cancel').onclick();
    return { sections, cards };
  })()`);
  check(`the open dialog lists both sections and every entry (${JSON.stringify(dialog)})`,
    JSON.stringify(dialog.sections) === JSON.stringify(['Songs', 'SFX']) && dialog.cards === library.total);

  // Clicking a card loads that song and clears the dirty flag, same as an
  // import does.
  const picked = await b.evaluate(`(async () => {
    document.getElementById('open-song').onclick();
    const card = document.querySelector('#picker-grid .pick-card');
    await card.onclick();
    const s = window.soundbox.state.song;
    return { open: document.getElementById('picker').classList.contains('open'),
             numChannels: s.numChannels,
             clean: JSON.stringify(s) === JSON.stringify(window.soundbox.state.songUnmodified) };
  })()`);
  check(`clicking a library card loads the song and closes the dialog (${JSON.stringify(picked)})`,
    !picked.open && picked.numChannels > 1 && picked.clean);

  console.log('console:', b.consoleMsgs.length ? b.consoleMsgs : '(clean)');
  if (b.consoleMsgs.length) fail++;
} finally {
  await b.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
