---
id: pixi-only-a-sprite-masks-softly
title: Use a Sprite when a mask needs soft edges or a shape
category: pixi
language: typescript
module: pixi
ts_version: "7.0"
severity: warn
tier: 2
enforceability: check
tags: [pixi]
applies_to:
  - "mask"
  - "setMask"
  - "channel"
  - "soft edges"
  - "Text as a mask"
detect:
  oxlint: [wieland-pixi/soft-mask]
autofix: false
sources: [wieland]
status: stable
reviewed: "2026-12-24"
---

## Rule
Only a `Sprite` works as a mask with its picture. For a white picture with transparent edges, use `setMask({ mask: sprite, channel: "alpha" })`. Turn a text into a texture first.

## Why
Everything that is not a `Sprite` cuts along its geometry. A `Graphics` is right for hard shapes. The geometry of a text, a `TilingSprite` or a `NineSliceSprite` is a rectangle, so the letters do not show, and `channel` does nothing there. PixiJS 7 still masked with the letters.

## Do
```ts
import { type Container, type Renderer, Sprite, Text } from "pixi.js";

export function showThroughLetters(renderer: Renderer, picture: Container, text: string): Sprite {
  const label = new Text({ text, style: { fill: 0xffffff, fontSize: 96 } });
  const letters = new Sprite(renderer.generateTexture(label));
  label.destroy();
  picture.setMask({ mask: letters, channel: "alpha" });
  return letters;
}
```

## Don't
```ts
import { type Container, Text } from "pixi.js";

export function showThroughLetters(picture: Container, text: string): Text {
  const label = new Text({ text, style: { fill: 0xffffff, fontSize: 96 } });
  picture.mask = label;
  return label;
}
```

## Notes
The mask belongs into the scene, and its texture has to be destroyed with it. A sprite without `channel` uses red: right for a grey picture without transparency, too thin at see-through edges, where half becomes a quarter. `inverse` and `channel` stay on the object for its next mask, so name both again when you change it.
