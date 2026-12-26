import { type Container3D, PointLight, type View3D } from "@pixi/3d";

export function hiddenAtFirst(view: View3D): (strength: number) => void {
  const flash = new PointLight({ intensity: 0, visible: false });
  view.root.addChild(flash);
  return (strength) => {
    flash.intensity = strength;
    flash.visible = strength > 0;
  };
}

export function hiddenLater(view: View3D): (strength: number) => void {
  const flash = new PointLight({ intensity: 0 });
  view.root.addChild(flash);
  return (strength) => {
    flash.intensity = strength;
    flash.visible = strength > 0;
  };
}

export function hiddenByAHelper(view: View3D, letDarkLightsSleep: (light: PointLight) => void): void {
  const flash = new PointLight({ intensity: 0 });
  view.root.addChild(flash);
  letDarkLightsSleep(flash);
}

export function handedOut(view: View3D): PointLight {
  const flash = new PointLight({ intensity: 0 });
  view.root.addChild(flash);
  return flash;
}

export function inAGroupOthersMayHide(lamps: Container3D): void {
  const flash = new PointLight({ intensity: 0 });
  lamps.addChild(flash);
}

export function alwaysOn(view: View3D, strength: number): void {
  view.root.addChild(new PointLight({ intensity: 2 }), new PointLight({ intensity: strength }));
}

export function takenOutWhenDark(view: View3D): (strength: number) => void {
  const flash = new PointLight({ intensity: 0 });
  return (strength) => {
    flash.intensity = strength;
    if (strength > 0) view.root.addChild(flash);
    else flash.removeFromParent();
  };
}

export function litAtOnce(view: View3D, strength: number): void {
  const sun = new PointLight({ intensity: 0 });
  sun.intensity = strength;
  view.root.addChild(sun);
}

export function movedIntoAHiddenGroup(view: View3D, unused: Container3D): void {
  const flash = new PointLight({ intensity: 0 });
  view.root.addChild(flash);
  unused.addChild(flash);
}
