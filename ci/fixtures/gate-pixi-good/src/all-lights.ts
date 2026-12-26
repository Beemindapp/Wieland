import { PointLight, type View3D } from "@pixi/3d";

export function hiddenThroughTheView(view: View3D): () => void {
  const flash = new PointLight({ intensity: 0 });
  view.root.addChild(flash);
  return () => {
    for (const light of view.lights) light.visible = light.intensity > 0;
  };
}

export function hiddenThroughItsList(scene: View3D): () => void {
  const flash = new PointLight({ intensity: 0 });
  scene.root.addChild(flash);
  const { lights } = scene;
  return () => {
    for (const light of lights) light.visible = light.intensity > 0;
  };
}
