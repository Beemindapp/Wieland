import { CanvasSource, Container, FillGradient, Graphics, Sprite, Text, TilingSprite, type TextureSource } from "pixi.js";

export function hardMasks(target: Container, label: Text): Container {
  target.mask = label;
  target.setMask({ mask: new TilingSprite(), inverse: true });
  target.setMask({ mask: new Graphics(), channel: "alpha" });
  return new Container({ mask: label });
}

export function emptySprites(source: TextureSource): Sprite[] {
  const drawing = new CanvasSource();
  return [new Sprite(source), new Sprite(drawing)];
}

export const gradients = [
  new FillGradient({ start: { x: 0, y: 1 }, end: { x: 1, y: 0 } }),
  new FillGradient({ end: { x: 1, y: -1 } }),
  new FillGradient({ start: { x: 1, y: 0 }, end: { x: 0, y: 0 }, wrapMode: "repeat" }),
  new FillGradient(1, 0, 0, 1),
];
