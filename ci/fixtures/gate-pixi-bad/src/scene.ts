import { Material3D, Mesh3D, PointLight, View3D } from "@pixi/3d";
import { ToonMaterial } from "@pixi/3d/extras";
import { Graphics as OldGraphics } from "@pixi/graphics";
import { Application, CanvasSource, FillGradient, Graphics, Point, Shader, Sprite, Text, Texture, TextureSource } from "pixi.js";

export async function start(): Promise<void> {
  const app = new Application({ width: 800 });
  await app.init({ resolution: window.devicePixelRatio, preference: "webgl" });
  document.body.appendChild(app.view);

  const panel = new Graphics();
  panel.beginFill(0xff0000).drawRect(0, 0, 40, 20);

  const button = new Sprite(Texture.WHITE);
  button.addChild(new Text({ text: "Play" }));
  button.on("pointertap", () => undefined);
  app.stage.addChild(panel, button);

  const view = new View3D();
  view.root.addChild(new Mesh3D({ material: new Material3D({ alpha: 0.4 }) }));
  view.root.removeChildren();

  const label = new Text({ text: "" });
  app.ticker.add((ticker) => {
    const next = new Point(1, 2);
    panel.x += ticker.elapsedMS * next.x;
    label.text = String(ticker.deltaMS);
    app.render();
  });
}

export function legacy(): OldGraphics {
  return new OldGraphics();
}

export function createWave(vertex: string, fragment: string): Shader {
  return Shader.from({ gl: { vertex, fragment } });
}

export function createCloth(): ToonMaterial {
  TextureSource.defaultOptions.autoGenerateMipmaps = true;
  return new ToonMaterial({ specularSize: 0 });
}

export function createStamp(): Sprite {
  const stamp = new Sprite(new CanvasSource());
  stamp.mask = new Text({ text: "1" });
  return stamp;
}

export const dusk = new FillGradient({ start: { x: 1, y: 0 }, end: { x: 0, y: 1 } });

export function addFlash(view: View3D): void {
  const flash = new PointLight({ intensity: 0 });
  view.root.addChild(flash);
}
