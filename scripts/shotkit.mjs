// The shared parts of a screenshot script: boot a tools server, capture a
// panel by CSS selector, and print what each figure cost.
//
// A figure has to be REPRODUCIBLE. A UI that keeps changing outgrows a
// hand-cropped picture in a week, so every screenshot in this repo's
// documentation is driven out of the real editor in headless Chrome, with the
// same tests/cdp.mjs driver the suites use.
//
// scripts/tool-shots.mjs (sdftool, stagetool) is the caller.
import { spawn } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * Start `tools/server.js` on `port` and wait for it to answer.
 *
 * A port of its own, away from the dev server (8787) and the test runner
 * (8788), so a shot run is safe while both are open.
 *
 * @returns {Promise<{base: string, stop(): void}>}
 */
export async function startServer(port) {
  const server = spawn('node', [ROOT + 'tools/server.js'], {
    env: { ...process.env, PORT: String(port) },
    stdio: 'ignore',
  });
  const base = `http://localhost:${port}`;
  for (let i = 0; i < 50; i++) {
    await sleep(100);
    try {
      if ((await fetch(`${base}/api/models`)).ok) return { base, stop: () => server.kill() };
    } catch {}
  }
  server.kill();
  throw new Error(`the tools server did not come up on :${port}`);
}

/**
 * A `shot(name, selector?)` bound to one browser and one output directory.
 *
 * With no selector it captures the window; with one it captures the union of
 * everything that matches, plus 4px of margin. `shots` collects the sizes for
 * the summary the caller prints.
 */
export function shotter(b, outDir) {
  mkdirSync(outDir, { recursive: true });
  const shots = [];
  async function shot(name, sel) {
    // CDP's clip is in PAGE coordinates and getBoundingClientRect is in
    // viewport coordinates, so a scrolled panel needs the scroll offsets. The
    // clip is then clamped to the page: a rect even a few pixels wider makes
    // Chrome refit the capture instead of cropping it, and the figure comes
    // back offset rather than merely large.
    const clip = sel && await b.evaluate(`(() => {
      const els = [...document.querySelectorAll(${JSON.stringify(sel)})].filter(e => e.offsetParent || e === document.body);
      if (!els.length) return null;
      const rs = els.map(e => e.getBoundingClientRect());
      const x0 = Math.max(0, Math.floor(Math.min(...rs.map(r => r.left)) + scrollX) - 4);
      const y0 = Math.max(0, Math.floor(Math.min(...rs.map(r => r.top)) + scrollY) - 4);
      const pw = document.documentElement.scrollWidth, ph = document.documentElement.scrollHeight;
      return {
        x: x0, y: y0,
        width: Math.min(pw - x0, Math.ceil(Math.max(...rs.map(r => r.right)) + scrollX) + 4 - x0),
        height: Math.min(ph - y0, Math.ceil(Math.max(...rs.map(r => r.bottom)) + scrollY) + 4 - y0),
      };
    })()`);
    if (sel && !clip) throw new Error(`nothing visible matched ${sel} for ${name}`);
    await b.screenshot(outDir + name, clip || undefined);
    shots.push([name, outDir + name]);
  }
  return { shot, shots };
}

/** Poll `expr` in the page until it is true. Throws on timeout. */
export async function waitFor(b, expr, what, ms = 120000) {
  for (let i = 0; i * 100 < ms; i++) {
    if (await b.evaluate(`!!(${expr})`).catch(() => false)) return;
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** Centre of the first element matching `sel`, in viewport coordinates. */
export const centre = (b, sel) => b.evaluate(`(() => {
  const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();
  return [r.x + r.width / 2, r.y + r.height / 2];
})()`);

/** The viewport rect of the first element matching `sel`. */
export const rectOf = (b, sel) => b.evaluate(`(() => {
  const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
})()`);

export function report(shots) {
  for (const [name, path] of shots)
    console.log(`${name}  ${(statSync(path).size / 1024).toFixed(1)} KB`);
}
