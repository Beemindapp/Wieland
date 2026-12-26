# Template: a guard for glTF models in PixiJS 3D

`@pixi/3d` loads many broken models without an error: the face stands still, a picture is missing, the light looks
odd. `check-models.mjs` reads the header of every `.glb` and `.gltf` and names what the engine will ignore. It also
remembers what each model contained, so nothing gets lost unnoticed. Node 22 or later, no packages, hundreds
of models in a second.

## Set up

1. Copy `check-models.mjs` into your project, for example to `checks/`.
2. Look at your models once: `node checks/check-models.mjs assets/models --list assets/models.json`.
3. If the numbers are right, put them on the list: the same command with `--accept-new`. Keep `models.json` with your
   code. The script writes it, nobody edits it by hand.
4. Run the first command before every build. A model written by Blender or a shell command reaches no edit hook, but it
   does have to pass the build.
5. Optional: copy the check from `wieland.yaml` into yours. Wieland then runs it on commits and with
   `wieland gate --all`.

Check the source files, not the build output: bundlers rename models and put small ones into the JavaScript.

## What stops the build

| Finding | What the engine does |
|---|---|
| Shape keys stored as whole numbers (`gltf-transform meshopt`, `quantize`, `optimize`; `gltfpack` without `-noq` or `-vpf`) | Drops all shape keys of the part |
| A shape key without positions | Drops all shape keys of the part |
| Parts of one mesh with different numbers of shape keys | A shape moves only some of the parts |
| Draco together with shape keys | Drops the shape keys without a word |
| An animation channel without a node, as `KHR_animation_pointer` writes them | Throws while loading |
| An extension in `extensionsRequired` that the engine does not read | Ignores it without a word |
| A file that is cut off or no model at all | Throws while loading |
| Something that was in the model last time and is gone, renamed or in another order | Your code finds nothing, or moves the wrong shape |
| A model that is not on the list yet | Nothing. Somebody has to look at its numbers once |

The rest is advice and never stops anything: normals of shape keys the engine will not use, more than 4 bones per
point, no normals, a normal map without tangents, a triangle fan, a glow picture without `emissiveFactor`, a KTX2 colour
picture with transparency, extensions the engine ignores, shape keys without names.

## What the list remembers

Names of nodes, bones, meshes, materials, pictures and clips, and the names and order of the shape keys. The engine sets
shape keys by number, so a new one in the middle moves all that follow. Pictures count by the name on `textures`,
because that is where `source.texture['name']` looks. Equal names are counted (`lamp`, `lamp (2)`), and so are things
without a name.

- **Added** things are mentioned once and are on the list from then on.
- **Lost** things stop the build. Bring them back, or name exactly what may go, as printed:
  `--accept-loss "bone tail, picture dots"`. It counts for every model checked in that run. There is no switch that
  accepts everything.
- The list changes only when the whole run is fine. One broken model keeps it as it was.
- A model that was built anew from the ground up: delete its entry in `models.json`. It then counts as new.

## Names that must not stay

Helpers for a build, such as collision boxes or footprints, are easy to forget in the finished file, and Blender numbers
a copy as `plank.001`. Name the patterns, `*` is any text and `#` one digit, and a node with such a name stops the
build. Mesh names are left alone, Blender numbers those without harm.

```sh
node check-models.mjs public/models --forbid-names "col-*, clear-*, *.###"
```

## What it cannot see

- A first export that is already broken in a valid way, for example without its shape keys. Read the numbers before
  `--accept-new`: `0 shape keys` on a face is wrong.
- Wrong shapes, weights or pictures under the right names.
- A deleted model, when only edited files are checked. The run over the whole folder reports it.
- Whether your code replaces a material, which makes some advice pointless.

## Use it from your own script

`readModel(path)`, `findingsOf(gltf)`, `contentsOf(gltf)` and `compare(before, now)` are exported.

`CHECKED_WITH` is the version of `@pixi/3d` the findings were compared with. With a newer one installed the script says so
and keeps checking. Compare the list of extensions with the new loader, then raise the number.
