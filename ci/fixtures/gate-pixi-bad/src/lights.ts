import { DirectionalLight, PointLight, type View3D } from "@pixi/3d";

export function addStorm(view: View3D): (strength: number) => void {
  const flash = new PointLight({ intensity: 0, range: 40 });
  const bolt = new DirectionalLight({ intensity: 0 });
  view.root.addChild(flash, bolt);
  return (strength) => {
    flash.intensity = strength;
    bolt.intensity = strength;
  };
}

export function addFlares(view: View3D, flares: { lights: { strong: number }[] }): () => number {
  const glow = new PointLight({ intensity: 0 });
  view.root.addChild(glow);
  return () => {
    glow.intensity = flares.lights.length;
    return glow.intensity;
  };
}
