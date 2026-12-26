---
id: pixi-sound-never-holds-the-game
title: Never let the picture or the controls wait for sound
category: pixi
language: typescript
module: pixi
ts_version: "7.0"
severity: warn
tier: 1
enforceability: judge
tags: [pixi]
applies_to:
  - "AudioContext"
  - "resume"
  - "currentTime"
  - "decodeAudioData"
  - "setValueCurveAtTime"
autofix: false
sources: [wieland]
status: stable
reviewed: "2026-12-26"
---

## Rule
Give every wait for sound a time limit, and let picture and controls go on without it.

## Why
`AudioContext.resume()` stays open until the browser allows sound, which may be never. The clock can stand at 0, stop halfway, or start late, and a file can fail to decode. A film cut by `currentTime` then holds the last picture for good. Start a sound only after the answer, and only if it still fits: one that was meant for the opening must not begin in the middle of a fight.

## Do
```ts
export async function wakeSound(context: AudioContext): Promise<boolean> {
  const tooLate = new Promise<void>((done) => setTimeout(done, 2000));
  await Promise.race([context.resume().catch(() => undefined), tooLate]);
  return context.state === "running";
}
```

## Don't
```ts
export async function startFilm(context: AudioContext, play: () => void): Promise<void> {
  await context.resume();
  play();
}
```

## Notes
- `setValueCurveAtTime` reserves its time on that parameter: any other command in it throws, and Firefox stopped a game that way. Straight ramps through the same points can be combined.
- Filters, delays and panning that move all the time may use `automationRate = "k-rate"`. A browser may refuse, so catch it. Leave volume alone, it may click.
- A clock that runs proves nothing about clean sound. Where a browser reports no underruns, the number is unknown, not 0.
