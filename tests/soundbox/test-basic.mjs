// Voxby basics: the /soundbox dev-server routing, the songToJS() export format
// (`export default {...}`, not `var song = {...}`), the manual, and the file/
// transport bar — window.soundbox hook, New/Open/Export JS/Export WAV, the
// render-progress dialog. Driven the same way the other tool suites drive
// tools/scenetool/main.js: real clicks against real ids, plus the window.soundbox
// hook for setup and assertions. The download is intercepted at
// URL.createObjectURL rather than triggering a real browser download.
import { launch } from '../cdp.mjs';
import { BASE } from '../helpers.mjs';

let pass = 0, fail = 0;
let roleSeen = false;
const check = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'ok ' : 'FAIL'} ${name}`); };

// --- server routing (plain fetch, no browser needed) ---
{
  const bare = await fetch(BASE + '/soundbox', { redirect: 'manual' });
  check('bare /soundbox redirects (relative asset paths need the trailing slash)',
    bare.status === 302 && bare.headers.get('location') === '/soundbox/');

  const page = await fetch(BASE + '/soundbox/');
  check('/soundbox/ serves the editor page', page.ok && (await page.text()).includes('<title>'));

  for (const [path, type] of [
    ['/soundbox/main.js', 'javascript'],
    ['/soundbox/engine.js', 'javascript'],
    ['/soundbox/screen.css', 'text/css'],
    ['/soundbox/favicon.ico', 'image/x-icon'],
    ['/soundbox/gpl.txt', 'text/plain'],
  ]) {
    const res = await fetch(BASE + path);
    check(`${path} serves as ${type}`, res.ok && res.headers.get('content-type').includes(type));
  }

  check('other tools are unaffected (/scene still serves)', (await fetch(BASE + '/scene')).ok);

  // --- the manual. Its figures are generated files (`npm run help-shots`)
  // referenced by hand-written markup, so the check
  // that matters is that every one of them still resolves -- a renamed or
  // dropped shot is otherwise a broken image nobody sees until they read the
  // manual. ---
  const helpRes = await fetch(BASE + '/soundbox/help.html');
  const helpHTML = helpRes.ok ? await helpRes.text() : '';
  check('/soundbox/help.html serves the Voxby manual',
    helpRes.ok && /<title>Voxby\s*[-—–]\s*manual<\/title>/.test(helpHTML));
  check('the manual references no gui/ sprite assets (that directory is gone)',
    !/gui\//.test(helpHTML.replace(/<!--[\s\S]*?-->/g, '')));

  const figures = [...helpHTML.matchAll(/<img src="([^"]+)"/g)].map(m => m[1]);
  const missing = [];
  for (const src of figures) if (!(await fetch(`${BASE}/soundbox/${src}`)).ok) missing.push(src);
  check(`every figure in the manual resolves (${figures.length} images${missing.length ? ', missing: ' + missing : ''})`,
    figures.length >= 8 && !missing.length);

  const cssRes = await fetch(BASE + '/soundbox/help.css');
  check('help.css serves and pulls no webfont (the manual must work offline)',
    cssRes.ok && !/@import/.test(await cssRes.text()));
}

// --- live page ---
const b = await launch(BASE + '/soundbox/');
try {
  for (let i = 0; i < 50; i++) {
    if (await b.evaluate(`!!window.soundbox`).catch(() => false)) break;
    await new Promise(r => setTimeout(r, 200));
  }
  check('main.js booted and installed the window.soundbox test hook',
    await b.evaluate(`!!window.soundbox && !!window.soundbox.state.song`));

  // --- startup audio-unlock gate, shown until a real trusted
  // click on its Start button resumes the shared audioContext (tools/
  // soundbox/audio.js) used by both song playback and the jammer. ---
  check('audio gate is open at boot', await b.evaluate(`!document.getElementById('audio-gate').classList.contains('closed')`));
  const gateBtn = await b.evaluate(`(() => { const r = document.getElementById('audio-gate-start').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  await b.click(...gateBtn);
  check('clicking Start closes the audio gate and resumes the shared context',
    await b.evaluate(`document.getElementById('audio-gate').classList.contains('closed')`)
    && await b.evaluate(`(async () => { for (let i = 0; i < 20 && window.soundbox.getAudioState() !== 'running'; i++) await new Promise(r => setTimeout(r, 100)); return window.soundbox.getAudioState() === 'running'; })()`));

  // --- export JS ---
  const js = await b.evaluate(`(async () => {
    let blob;
    // main.js downloads through a native <a download> now (FileSaver.js is
    // gone), so the blob is caught where it is created and the anchor's click
    // is stubbed out to stop a real download landing in the test run.
    const makeURL = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = b => { blob = b; return makeURL.call(URL, b); };
    HTMLAnchorElement.prototype.click = function () {};
    const restore = () => { URL.createObjectURL = makeURL; HTMLAnchorElement.prototype.click = click; };
    // #export-js only opens the "save file / open in tab" chooser now; the
    // download itself hangs off #export-save-file inside it.
    document.getElementById('export-js').onclick();
    document.getElementById('export-save-file').onclick();
    restore();
    return await blob.text();
  })()`);
  check('export starts with a real `export default {`, not `var song =`',
    js.trimStart().split('\n').find(l => !l.trimStart().startsWith('//') && l.trim())
      .trim() === 'export default {');
  check('export never declares a `song` variable', !/\bvar\s+song\b/.test(js));

  // Prove it's not just string shape — the text really is a loadable ES
  // module with the expected default export.
  const shape = await b.evaluate(`(async () => {
    const url = URL.createObjectURL(new Blob([${JSON.stringify(js)}], { type: 'text/javascript' }));
    const mod = await import(url);
    return typeof mod.default === 'object'
      && Array.isArray(mod.default.channels)
      && Array.isArray(mod.default.instruments)
      && typeof mod.default.numChannels === 'number';
  })()`);
  check('export is a real ES module with a default song object', shape);

  // --- open (demo song picker) ---
  await b.evaluate(`document.getElementById('open-song').onclick()`);
  const cardCount = await b.evaluate(`document.querySelectorAll('.pick-card').length`);
  check('open dialog lists demo songs', cardCount > 0);

  const beforeChannels = await b.evaluate(`window.soundbox.state.song.numChannels`);
  await b.evaluate(`document.querySelector('.pick-card').click()`);
  // Each card fetches its song with a dynamic import() rather
  // than reading an already-loaded blob (see main.js's loadDemoSong), so the
  // click handler is async -- reading the song straight after the click races
  // the import, and losing that race also lets the load land *after* the New
  // Song check below and clobber it.
  let afterChannels = beforeChannels;
  for (let i = 0; i < 50 && afterChannels === beforeChannels; i++) {
    await new Promise(r => setTimeout(r, 100));
    afterChannels = await b.evaluate(`window.soundbox.state.song.numChannels`);
  }
  check('picking a demo song loads it (channel count changes from the blank default)',
    afterChannels !== beforeChannels);
  check('open dialog closes after picking a song',
    await b.evaluate(`!document.getElementById('picker').classList.contains('open')`));

  // --- new song ---
  await b.evaluate(`document.getElementById('new-song').onclick()`);
  const numChannels = await b.evaluate(`window.soundbox.state.song.numChannels`);
  check('new song resets to a blank default song', numChannels === 1);

  // --- the unsaved-changes prompt is the editor's own modal, not window.confirm.
  // Being in-page makes it asynchronous, so the handlers that raise it are async
  // too -- that's the part worth pinning: Cancel has to leave the song alone. ---
  await b.evaluate(`(() => { window.soundbox.state.song.rowLen = 4000; })()`);   // dirty it
  b.evaluate(`document.getElementById('new-song').onclick()`);                   // deliberately not awaited: it blocks on the prompt
  await new Promise(r => setTimeout(r, 200));
  check('editing then New raises an in-page prompt rather than window.confirm',
    await b.evaluate(`document.getElementById('picker').classList.contains('open') && !!document.getElementById('ask-ok')`)
    && b.dialogs.length === 0);
  await b.evaluate(`document.getElementById('picker-cancel').onclick()`);
  await new Promise(r => setTimeout(r, 100));
  check('cancelling it keeps the song being edited',
    await b.evaluate(`window.soundbox.state.song.rowLen`) === 4000
    && await b.evaluate(`!document.getElementById('picker').classList.contains('open')`));

  b.evaluate(`document.getElementById('new-song').onclick()`);
  await new Promise(r => setTimeout(r, 200));
  await b.evaluate(`document.getElementById('ask-ok').onclick()`);
  await new Promise(r => setTimeout(r, 100));
  check('discarding it starts the new song',
    await b.evaluate(`window.soundbox.state.song.rowLen`) !== 4000
    && await b.evaluate(`!document.getElementById('picker').classList.contains('open')`));

  // --- hover documentation on everything. The manual leans on it ("every control
  // has a hover tip"), and a new control with no title is easy to add without
  // noticing. ---
  const untitled = await b.evaluate(`(() => {
    const sels = ['#top button', '#top label', '#instrument-panel button', '#instrument-panel select',
                  '#keyboard-panel button', '#scope-panel button', '#scope-panel canvas'];
    return sels.flatMap(s => [...document.querySelectorAll(s)])
      .filter(el => !el.title && !el.closest('[title]'))
      .map(el => el.id || el.tagName + '.' + el.className);
  })()`);
  check(`every control in the chrome has a hover tip${untitled.length ? ' (missing: ' + untitled + ')' : ''}`,
    untitled.length === 0);
  check('the top bar offers the manual',
    await b.evaluate(`!!document.getElementById('help-btn')`));

  // --- export WAV (off-thread synth render via player.js/player-worker.js) ---
  const wavSize = await b.evaluate(`(async () => {
    let blob;
    // main.js downloads through a native <a download> now (FileSaver.js is
    // gone), so the blob is caught where it is created and the anchor's click
    // is stubbed out to stop a real download landing in the test run.
    const makeURL = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = b => { blob = b; return makeURL.call(URL, b); };
    HTMLAnchorElement.prototype.click = function () {};
    const restore = () => { URL.createObjectURL = makeURL; HTMLAnchorElement.prototype.click = click; };
    document.getElementById('export-wav').onclick();
    await new Promise(res => { const iv = setInterval(() => { if (blob) { clearInterval(iv); res(); } }, 100); });
    restore();
    return blob.size;
  })()`);
  check('export WAV renders real audio data (44-byte header + samples)', wavSize > 44);

  // --- the render-progress dialog. A real song takes seconds to synthesise, and
  // Play with no feedback reads as a broken button; the bar is driven by
  // player-worker.js's per-row progress messages. Needs a song long enough to
  // outlast main.js's PROGRESS_DELAY, hence loading one from the library. ---
  await b.evaluate(`(async () => {
    const entry = window.soundbox.DEMO_SONGS.find(e => /greeble-title/.test(e.file));
    window.soundbox.loadSong(await window.soundbox.loadDemoSong(entry));
  })()`);
  b.evaluate(`document.getElementById('play-song').onclick()`);   // not awaited: the render runs while we poll
  const seen = [];
  let playing = false;
  for (let i = 0; i < 200 && !playing; i++) {
    await new Promise(r => setTimeout(r, 50));
    const s = JSON.parse(await b.evaluate(`(() => {
      const pct = document.getElementById('gen-pct'), track = document.getElementById('gen-track');
      return JSON.stringify({
        open: document.getElementById('picker').classList.contains('open'),
        pct: pct && pct.textContent,
        role: track && track.getAttribute('role'),
        playing: window.soundbox.state.playing });
    })()`));
    if (s.open && s.pct !== null && !seen.includes(s.pct)) seen.push(s.pct);
    if (s.open && s.role) roleSeen = true;
    playing = s.playing;
  }
  check(`rendering a long song puts up a progress dialog (${seen.slice(0, 3).join(' ')} … ${seen.slice(-1)})`,
    seen.length >= 2);
  check('the bar actually advances rather than sitting at one value',
    parseInt(seen.at(-1)) > parseInt(seen[0]));
  check('it is a real progressbar for a screen reader too', roleSeen);
  check('the song plays once the render finishes, and the dialog goes away',
    playing && await b.evaluate(`!document.getElementById('picker').classList.contains('open')`));
  await b.evaluate(`document.getElementById('stop-song').onclick()`);

  // Cancelling abandons the render: the worker can't be interrupted, so what has
  // to hold is that its result is dropped and nothing starts playing.
  b.evaluate(`document.getElementById('play-song').onclick()`);
  for (let i = 0; i < 100; i++) {
    if (await b.evaluate(`document.getElementById('picker').classList.contains('open') && !!document.getElementById('gen-bar')`)) break;
    await new Promise(r => setTimeout(r, 50));
  }
  await b.evaluate(`document.getElementById('picker-cancel').onclick()`);
  await new Promise(r => setTimeout(r, 6000));
  check('cancelling a render drops it instead of playing when it lands',
    await b.evaluate(`window.soundbox.state.playing`) === false);

  console.log('console:', b.consoleMsgs.length ? b.consoleMsgs : '(clean)');
  if (b.consoleMsgs.length) fail++;
} finally {
  await b.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
