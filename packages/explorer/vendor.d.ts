declare module "d3-force-3d" {
  /** Force already used by react-force-graph; radius follows the shared type style. */
  export function forceCollide<T>(radius: (node: T) => number): {
    (alpha: number): void;
    initialize(nodes: T[], random?: () => number, dimensions?: number): void;
  };
}
