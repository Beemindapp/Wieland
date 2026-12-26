declare module "node:test" {
  export function test(name: string, run: () => void): void;
}
