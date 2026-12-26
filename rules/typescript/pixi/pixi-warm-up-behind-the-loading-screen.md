---
id: pixi-warm-up-behind-the-loading-screen
title: Draw everything once behind the loading screen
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
  - "loading screen"
  - "first frame"
  - "shader"
  - "stutter"
autofix: false
sources: [wieland]
status: stable
reviewed: "2026-12-26"
---

## Rule
Show every kind of object once before the loading screen goes away, a few per frame, with the camera and the settings used later.

## Why
The GPU builds a program and receives a texture the first time something is drawn. Without a rehearsal that happens in the middle of play: a cut or the first explosion freezes the picture for 60 to 80 ms. Everything in one frame is no better: 24 programs and 127 MB at once froze a first visit for 4.5 seconds. In small steps the longest freeze on a phone fell from 1.3 to 0.2 seconds on later visits. A first visit in steps has not been measured on a phone yet.

## Do
```ts
import type { Container3D } from "@pixi/3d";
import type { Application } from "pixi.js";

export async function rehearse(app: Application, groups: readonly Container3D[]): Promise<void> {
  const shownLater = groups.map((group) => group.visible);
  for (const group of groups) group.visible = false;
  for (const group of groups) {
    group.visible = true;
    app.render();
    group.visible = false;
    await new Promise(requestAnimationFrame);
  }
  groups.forEach((group, index) => {
    group.visible = shownLater[index] ?? true;
  });
}
```

## Don't
```ts
import type { Container3D } from "@pixi/3d";
import type { Application } from "pixi.js";

export function start(app: Application, groups: readonly Container3D[], loadingScreen: HTMLElement): void {
  loadingScreen.remove();
  for (const group of groups) group.visible = true;
  app.render();
}
```

## Notes
Keep a group to about 10 ms of work: every step waits for the next frame, so a hundred tiny steps take longer than six groups. Show all objects of one kind together. When many neighbours share their textures but not their material, the engine builds one more program that a single object never triggers. Objects outside the camera's view are not drawn and stay cold.
