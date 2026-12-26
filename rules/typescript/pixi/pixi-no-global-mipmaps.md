---
id: pixi-no-global-mipmaps
title: Ask for mipmaps per picture, not for every texture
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
  - "TextureSource.defaultOptions"
  - "autoGenerateMipmaps"
  - "mipmapFilter"
detect:
  oxlint: [wieland-pixi/global-mipmaps]
autofix: false
sources: [wieland]
status: stable
reviewed: "2026-12-24"
---

## Rule
Set `autoGenerateMipmaps: true` on the pictures that are drawn smaller than they are, never on `TextureSource.defaultOptions`.

## Why
`@pixi/3d` keeps positions, bones and shapes in data textures that take over the default. WebGL refuses mipmaps for them, and the whole 3D view stays empty (pixijs/3d issue 76).

## Do
```ts
import { Assets, type Texture } from "pixi.js";

export function loadGround(url: string): Promise<Texture> {
  return Assets.load<Texture>({ src: url, data: { autoGenerateMipmaps: true, mipmapFilter: "linear" } });
}
```

## Don't
```ts
import { Assets, type Texture, TextureSource } from "pixi.js";

export function loadGround(url: string): Promise<Texture> {
  TextureSource.defaultOptions.autoGenerateMipmaps = true;
  return Assets.load<Texture>(url);
}
```

## Notes
WebGPU is not affected, so a test there proves nothing. Switching the default back later is no way out: every 3D texture created in between keeps it.
