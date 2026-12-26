---
id: pixi-write-into-weights
title: Write into mesh.weights, never replace the array
category: pixi
language: typescript
module: pixi
package: "@pixi/3d"
ts_version: "7.0"
severity: warn
tier: 1
enforceability: judge
tags: [pixi]
applies_to:
  - "mesh.weights"
  - "morph targets"
  - "shape keys"
  - "blend shapes"
autofix: false
sources: [wieland]
status: stable
reviewed: "2026-12-24"
---

## Rule
Change shape keys with `mesh.weights[index] = value`. Never assign a new array to `mesh.weights`.

## Why
All parts of one glTF mesh and the animation clips share one array. A new array cuts this part off from both: the clip keeps running and the face stands still, or only half of it moves. Nothing reports it.

## Do
```ts
import type { Mesh3D } from "@pixi/3d";

export function setShapes(face: Mesh3D, values: readonly number[]): void {
  face.weights?.set(values);
}
```

## Don't
```ts
import type { Mesh3D } from "@pixi/3d";

export function setShapes(face: Mesh3D, values: readonly number[]): void {
  face.weights = new Float32Array(values);
}
```

## Notes
The number of a shape key is its place in the file. Look it up by name in `mesh.extras.targetNames` of the model when you build it, because an export can change the order.
