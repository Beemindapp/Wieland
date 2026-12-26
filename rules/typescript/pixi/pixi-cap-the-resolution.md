---
id: pixi-cap-the-resolution
title: Give devicePixelRatio an upper limit
category: pixi
language: typescript
module: pixi
ts_version: "7.0"
severity: warn
tier: 2
enforceability: check
tags: [pixi]
applies_to:
  - "devicePixelRatio"
  - "resolution"
  - "autoDensity"
detect:
  oxlint: [wieland-pixi/cap-resolution]
autofix: false
sources: [wieland]
status: stable
reviewed: "2026-12-26"
---

## Rule
Write `resolution: Math.min(window.devicePixelRatio, 2)`, with a limit that fits the slowest device you support.

## Why
Phones report 3 or more. At 3 the GPU fills nine times as many pixels as at 1, and memory for every full-screen buffer grows the same way, for a difference few people can see.

## Do
```ts
import type { Application } from "pixi.js";

export async function start(app: Application): Promise<void> {
  await app.init({
    resizeTo: window,
    autoDensity: true,
    resolution: Math.min(window.devicePixelRatio, 2),
  });
}
```

## Don't
```ts
import type { Application } from "pixi.js";

export async function start(app: Application): Promise<void> {
  await app.init({
    resizeTo: window,
    autoDensity: true,
    resolution: window.devicePixelRatio,
  });
}
```

## Notes
Measured on one phone that reports 3: a 3D scene ran at 55 frames per second with a limit of 2 and at 38 with 3. In another game the canvas alone at 2 instead of 3 saved about 9 ms per frame, though the 3D view inside kept its size, because the last pass filled every pixel of the canvas. For a still picture 3 is fine.
