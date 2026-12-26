---
id: pixi-no-pane-over-the-picture
title: Do not lay a see-through surface over the whole picture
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
  - "window pane"
  - "wet glass"
  - "raindrops"
  - "overlay"
  - "alphaMode"
autofix: false
sources: [wieland]
status: stable
reviewed: "2026-12-26"
---

## Rule
Draw small pieces where something is to be seen. Never cover the picture with one lit, see-through surface for a few drops, scratches or dust.

## Why
A surface is paid for by the pixels it covers, seen or not, and a lit one calculates every light for each of them. On a phone one lit cockpit window with raindrops took 4.8 ms of every frame. Drawn as 420 small unlit pieces, the same drops cost too little to measure, and the view went from 36 to 39 up to 48 frames per second.

## Do
```ts
import { FlatMaterial, Mesh3D, PlaneGeometry, type Container3D } from "@pixi/3d";
import type { Texture } from "pixi.js";

export function addDrops(window: Container3D, picture: Texture, places: readonly { x: number; y: number }[]): void {
  const geometry = new PlaneGeometry({ width: 0.02, height: 0.02 });
  const material = new FlatMaterial({ baseColorTexture: picture, alphaMode: "blend" });
  for (const { x, y } of places) {
    window.addChild(new Mesh3D({ geometry, material, position: { x, y, z: 0 } }));
  }
}
```

## Don't
```ts
import { Material3D, Mesh3D, PlaneGeometry, type Container3D } from "@pixi/3d";
import type { Texture } from "pixi.js";

export function addDrops(window: Container3D, picture: Texture): void {
  const material = new Material3D({ baseColorTexture: picture, alphaMode: "blend" });
  window.addChild(new Mesh3D({ geometry: new PlaneGeometry({ width: 4, height: 2 }), material }));
}
```

## Notes
The same holds for a last pass that draws straight onto the canvas: it pays for every pixel of the screen, not for those of the scene.
