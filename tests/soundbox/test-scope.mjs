// Voxby scope panel (tools/soundbox/panels/scope.js):
// tools/soundbox/panels/scope.js, rendered into #scope-panel next to the
// keyboard. The actual waveform/spectrum drawing against song playback is
// exercised indirectly by test-tracker.mjs's playback section (drawScope()
// runs on every rAF tick during real playback there, in both modes -- see
// that file -- so a throw in either draw path would show up as a console
// exception in that suite) -- this file covers the panel's own DOM/mode-
// cycling behavior, plus the jammer source end to end (a real click needs
// to reach jammer.js's own getData(), not just drawScope()'s duck-typed
// call site).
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

  // --- dismiss the startup audio-unlock gate with a real
  // trusted click (Input.dispatchMouseEvent, not the suite's usual
  // synthetic dispatchEvent) -- that's the one gesture that resumes the
  // shared audioContext (tools/soundbox/audio.js) for the rest of this
  // suite, including the jammer click further down. ---
  const gateBtn = await b.evaluate(`(() => { const r = document.getElementById('audio-gate-start').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  await b.click(...gateBtn);
  check('clicking Start closes the audio gate', await b.evaluate(`document.getElementById('audio-gate').classList.contains('closed')`));

  check('scope panel is no longer a .wip placeholder',
    await b.evaluate(`!document.getElementById('scope-panel').classList.contains('wip')`));
  // moved out of #keyboard-row into #bottom (next to the
  check('scope panel sits alongside the instrument panel in #bottom',
    await b.evaluate(`document.getElementById('bottom').contains(document.getElementById('scope-panel'))`)
    && await b.evaluate(`document.getElementById('bottom').contains(document.getElementById('instrument-panel'))`));
  check('renders a canvas', await b.evaluate(`!!document.getElementById('scope-canvas')`));
  // canvas.width/height (the backing bitmap, read back from the
  // panel's own rendered clientWidth/clientHeight -- see initScopePanel())
  // should have grown well past the old fixed 200x68 now that the panel is
  // sized to its own box, not just stretched via CSS.
  const scopeDims = await b.evaluate(`(() => { const c = document.getElementById('scope-canvas'); return [c.width, c.height]; })()`);
  check(`scope canvas backing bitmap grew past the old 200x68 default (${scopeDims})`, scopeDims[0] > 300 && scopeDims[1] > 150);
  check('canvas is visible by default (oscilloscope mode)', await b.evaluate(`document.getElementById('scope-toggle').textContent`) === 'Osc');

  // --- the button cycles modes (oscilloscope -> spectrometer ->
  // waterfall) instead of hiding the column -- there's no
  // "off" state anymore ---
  await b.evaluate(`document.getElementById('scope-toggle').onclick()`);
  check('toggle button switches to spectrometer mode', await b.evaluate(`document.getElementById('scope-toggle').textContent`) === 'Spec');
  check('canvas stays visible in spectrometer mode',
    await b.evaluate(`getComputedStyle(document.getElementById('scope-canvas')).display`) !== 'none');
  await b.evaluate(`document.getElementById('scope-toggle').onclick()`);
  check('toggle button advances to waterfall mode', await b.evaluate(`document.getElementById('scope-toggle').textContent`) === 'Wfall');
  check('canvas stays visible in waterfall mode',
    await b.evaluate(`getComputedStyle(document.getElementById('scope-canvas')).display`) !== 'none');

  // --- the waterfall mode scrolls the canvas itself
  // (ctx.drawImage(ctx.canvas, -1, 0)) rather than clearing+redrawing from
  // scratch like the other two modes -- worth its own smoke check that it
  // actually paints color, not just that it doesn't throw (a throw would
  // already show up in the console check at the end of this suite). ---
  await b.evaluate(`document.querySelector('.kb-white').dispatchEvent(new MouseEvent('mousedown', {bubbles:true}))`);
  await b.evaluate(`document.dispatchEvent(new MouseEvent('mouseup', {bubbles:true}))`);
  let sawColor = false;
  for (let i = 0; i < 30 && !sawColor; i++) {
    await new Promise(r => setTimeout(r, 30));
    sawColor = await b.evaluate(`(() => {
      const c = document.getElementById('scope-canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      for (let i = 0; i < d.length; i += 4) {
        // background is #0c0d10 -- anything with real saturation (R/G/B
        // spread out, not a near-gray) means a waterfall column painted.
        if (Math.max(d[i], d[i+1], d[i+2]) - Math.min(d[i], d[i+1], d[i+2]) > 40) return true;
      }
      return false;
    })()`);
  }
  check('jamming in waterfall mode paints a colored column', sawColor);

  await b.evaluate(`document.getElementById('scope-toggle').onclick()`);
  check('toggle button cycles back to oscilloscope mode', await b.evaluate(`document.getElementById('scope-toggle').textContent`) === 'Osc');

  // --- the jammer instance itself exists from boot (main.js's
  // refresh() -> syncJammer() -> ensureJammer() runs once at startup). Its
  // audio now flows through the shared audioContext (tools/soundbox/
  // audio.js), already resumed above by the gate click, so a plain
  // synthetic mousedown is enough here -- no per-click trust requirement
  // remains once that one shared context is running. ---
  // Pressed and released, not just pressed: a v2 note is held until it is let
  // go, so an unmatched mousedown leaves it sounding for the rest of the suite
  // -- which it did, and it broke the silent-stretch check far below. The
  // release is queued for after the measurement so there is something to hear
  // in between.
  await b.evaluate(`document.querySelector('.kb-white').dispatchEvent(new MouseEvent('mousedown', {bubbles:true}))`);
  let sawAudio = false;
  for (let i = 0; i < 30 && !sawAudio; i++) {
    await new Promise(r => setTimeout(r, 100));
    sawAudio = await b.evaluate(`(() => {
      const j = window.soundbox.getJammer();
      return !!j && j.getData(0, 64).some(v => v !== 0);
    })()`);
  }
  check('clicking a piano key makes the jammer produce non-silent sample data', sawAudio);

  // --- raw sample non-silence (above) isn't the same
  // as the canvas actually *showing* it, so this measures the trace's real
  // max deflection from the canvas's vertical center, in pixels, straight
  // off the canvas's ImageData. That distinction is the whole point: the
  // bug this stage fixed had drawScope() faithfully redrawing every single
  // frame while the trace stayed pinned flat, which no getData()-level
  // assertion can tell apart from working correctly.
  const scopeMaxDeflection = () => b.evaluate(`(() => {
    const c = document.getElementById('scope-canvas');
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const midY = c.height / 2;
    let maxDev = 0;
    for (let x = 0; x < c.width; x++) {
      for (let y = 0; y < c.height; y++) {
        const i = (y * c.width + x) * 4;
        if (d[i] + d[i+1] + d[i+2] > 150) {
          const dev = Math.abs(y - midY);
          if (dev > maxDev) maxDev = dev;
        }
      }
    }
    return maxDev;
  })()`);
  let maxDev = 0;
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 30));
    maxDev = Math.max(maxDev, await scopeMaxDeflection());
  }
  check(`clicking a piano key visibly deflects the oscilloscope trace (max ${maxDev}px off center)`, maxDev > 10);
  // Let go of it now that both measurements are taken. See the mousedown above.
  await b.evaluate(`document.dispatchEvent(new MouseEvent('mouseup', {bubbles:true}))`);

  // --- pressing a *physical* keyboard key (not
  // clicking the on-screen piano) must also reach the jammer. Before this
  // stage it silently didn't -- jammer.js's own audio-unlock only listened
  // for 'click', so a keyboard-only user's notes never made a sound (and
  // therefore never showed on the scope) unless they happened to click
  // something else first. The shared/gate-unlocked context fixes this
  // regardless of which input method reaches previewNote/addNote first. ---
  await b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {code:'KeyX', bubbles:true}))`);
  let sawKeyAudio = false;
  for (let i = 0; i < 30 && !sawKeyAudio; i++) {
    await new Promise(r => setTimeout(r, 100));
    sawKeyAudio = await b.evaluate(`(() => {
      const j = window.soundbox.getJammer();
      return !!j && j.getData(0, 64).some(v => v !== 0);
    })()`);
  }
  let keyMaxDev = 0;
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 30));
    keyMaxDev = Math.max(keyMaxDev, await scopeMaxDeflection());
  }
  await b.evaluate(`document.dispatchEvent(new KeyboardEvent('keyup', {code:'KeyX', bubbles:true}))`);
  check('pressing a physical keyboard key makes the jammer produce non-silent sample data', sawKeyAudio);
  check(`pressing a physical keyboard key visibly deflects the oscilloscope trace (max ${keyMaxDev}px off center)`, keyMaxDev > 10);

  // --- jamming while
  // a song is *playing*. Everything above jams on a fresh page with
  // state.playing === false, which is exactly why the suites stayed green
  // through a bug that shows up immediately in real use -- main.js's rAF tick
  // used to hand drawScope a single source picked as
  // `state.playing && currentPlayer ? currentPlayer : getJammer()`, so for
  // the whole duration of a rendered song the jammer was dropped no matter
  // how loud it was. A song that's one note in a long sequence is mostly
  // silence, so the real-world flow (play your pattern, then jam over it)
  // drew a flat line. Measured before the fix: jammer peak 0.46, scope
  // deflection 1px; the identical jam after pressing Stop, 33px.
  //
  // Reproduce that exact shape: one note at sequence step 0, song extended
  // far past it, play, let the note decay to silence, then jam. ---
  await b.evaluate(`(() => {
    const s = window.soundbox.state.song, e = window.soundbox.engine;
    s.channels[0].pat[0].n[0] = 147;   // one note in pattern 1, row 0
    // ...and a note-off two rows later. The default v2 instrument has a
    // sustain level, so it holds until something releases it -- without this
    // the note simply never stops, and the "silent stretch" below is not
    // silent. That is the v2 envelope working, not a bug.
    s.channels[0].pat[0].n[2] = e.NOTE_OFF;
    s.channels[0].seq[0] = 1;
    s.channels[0].seq[20] = 1;         // ...and a long silent tail after it
  })()`);
  await b.evaluate(`document.getElementById('play-song').onclick()`);
  for (let i = 0; i < 60 && !(await b.evaluate(`window.soundbox.state.playing`)); i++)
    await new Promise(r => setTimeout(r, 50));
  // Let the opening note fully decay -- the song keeps "playing" through the
  // silence that follows, which is the window the bug lived in.
  await new Promise(r => setTimeout(r, 2500));
  const silentDev = await scopeMaxDeflection();
  check(`a playing song's silent stretch draws a flat trace (max ${silentDev}px off center)`, silentDev <= 3);

  await b.evaluate(`document.querySelector('.kb-white').dispatchEvent(new MouseEvent('mousedown', {bubbles:true}))`);
  await b.evaluate(`document.dispatchEvent(new MouseEvent('mouseup', {bubbles:true}))`);
  let jamOverSongDev = 0;
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 30));
    jamOverSongDev = Math.max(jamOverSongDev, await scopeMaxDeflection());
  }
  check(`jamming while a song is playing still deflects the trace (max ${jamOverSongDev}px off center, state.playing=${await b.evaluate(`window.soundbox.state.playing`)})`,
    jamOverSongDev > 10 && await b.evaluate(`window.soundbox.state.playing`) === true);
  await b.evaluate(`document.getElementById('stop-song').onclick()`);

  // --- The scope column fills whatever is left of #bottom to the right of the
  // instrument panel (flex: 1), and "whatever is left" is a fixed share: the
  // instrument panel is pinned at exactly 66% of #bottom's content box
  // (flex: 0 0 66%, neither growing nor shrinking). Two things to hold, then --
  // that exact split, and the scope's right edge landing at the window's. ---
  const widths = await b.evaluate(`(() => {
    const instr = document.getElementById('instrument-panel').getBoundingClientRect();
    const scope = document.getElementById('scope-panel').getBoundingClientRect();
    // 60% resolves against #bottom's *content* box (it has 10px of side
    // padding), so measure that, not clientWidth.
    const bottom = document.getElementById('bottom'), cs = getComputedStyle(bottom);
    return { instrWidth: instr.width, scopeWidth: scope.width, scopeRight: scope.right,
             bottomInner: bottom.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
             winWidth: innerWidth };
  })()`);
  check(`instrument panel takes exactly 66% of the bottom row, scope fills the rest to the right edge (${JSON.stringify(widths)})`,
    Math.abs(widths.instrWidth - widths.bottomInner * 0.66) < 1
    && Math.abs(widths.scopeWidth - (widths.bottomInner * 0.34 - 16)) < 1
    && widths.winWidth - widths.scopeRight < 20);

  console.log('console:', b.consoleMsgs.length ? b.consoleMsgs : '(clean)');
  if (b.consoleMsgs.length) fail++;
} finally {
  await b.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
