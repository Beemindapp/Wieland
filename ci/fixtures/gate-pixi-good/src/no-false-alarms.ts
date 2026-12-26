import { Material3D, Mesh3D, View3D } from "@pixi/3d";
import { ToonMaterial } from "@pixi/3d/extras";
import { CanvasSource, Container, FillGradient, Graphics, Sprite, type Text, Texture, TextureSource } from "pixi.js";
import type { MaterialOptions } from "@pixi/3d";
import type { ToonMaterialOptions } from "@pixi/3d/extras";
import type { NodeOptions } from "pixi.js";

const press = (): void => undefined;

export function setInTheConstructor(parent: Container): void {
  const button = new Sprite({ texture: Texture.WHITE, eventMode: "static" });
  button.on("pointertap", press);
  parent.addChild(button);
}

export function setBefore(parent: Container): void {
  const button = new Sprite(Texture.WHITE);
  button.eventMode = "static";
  button.on("pointertap", press);
  parent.addChild(button);
}

export function setAfter(parent: Container): void {
  const button = new Sprite(Texture.WHITE);
  button.on("pointertap", press);
  parent.addChild(button);
  button.eventMode = "static";
}

export function setByAHelper(parent: Container): void {
  const button = new Sprite(Texture.WHITE);
  makeClickable(button);
  button.on("pointertap", press);
  parent.addChild(button);
}

function makeClickable(node: Container): void {
  node.eventMode = "static";
}

export function setByTheCaller(): Sprite {
  const button = new Sprite(Texture.WHITE);
  button.on("pointertap", press);
  return button;
}

export function storedForLater(buttons: Sprite[]): void {
  const button = new Sprite(Texture.WHITE);
  button.on("pointertap", press);
  buttons.push(button);
}

export function setWithAssign(options: NodeOptions): void {
  const button = new Sprite(Texture.WHITE);
  Object.assign(button, options);
  button.on("pointertap", press);
}

export function optionsFromOutside(options: NodeOptions): void {
  const button = new Sprite(options);
  button.on("pointertap", press);
}

export function optionsSpreadIn(options: NodeOptions): void {
  const button = new Sprite({ texture: Texture.WHITE, ...options });
  button.on("pointertap", press);
}

export function comesInAsParameter(button: Sprite, mesh: Mesh3D): void {
  button.on("pointertap", press);
  mesh.on("pointertap", press);
}

export function notAPointerEvent(parent: Container): void {
  const button = new Sprite(Texture.WHITE);
  button.on("added", press);
  parent.addChild(button);
}

class Card extends Sprite {
  override addChild(...children: Container[]): void {
    children.forEach((child) => {
      child.x = 0;
    });
  }
}

export function childrenOfASubclass(child: Container): void {
  new Card(Texture.WHITE).addChild(child);
}

export function childrenOfAUnion(target: Sprite | Container, child: Container): void {
  target.addChild(child);
}

export function childrenOfAChoice(grouped: boolean, child: Container): void {
  const target = grouped ? new Container() : new Card();
  target.addChild(child);
}

export function alphaSpreadIn(base: MaterialOptions): Material3D {
  return new Material3D({ ...base, alpha: 0.4 });
}

export function alphaBuiltElsewhere(options: MaterialOptions): Material3D {
  return new Material3D(options);
}

export function alphaOnAClone(glass: Material3D): Material3D {
  return glass.clone({ alpha: 0.4 });
}

export function alphaAnimatedLater(fade: (step: (alpha: number) => void) => void): Material3D {
  const mist = new Material3D({ alpha: 0 });
  fade((alpha) => {
    mist.alpha = alpha;
  });
  return mist;
}

export function fullyOpaque(): Material3D {
  return new Material3D({ alpha: 1 });
}

class Chart {
  readonly lines: number[] = [];

  lineStyle(width: number): this {
    this.lines.push(width);
    return this;
  }

  drawRect(width: number, height: number): this {
    this.lines.push(width * height);
    return this;
  }

  addChild(child: Chart): void {
    this.lines.push(...child.lines);
  }
}

export function ownDrawingClass(): Chart {
  const chart = new Chart();
  chart.lineStyle(2).drawRect(10, 20);
  chart.addChild(new Chart().drawRect(1, 1));
  return chart;
}

class Pen extends Graphics {
  override drawRect(x: number, y: number, width: number, height: number): this {
    return this.rect(x, y, width, height);
  }
}

export function ownGraphicsSubclass(): Graphics {
  return new Pen().drawRect(0, 0, 10, 10);
}

export function rootWithItsCameraPutBack(): View3D {
  const view = new View3D();
  view.root.removeChildren();
  view.root.addChild(view.camera);
  return view;
}

export function setOnEveryChild(menu: Container): void {
  const button = new Sprite(Texture.WHITE);
  button.on("pointertap", press);
  menu.addChild(button);
  for (const child of menu.children) {
    child.eventMode = "static";
  }
}

export function rootClearedBeforeDestroy(view: View3D): void {
  view.root.removeChildren();
  view.destroy();
}

export function alphaForAnOwnShader(bit: object): Material3D {
  return new Material3D({ alpha: 0.4, extraBits: [bit] });
}

export function mipmapsPerPicture(): TextureSource {
  const source = new TextureSource({ autoGenerateMipmaps: true });
  source.autoGenerateMipmaps = true;
  return source;
}

export function otherDefaults(): void {
  TextureSource.defaultOptions.scaleMode = "nearest";
  TextureSource.defaultOptions.autoGenerateMipmaps = false;
  Object.assign(TextureSource.defaultOptions, { scaleMode: "linear" });
}

export function toonHighlights(options: ToonMaterialOptions, size: number): ToonMaterial[] {
  const plain = new ToonMaterial({ specularSize: -0.1 });
  plain.specularSize = size;
  return [
    plain,
    new ToonMaterial(options),
    new ToonMaterial({ specularSize: size }),
    new ToonMaterial({ specularSize: 0, ...options }),
  ];
}

class Highlight {
  specularSize = 0.2;
}

export function ownHighlight(): Highlight {
  const highlight = new Highlight();
  highlight.specularSize = 0;
  return highlight;
}

export function masksThatWork(target: Container, soft: Sprite, either: Sprite | Text): void {
  target.mask = soft;
  target.setMask({ mask: soft, channel: "alpha" });
  target.mask = new Graphics();
  target.setMask({ mask: new Graphics(), channel: "red" });
  target.setMask({ mask: new Graphics(), inverse: true });
  target.mask = either;
}

export function ownMask(shape: { mask: number }): void {
  shape.mask = 3;
}

export function spritesWithATexture(source: TextureSource, either: Texture | TextureSource): Sprite[] {
  return [Sprite.from(source), Sprite.from(new CanvasSource()), new Sprite(either), new Sprite(Texture.WHITE)];
}

export function gradientsDrawnRight(end: { x: number; y: number }): FillGradient[] {
  return [
    new FillGradient({ start: { x: 0, y: 0 }, end: { x: 1, y: 1 } }),
    new FillGradient({ start: { x: 1, y: 1 }, end: { x: 0, y: 0 } }),
    new FillGradient({ start: { x: 1, y: 0 }, end: { x: 0, y: 0 } }),
    new FillGradient({ start: { x: 0, y: 1 }, end: { x: 0, y: 0 } }),
    new FillGradient({ start: { x: 0, y: 0 }, end: { x: 1, y: 1 }, wrapMode: "repeat" }),
    new FillGradient({ type: "radial" }),
    new FillGradient({ start: { x: 1, y: 0 }, end }),
    new FillGradient(0, 0, 1, 1),
  ];
}
