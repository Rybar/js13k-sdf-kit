# js13k-sdf-kit

A 13 kB game kit: a canvas engine, raymarched **SDF** assets, a large-world
stage runtime, tracker music, and a build pipeline that packs it all under the
[js13kGames](https://js13kgames.com/) limit.

**SDF** means signed distance field — a function that returns the distance from
a point to a surface. The art in this kit is not stored as pixels. A model is
30 to 120 numbers, and the game renders it to sprites at boot.

The kit ships a working game (`src/js/games/sdfcanvas.js`): eight facings of one
creature model, three props, a pixel font, a song and a sound effect. That
build is **7,895 bytes** of the 13,312-byte budget.

---

## Quick start

```
npm install
npm start              # dev build + server at https://localhost:3000
npm run tools          # the asset editors at http://localhost:8787
npm run build          # the shipping build -> dist/game.zip
npm run build:zipSize  # the zip size and what is left of the budget
npm test               # the regression suites (needs google-chrome)
```

`npm start` watches `src/` and reloads. The certificates are self-signed, so
the browser asks once.

To work on a different game module, point the import in `src/js/game.js` at it,
or name it on the command line:

```
ENTRY=./src/js/games/cliptest.js npm run build
```

---

## The one rule

`dist/game.zip` must be **13,312 bytes or less**. Every decision is negotiated
against that number.

Judge size **only from the final zip**. The pipeline runs roadroller, which
compresses repetitive code disproportionately well, so intuitions from source
size are unreliable in both directions.

Do not golf early. Terser, roadroller and zip erase most naming and structure
costs. Golf what the minifier cannot: algorithms, data representation, API
surface.

The other competition rules: no external libraries, fonts or network requests
at run time; the game must run offline from the unzipped `index.html` in a
current Chrome or Firefox.

---

## How the art works

Three steps, all at boot:

1. `core/palette.js` generates 256 colours from 96 bytes of sampled ramp ends.
2. `core/sdf.js` marches each model into palette indices, with ambient
   occlusion, two lights and depth fog.
3. `core/sdfsheet.js` bakes the sprites into **one offscreen canvas** and hands
   back a rect table. The game draws sub-rects with `ctx.drawImage`.

There is no indexed framebuffer and no palette image. The palettised look lives
in the baked pixels, because the quantiser ran when the sprite was baked. That
is what makes the framebuffer unnecessary — it measured at 26% of the whole
budget.

The bake **is** the loading screen. It is resumable mid-sprite, so it takes 8 ms
a frame and the render is identical however you split it.

A model is view-independent. An eight-direction facing set is one model rendered
at eight yaws. A six-frame walk is 33 numbers.

**[docs/sdf.md](docs/sdf.md) is the guide**: how to bake a sheet, draw from the
rect table, run a clip, and build a stage.

---

## Layout

| path | what it holds |
|---|---|
| `src/js/game.js` | the entry point: palette, canvas, key set, game loop |
| `src/js/games/` | game modules. Point `game.js` at one |
| `src/js/core/` | the engine — see the table below |
| `src/js/models/` | SDF models: `[parts, materials, view]`, parts stride 13 |
| `src/js/sheets/` | sprite sheets: `[model, view, w, h]` per sprite id |
| `src/js/clips/` | clips: one model posed over time |
| `src/js/stages/` | large-world data: sprite stamps, collision boxes, objects |
| `src/js/sounds/` | song and sound-effect data |
| `src/assets/` | Aseprite sources. Not shipped |
| `tools/` | the asset editors. Dev-only, nothing here ships |
| `scripts/` | the build pipeline |
| `tests/` | headless-Chrome and Node regression suites |
| `docs/` | the guides |

The engine, in `src/js/core/`:

| module | what it does |
|---|---|
| `sdf.js` | the raymarcher: models to palette indices |
| `quant.js` | colour lookup, shade ramps, ordered dither |
| `palette.js` | 256 colours from 96 bytes |
| `sdfsheet.js` | bake a sheet into one offscreen canvas |
| `sdfanim.js` | expand a clip into ordinary sheet rows |
| `stage.js` | the large-world runtime: parallax, collision, objects |
| `font.js` | a 5×9 bitmap font packed into source |
| `musicplayer.js` | the SoundBox-style player |
| `utils.js` | audio init, random, clamp, distance, input helpers |
| `LCG.js` | a seeded pseudo-random generator |

Every module is an ES module with tree-shakeable exports, so a game pays only
for what it imports. `.d.ts` files exist for editor IntelliSense. They cost
zero bytes. Keep them in step when you change a core API.

The games that ship with the kit:

| module | what it proves |
|---|---|
| `sdfcanvas.js` | the default. Sheet, eight facings, font, audio, loading screen |
| `cliptest.js` | a clip, in its smallest complete form |
| `stagetest.js` | a stage with gravity, collision and pickups |
| `template.js` | the blank starting point. Copy this |

---

## The tools

`npm run tools` starts one server for every editor.

| editor | url | what it makes |
|---|---|---|
| sdftool | `http://localhost:8787/sdf` | models, sheets and clips |
| stagetool | `http://localhost:8787/stage` | stages |
| voxby | `http://localhost:8787/soundbox/` | songs and sound effects |

Each editor writes real files into `src/js/`. What the tool saves **is** the
array the game imports — there is no build step and no intermediate format.

- `tools/sdftool/README.md` — every gesture, and the model, sheet and clip
  formats.
- `tools/stagetool/README.md` — the stage editor and the stage format.
- voxby is a git submodule. Run `git submodule update --init` to get it.

Other asset commands:

```
npm run sdf-shots               # render every model to .artifacts/sdf/
npm run convert-song -- old.js  # sonant/sonant-x audio -> a SoundBox song
```

---

## The build pipeline

`npm run build` runs these in order:

1. **rollup** — one IIFE bundle.
2. **terser** — aggressive: `unsafe_*` transforms on, top-level mangling on.
3. **property crunch** (`scripts/crunch-props.js`) — a second terser pass over
   an explicit allowlist of our property names that collide with DOM builtins
   (`radius`, `canvas`, `draw`, …), which the main pass must leave alone. Read
   the comment in that script before you add a name.
4. **roadroller** — an `-O2` self-extracting packer.
5. **inline-html** (`scripts/inline-html.js`) then html-minifier-terser.
6. **zip**, then `advzip`, then `ect`.

`advzip` (apt: advancecomp) and `ect` are system binaries. Without them the zip
step fails, but `dist/index.html` is still a valid game.

### Rules the pipeline puts on your source

- **Never assign an implicit global.** A sloppy-mode leak cannot be mangled.
  Declare a module-scoped `let`.
- **Do not name engine fields after DOM properties.** `width`, `height`,
  `buffer` and `data` survive mangling. Use `bufWidth`-style names.
- **Never mix runtime-string keys with static property access on one object.**
  Written as `bank[name] = x` and read as `bank.tada`, the mangler renames the
  read and not the stored string. The built game returns `undefined` with no
  error while dev works. Use numeric indices, or bracket strings on both sides.
  This exact bug once silenced all audio in a built demo.
- **Verify any size-motivated refactor with a real build.** Terser often
  already does the transform you are about to do by hand.

`scripts/find-best-roadroller.js` searches for better packer flags. It is worth
rerunning when the codebase has grown a lot. Then update
`scripts/roadroller-config.json`.

---

## Size playbook, in order of leverage

1. **Cut scope.** A feature that does not earn its bytes gets removed, not
   golfed.
2. **Data representation.** Pack data as numbers or strings decoded at boot.
   Procedural generation beats stored assets — that is the whole argument for
   the SDF stack.
3. **Repetition helps.** Roadroller likes self-similar code. Two similar
   functions can compress smaller than one clever general one. Measure it.
4. **Canvas and WebAudio idioms.** Reuse contexts, exploit default parameters.
5. **Images.** The canvas boot ships none. A base64 image is incompressible:
   an image palette cost 1,764 bytes, and `core/palette.js` replaces it for 361.
6. **Micro-golf last.** Operator tricks belong in the final week, with a comment
   saying what they mean.

---

## Tests

```
npm test                # everything; boots its own tools server on :8788
npm test -- clip        # only suites whose filename matches "clip"
npm run test:dist       # smoke-test dist/index.html (build first)
```

The suites drive the real editor pages, and through them the real runtime, in
headless Chrome over the DevTools Protocol: real pointer and keyboard input,
real pixels read back. The sdf, clip, rig and fit suites are pure Node, because
those runtimes have no DOM dependency.

Needs `google-chrome` on `PATH`, or set `CHROME=/path/to/chrome`. The test
server uses port 8788, so `npm test` is safe while `npm run tools` is open.

Run the relevant suites after any change to `tools/` or `src/js/core/`. Add
coverage as `tests/<tool>/test-<area>.mjs`. See `tests/README.md`.

---

## Licence

MIT. See [LICENSE](LICENSE).

`src/js/core/musicplayer.js` is Marcus Geelnard's SoundBox player, under the
zlib licence. voxby, the bundled sound editor, carries its own licence in
`tools/soundbox/`.
