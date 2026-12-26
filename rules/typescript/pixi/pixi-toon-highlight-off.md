---
id: pixi-toon-highlight-off
title: Switch the toon highlight off with a negative size
category: pixi
language: typescript
module: pixi
package: "@pixi/3d"
checked_up_to: "0.2.1"
ts_version: "7.0"
severity: warn
tier: 2
enforceability: check
tags: [pixi]
applies_to:
  - "ToonMaterial"
  - "specularSize"
detect:
  oxlint: [wieland-pixi/toon-highlight]
autofix: false
sources: [wieland]
status: stable
reviewed: "2026-12-24"
---

## Rule
Use `specularSize: -0.1` for a `ToonMaterial` without a highlight. `0` is not off.

## Why
The shader fades the highlight in over the last 0.02 before its edge. At `0` that part is still visible: a small bright dot on every surface that faces halfway between light and camera (pixijs/3d issue 149). Anything from `-0.02` down draws none.

## Do
```ts
import { ToonMaterial } from "@pixi/3d/extras";

export function createCloth(baseColor: number): ToonMaterial {
  return new ToonMaterial({ baseColor, bands: 1, rimIntensity: 0, specularSize: -0.1 });
}
```

## Don't
```ts
import { ToonMaterial } from "@pixi/3d/extras";

export function createCloth(baseColor: number): ToonMaterial {
  return new ToonMaterial({ baseColor, bands: 1, rimIntensity: 0, specularSize: 0 });
}
```
