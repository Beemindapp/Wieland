---
id: pixi-sprite-needs-a-texture
title: Give a sprite a texture, not a texture source
category: pixi
language: typescript
module: pixi
ts_version: "7.0"
severity: deny
tier: 3
enforceability: gate
tags: [pixi]
applies_to:
  - "new Sprite"
  - "TextureSource"
  - "CanvasSource"
  - "ImageSource"
  - "HTMLSource"
detect:
  oxlint: [wieland-pixi/sprite-from-source]
autofix: false
sources: [wieland]
status: stable
reviewed: "2026-12-24"
---

## Rule
Turn a `CanvasSource`, `ImageSource` or any other source into a texture first: `Sprite.from(source)` or `new Texture({ source })`.

## Why
The constructor takes a texture or an options object. A source passes as an options object without a `texture`, so TypeScript accepts it, and the sprite keeps the empty texture. Nothing appears on screen, and no message says why.

## Do
```ts
import { CanvasSource, Sprite } from "pixi.js";

export function showDrawing(canvas: HTMLCanvasElement): Sprite {
  return Sprite.from(new CanvasSource({ resource: canvas }));
}
```

## Don't
```ts
import { CanvasSource, Sprite } from "pixi.js";

export function showDrawing(canvas: HTMLCanvasElement): Sprite {
  return new Sprite(new CanvasSource({ resource: canvas }));
}
```
