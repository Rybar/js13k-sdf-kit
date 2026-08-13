# tests — headless-Chrome regression suites

Dev-only; nothing here ships. Most suites drive the **real sdftool and
stagetool pages** — and through them the real `src/js/core/` runtime — in
headless Chrome over the Chrome DevTools Protocol: actual pointer and
keyboard input, actual pixels read back. The sdf, clip, rig and fit suites
need no browser at all, because those runtimes have no DOM dependency.

## Run

```
npm test                # everything (boots its own tools server on :8788)
npm test -- mirror      # only suites whose filename matches "mirror"
npm run test:dist       # smoke-test dist/index.html (run `npm run build` first)
```

Requirements: `google-chrome` on PATH (or set `CHROME=/path/to/chrome`).
No npm dependencies — the driver (`cdp.mjs`) uses Node's built-in
WebSocket/fetch. `TOOLS_PORT` overrides the test server port (default
8788, deliberately not the dev server's 8787, so `npm test` is safe while
`npm run tools` is open).

The `soundbox/` suites need the submodule:
`git submodule update --init`.

## Layout

- `run.mjs` — starts `tools/server.js` (the sdftool at `/sdf`, the stagetool
  at `/stage`, soundbox at `/soundbox/`, a landing page at `/`), runs every
  `<tool>/test-*.mjs` sequentially, prints a summary, exit code 1 on any
  failure.
- `cdp.mjs` — minimal CDP driver: `launch(url)` →
  `{ evaluate, click, drag, press, move, release, screenshot, consoleMsgs, close }`.
- `helpers.mjs` — `BASE`/`PORT` (test server), `ROOT` (repo path), `sleep`,
  `artifact(name)` (screenshot path under `.artifacts/`, gitignored).
- `sdftool/`, `stagetool/`, `soundbox/` — one suite per feature area.
  `sdftool/boot.mjs` is the shared page-boot helper, not a suite.
- `smoke-dist.mjs` — loads the built `dist/index.html` and fails on any
  page exception.

## Suite conventions

- A page exposes a test hook on `window` (`window.sdftool`,
  `window.stagetool`) — set up a scenario by assigning to its `state` and
  emitting, exercise real input, then assert on the state and on pixels.
- Fixtures write real files through the save APIs. Name them with a leading
  `_` and delete them at the end, so a failed run leaves nothing that a
  picker will list.
- Add coverage as `tests/<tool>/test-<area>.mjs`. The runner picks it up by
  filename; nothing registers a suite anywhere.
