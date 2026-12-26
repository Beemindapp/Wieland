---
id: pixi-host-the-decoders
title: Serve the KTX2 and Draco decoders yourself
category: pixi
language: typescript
module: pixi
package: "@pixi/3d"
ts_version: "7.0"
severity: info
tier: 1
enforceability: judge
tags: [pixi]
applies_to:
  - "pixi.js/ktx2"
  - "setKTXTranscoderPath"
  - "setDracoDecoderPath"
  - "KHR_draco_mesh_compression"
autofix: false
sources: [wieland]
status: stable
reviewed: "2026-12-24"
---

## Rule
Before the first KTX2 or Draco file loads, set `setKTXTranscoderPath` and `setDracoDecoderPath` to copies on your own server.

## Why
Without them the browser fetches the decoders from public servers: jsDelivr for KTX2, Google for Draco. The models then depend on somebody else's server, fail offline and are stopped by a strict content security policy. Nothing in your own code shows it.

## Do
```ts
import "pixi.js/ktx2";
import { setDracoDecoderPath } from "@pixi/3d";
import { setKTXTranscoderPath } from "pixi.js";

export function useOwnDecoders(): void {
  setKTXTranscoderPath({ jsUrl: "/decoders/libktx.js", wasmUrl: "/decoders/libktx.wasm" });
  setDracoDecoderPath({ jsUrl: "/decoders/draco_wasm_wrapper.js", wasmUrl: "/decoders/draco_decoder.wasm" });
}
```

## Don't
```ts
import "pixi.js/ktx2";
import { Assets, type Texture } from "pixi.js";

export function loadGround(): Promise<Texture> {
  return Assets.load<Texture>("ground.ktx2");
}
```

## Notes
Meshopt needs nothing extra, its decoder comes with the package.
