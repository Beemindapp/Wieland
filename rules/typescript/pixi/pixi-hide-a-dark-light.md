---
id: pixi-hide-a-dark-light
title: Hide a light while its strength is 0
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
  - "PointLight"
  - "SpotLight"
  - "DirectionalLight"
  - "intensity"
detect:
  oxlint: [wieland-pixi/dark-light]
autofix: false
sources: [wieland]
status: stable
reviewed: "2026-12-26"
---

## Rule
Set `light.visible = false` while a light has no strength, and `true` when it shines again. `intensity: 0` does not switch it off.

## Why
A view draws at most 32 lights. One at strength 0 still takes a place, has its shadow prepared if it casts one, and is calculated in full for every pixel it reaches. Muzzle flashes, lightning and explosions are dark most of the time and cost the same as when they shine. Hiding a light only changes a number in the shader, so no program is built again.

## Do
```ts
import { PointLight, type View3D } from "@pixi/3d";

export function addFlash(view: View3D): (strength: number) => void {
  const flash = new PointLight({ intensity: 0, range: 40, visible: false });
  view.root.addChild(flash);
  return (strength) => {
    flash.intensity = strength;
    flash.visible = strength > 0.001;
  };
}
```

## Don't
```ts
import { PointLight, type View3D } from "@pixi/3d";

export function addFlash(view: View3D): (strength: number) => void {
  const flash = new PointLight({ intensity: 0, range: 40 });
  view.root.addChild(flash);
  return (strength) => {
    flash.intensity = strength;
  };
}
```

## Notes
Read in the engine's code. How much it saves on a phone has not been measured yet; the picture stays the same. A strength that fades by a factor never reaches 0, so compare with a small number. The gate reports a light only when one file creates it with `intensity: 0`, adds it to `view.root` and never hides it. If another file hides it, ignore the advice.
