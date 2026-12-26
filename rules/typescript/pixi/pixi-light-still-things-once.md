---
id: pixi-light-still-things-once
title: Work out light once where nothing moves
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
  - "cockpit"
  - "interior"
  - "baked light"
  - "vertex colours"
  - "lights"
autofix: false
sources: [wieland]
status: stable
reviewed: "2026-12-26"
---

## Rule
Calculate the light once while loading for a large surface that never moves against its lights and the camera, and draw it with an unlit material.

## Why
Lighting is paid per pixel and per light, every frame, also when the result is always the same. A cockpit panel that filled much of the picture cost about 5 ms on a phone. With its light stored in the corners of the mesh the same view went from 43 to 56 frames per second, and nobody could tell the pictures apart. The light was the cost, not the number of triangles.

## Do
```ts
import { FlatMaterial, Mesh3D, type Container3D, type Geometry3D } from "@pixi/3d";
import type { Texture } from "pixi.js";

export function addPanel(cockpit: Container3D, geometry: Geometry3D, withItsLight: Texture): void {
  cockpit.addChild(new Mesh3D({ geometry, material: new FlatMaterial({ baseColorTexture: withItsLight }) }));
}
```

## Don't
```ts
import { Material3D, Mesh3D, type Container3D, type Geometry3D } from "@pixi/3d";
import type { Texture } from "pixi.js";

export function addPanel(cockpit: Container3D, geometry: Geometry3D, picture: Texture): void {
  cockpit.addChild(new Mesh3D({ geometry, material: new Material3D({ baseColorTexture: picture }) }));
}
```

## Notes
Good for what moves together with the camera and hardly changes its light: a cockpit, hands, a helmet. Not for anything that visibly turns under a light, and not where lamps go on and off.
