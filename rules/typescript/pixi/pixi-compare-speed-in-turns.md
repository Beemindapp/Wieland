---
id: pixi-compare-speed-in-turns
title: Compare speed in turns, within one run, on the real device
category: pixi
language: typescript
module: pixi
ts_version: "7.0"
severity: warn
tier: 1
enforceability: judge
tags: [pixi]
applies_to:
  - "frames per second"
  - "benchmark"
  - "performance"
  - "SwiftShader"
autofix: false
sources: [wieland]
status: stable
reviewed: "2026-12-26"
---

## Rule
Let the old and the new way take turns at least three times within one run on the device that counts. Say "cannot tell" when the difference is smaller than twice the uncertainty.

## Why
The same scene on the same phone took 21.9 to 24.8 ms within one run, so a single try of a few seconds can be 3 ms off. A warm phone falls from 46 to 27 frames per second without any change to the code, and the next run starts where the last one ended. Two runs compared with each other mostly measure the phone.

## Do
```ts
export async function compare(measure: (isNew: boolean) => Promise<number>): Promise<string> {
  const gains: number[] = [];
  for (let turn = 0; turn < 4; turn += 1) {
    const newFirst = turn % 2 === 1;
    const first = await measure(newFirst);
    const second = await measure(!newFirst);
    gains.push(newFirst ? second - first : first - second);
  }
  const mean = gains.reduce((sum, gain) => sum + gain, 0) / gains.length;
  const spread = Math.sqrt(gains.reduce((sum, gain) => sum + (gain - mean) ** 2, 0) / (gains.length - 1));
  const uncertainty = spread / Math.sqrt(gains.length);
  return Math.abs(mean) > 2 * uncertainty ? `${mean.toFixed(1)} ms saved` : "cannot tell";
}
```

## Don't
```ts
export async function compare(measure: (isNew: boolean) => Promise<number>): Promise<string> {
  const before = await measure(false);
  const after = await measure(true);
  return `${(before - after).toFixed(1)} ms saved`;
}
```

## Notes
- Read the name of the WebGL renderer first. SwiftShader and llvmpipe draw on the processor: good for errors and for comparing pixels, never for speed.
- Compare only numbers with the same definition. A limit for late frames that adapted from 20 to 21.9 ms turned 37 % late frames into 20 %, for the very same frames. Keep the limit fixed, or count again from the stored frame times.
- Leave out frames in which the device was turned. Keep a value nobody measured as unknown, never as 0.
- Keep a change that brought nothing as a switch and try it again after the next large one. The next brake often hides the gain.
