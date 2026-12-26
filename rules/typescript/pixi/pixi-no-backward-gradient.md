---
id: pixi-no-backward-gradient
title: Do not draw a gradient against its axes
category: pixi
language: typescript
module: pixi
package: "pixi.js"
checked_up_to: "8.24.0"
ts_version: "7.0"
severity: deny
tier: 3
enforceability: gate
tags: [pixi]
applies_to:
  - "FillGradient"
  - "start"
  - "end"
  - "diagonal gradient"
detect:
  oxlint: [wieland-pixi/gradient-direction]
autofix: false
sources: [wieland]
status: stable
reviewed: "2026-12-24"
---

## Rule
A linear `FillGradient` runs with both axes or against both, for example from `(0, 0)` to `(1, 1)`. For the other diagonal, mirror the shape. With `wrapMode: "repeat"` it always runs with both axes; reverse the colour stops instead.

## Why
PixiJS sorts the coordinates of start and end one by one. When only one axis runs backwards, the gradient lands on the other diagonal, and no choice of start and end reaches the right one. With another `wrapMode`, every backward gradient comes out reversed. Neither reports an error (pixijs issue 11394).

## Do
```ts
import { FillGradient, Graphics } from "pixi.js";

export function createPanel(width: number, height: number): Graphics {
  const topLeftToBottomRight = new FillGradient({
    start: { x: 0, y: 0 },
    end: { x: 1, y: 1 },
    colorStops: [{ offset: 0, color: "white" }, { offset: 1, color: "navy" }],
  });
  const panel = new Graphics().rect(-width, 0, width, height).fill(topLeftToBottomRight);
  panel.scale.x = -1;
  return panel;
}
```

## Don't
```ts
import { FillGradient, Graphics } from "pixi.js";

export function createPanel(width: number, height: number): Graphics {
  const topRightToBottomLeft = new FillGradient({
    start: { x: 1, y: 0 },
    end: { x: 0, y: 1 },
    colorStops: [{ offset: 0, color: "white" }, { offset: 1, color: "navy" }],
  });
  return new Graphics().rect(0, 0, width, height).fill(topRightToBottomLeft);
}
```

## Notes
Straight gradients from right to left or from bottom to top are fine with the default `wrapMode`. Children of a mirrored `Graphics` would be mirrored too, so keep them beside it. Where a shape cannot be mirrored, paint the gradient on a canvas with `createLinearGradient` and use it as a picture: `fill({ texture: Texture.from(canvas), color: 0xffffff, textureSpace: "local" })`.
