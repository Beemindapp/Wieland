declare module "pixi.js" {
  export interface NodeOptions {
    eventMode?: "static" | "passive";
    texture?: Texture;
    text?: string;
    label?: string;
    mask?: Container;
  }
  export class Texture {
    static readonly WHITE: Texture;
  }
  export interface TextureSourceOptions {
    autoGenerateMipmaps?: boolean;
    scaleMode?: "linear" | "nearest";
    label?: string;
  }
  export class TextureSource {
    constructor(options?: TextureSourceOptions);
    static defaultOptions: TextureSourceOptions;
    autoGenerateMipmaps: boolean;
    label: string;
  }
  export class CanvasSource extends TextureSource {}
  export class FillGradient {
    constructor(options: {
      type?: "linear" | "radial";
      start?: { x: number; y: number };
      end?: { x: number; y: number };
      wrapMode?: "clamp-to-edge" | "repeat" | "mirror-repeat";
    });
    constructor(x0: number, y0: number, x1: number, y1: number);
  }
  export class TilingSprite extends Container {}
  export class Container {
    x: number;
    eventMode: "static" | "passive";
    mask: Container;
    readonly children: Container[];
    setMask(options: { mask: Container; channel?: "red" | "alpha"; inverse?: boolean }): void;
    constructor(options?: NodeOptions);
    addChild(...children: Container[]): void;
    removeChildren(): void;
    on(event: string, listener: () => void): this;
  }
  export class Sprite extends Container {
    constructor(options?: Texture | NodeOptions);
    static from(source: TextureSource): Sprite;
  }
  export class Text extends Container {
    text: string;
  }
  export class BitmapText extends Container {
    text: string;
  }
  export class Graphics extends Container {
    rect(x: number, y: number, width: number, height: number): this;
    fill(color: number): this;
    clear(): this;
    /** @deprecated since 8.0.0 */
    beginFill(color: number): this;
    /** @deprecated since 8.0.0 */
    drawRect(x: number, y: number, width: number, height: number): this;
  }
  export class Point {
    constructor(x?: number, y?: number);
    x: number;
    set(x: number, y: number): this;
  }
  export class Ticker {
    static readonly shared: Ticker;
    readonly deltaMS: number;
    readonly elapsedMS: number;
    add(listener: (ticker: Ticker) => void, context?: unknown): this;
    remove(listener: () => void, context?: unknown): this;
  }
  export class Shader {
    static from(options: { gl?: object; gpu?: object }): Shader;
  }
  export interface ApplicationOptions {
    width?: number;
    resolution?: number;
    preference?: string | string[];
  }
  export class Application {
    constructor(options?: ApplicationOptions);
    readonly stage: Container;
    readonly ticker: Ticker;
    /** @deprecated since 8.0.0 */
    readonly view: HTMLCanvasElement;
    readonly canvas: HTMLCanvasElement;
    init(options?: ApplicationOptions): Promise<void>;
    render(): void;
  }
}

declare module "@pixi/3d" {
  import type { Container } from "pixi.js";

  export interface MaterialOptions {
    baseColor?: number;
    alpha?: number;
    alphaMode?: "opaque" | "mask" | "blend";
    extraBits?: object[];
  }
  export class Material3D {
    constructor(options?: MaterialOptions);
    alpha: number;
    alphaMode: "opaque" | "mask" | "blend";
    clone(options?: MaterialOptions): Material3D;
  }
  export class Container3D {
    visible: boolean;
    eventMode: "static" | "passive";
    addChild(...children: (Container3D | Camera3D)[]): void;
    removeChildren(): void;
    removeFromParent(): void;
    on(event: string, listener: () => void): this;
  }
  export class Mesh3D extends Container3D {
    constructor(options?: { material?: Material3D; eventMode?: "static" | "passive" });
  }
  export class Camera3D {
    readonly fov: number;
  }
  export interface LightOptions {
    intensity?: number;
    range?: number;
    visible?: boolean;
  }
  export class PointLight extends Container3D {
    constructor(options?: LightOptions);
    intensity: number;
  }
  export class DirectionalLight extends PointLight {}
  export class View3D {
    constructor(options?: object);
    readonly root: Container3D;
    readonly lights: readonly PointLight[];
    readonly camera: Camera3D;
    destroy(): void;
  }
}

declare module "@pixi/graphics" {
  export class Graphics {
    readonly geometry: object;
  }
}

declare module "@pixi/3d/extras" {
  import { Material3D, type MaterialOptions } from "@pixi/3d";

  export interface ToonMaterialOptions extends MaterialOptions {
    specularSize?: number;
  }
  export class ToonMaterial extends Material3D {
    constructor(options?: ToonMaterialOptions);
    specularSize: number;
  }
}
