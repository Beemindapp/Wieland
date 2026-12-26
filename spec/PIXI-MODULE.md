# PIXI-MODULE — PixiJS 8 and PixiJS 3D inside the TypeScript pack (M12)

A module is a set of rules for one library, inside the pack of its language. It has its own folder, skill and
compiled config, and the gate loads it only for projects that use the library.

## 1. When it is active

The gate reads the nearest `package.json` at or above the `tsconfig.json`. The module is active when
`dependencies`, `devDependencies` or `peerDependencies` list `pixi.js` 8 or later, `@pixi/3d`, or `@pixi/sound`
6 or later. A range without a number (`latest`) counts as current. Where `node_modules` beside that file is a link, the
packages of the project it leads to count as listed, too. PixiJS 7 projects and all other projects get
exactly the TypeScript pack as before.

## 2. Parts

| Part | Where |
|---|---|
| Rules | `rules/typescript/pixi/*.md`, frontmatter `module: pixi`, category `pixi` |
| Detectors | `tools/pixi/wieland-pixi.js`, a plugin for the pinned oxlint, plus oxlint's own `typescript/no-deprecated` |
| Compiled | `dist/typescript/pixi/`: `core.txt`, `all.txt`, skill `wieland-pixi`, `deny-set/oxlintrc.json` (extends the TypeScript one), the plugin, `rulemap.tsv` |
| Example check | `check-examples --pack pixi` against the packages pinned in `tools/pixi/package.json` (installed by CI only) |

The plugin source is embedded in the binary and written next to the config of each run, so nothing new has to be
installed. oxlint's plugin interface is still marked alpha; the exact pin of oxlint covers that.

## 3. Rules: 9 block, 11 advise, 15 are text

| id | how | detector |
|---|---|---|
| `pixi-no-legacy-packages` | gate | `no-legacy-packages` |
| `pixi-init-options` | gate | `init-options` |
| `pixi-shape-then-style` | gate | `no-v7-graphics` |
| `pixi-leaf-has-no-children` | gate | `leaf-children` |
| `pixi-listener-needs-event-mode` | gate | `event-mode` |
| `pixi-alpha-needs-alpha-mode` | gate | `alpha-mode` |
| `pixi-keep-view-root` | gate | `view-root` |
| `pixi-sprite-needs-a-texture` | gate | `sprite-from-source` |
| `pixi-no-backward-gradient` | gate, until the bug is fixed | `gradient-direction` |
| `pixi-no-deprecated-api` | check | `typescript/no-deprecated` |
| `pixi-one-render-per-frame` | check | `one-render` |
| `pixi-reuse-objects-in-the-loop` | check | `frame-allocation` |
| `pixi-no-redraw-in-the-loop` | check | `frame-redraw` |
| `pixi-cap-the-resolution` | check | `cap-resolution` |
| `pixi-cap-the-time-step` | check | `cap-time-step` |
| `pixi-pin-the-renderer` | check | `pin-renderer` |
| `pixi-only-a-sprite-masks-softly` | check | `soft-mask` |
| `pixi-no-global-mipmaps` | check, `@pixi/3d` only | `global-mipmaps` |
| `pixi-toon-highlight-off` | check, `@pixi/3d` only | `toon-highlight` |
| `pixi-hide-a-dark-light` | check, `@pixi/3d` only | `dark-light` |
| `pixi-owner-frees-shared-assets` | judge, always in the skill | none |
| `pixi-free-memory-on-page-hide`, `pixi-public-api-only`, `pixi-keep-coordinates-small`, `pixi-stream-long-audio`, `pixi-bounded-context-recovery`, `pixi-at-2x-means-half-size` | judge | none |
| `pixi-host-the-decoders`, `pixi-write-into-weights`, `pixi-check-packed-models` | judge | none |
| `pixi-warm-up-behind-the-loading-screen`, `pixi-no-pane-over-the-picture`, `pixi-light-still-things-once` | judge, `@pixi/3d` only | none |
| `pixi-sound-never-holds-the-game`, `pixi-compare-speed-in-turns` | judge | none |

## 4. Decisions

- **P1 silent unless proven.** A blocking detector reports only what one file proves: the class comes from an import
  of the library, the object was created here and never leaves the file. An unknown origin, a union type, a subclass,
  spread options or a value set elsewhere stay silent.
- **P2 what one file cannot show.** A default changed in another file, an `update()` called from another file's loop,
  clean-up spread over modules and objects handed around are not detected. They are advice or skill text.
- **P3 no type information in the plugin.** oxlint plugins see syntax and scopes, not types. The one rule that needs
  types uses oxlint's own `typescript/no-deprecated`.
- **P4 the TypeScript pack does not change.** Its compiled files stay byte-identical; a unit test checks that no
  module name appears in them.
- **P5 `node_modules` is left out** of a full run in projects where the module is active.
- **P6 rules about a bug end with the bug.** `package` limits a rule to projects that list that one package,
  `checked_up_to` names the last version in which the bug was seen, `fixed_in` the version without it. The gate reads
  the installed version from `node_modules`. Newer than `checked_up_to`: the rule never blocks and says "not checked
  on". From `fixed_in` on: silent. Not installed: the rule counts as written.
- **P7 model files are not checked here.** The list of glTF extensions the engine reads changes with each version, and
  models come from commands, not from edits. `templates/gltf-models/` holds a script to copy instead.
- **P8 speed rules need a phone.** A rule about speed is written down only after a before and after on a real device, at
  the same picture quality, and names the numbers. The dark light is the exception: it is read in the engine's code, and
  its text says that nobody has measured the gain. A detector exists only where one file shows the waste: a
  light that starts dark, goes into `view.root` and is never hidden. Not detected, because one file cannot show it: a
  value curve that meets another command on the same parameter (the fault that was seen went through a second variable
  name), a wait for sound that a caller limits, and how many audio contexts are alive.
