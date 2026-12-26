---
id: pixi-check-packed-models
title: Check a model after every tool that packs it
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
  - "gltf-transform"
  - "gltfpack"
  - "meshopt"
  - "Draco"
  - "shape keys"
autofix: false
sources: [wieland]
status: stable
reviewed: "2026-12-24"
---

## Rule
Check every packed or newly exported model for its shape keys and names before it goes into the project. Never run `gltf-transform optimize`, `meshopt`, `quantize` or `draco`, or `gltfpack` with its usual settings, on a model with shape keys.

## Why
Their usual settings store shape keys as whole numbers or pack them with Draco. `@pixi/3d` ignores both, and the face stands still. `optimize` also joins parts and removes unused pictures, so what your code looks up by name is gone. The file itself stays valid, so no viewer complains.

## Do
```ts
import type { Scene3DSource } from "@pixi/3d";

export function requireShapes(model: Scene3DSource, mesh: string, expected: number): void {
  const found = model.geometry[mesh]?.morphTargetCount ?? 0;
  if (found !== expected) {
    throw new Error(`${mesh} has ${found} shape keys instead of ${expected}`);
  }
}
```

## Don't
```ts
import { execFileSync } from "node:child_process";

export function pack(model: string): void {
  execFileSync("gltf-transform", ["optimize", model, model]);
}
```

## Notes
`gltfpack -noq` leaves shape keys alone. `-vpf` keeps their positions but turns their normals into whole numbers, which the engine ignores. The template `gltf-models` in the Wieland repository checks all models of a project before each build and remembers what each one contained.
