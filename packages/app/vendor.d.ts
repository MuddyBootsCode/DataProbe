declare module "d3-force-3d" {
  /** Force already used by react-force-graph; radius follows the shared type style. */
  export function forceCollide<T>(radius: (node: T) => number): {
    (alpha: number): void;
    initialize(nodes: T[], random?: () => number, dimensions?: number): void;
  };
  type PositionForce<T> = {
    (alpha: number): void;
    initialize(nodes: T[], random?: () => number, dimensions?: number): void;
    strength(value: number): PositionForce<T>;
  };
  /** Pulls nodes toward one coordinate; DataProbe uses it to keep components together. */
  export function forceX<T>(x?: number): PositionForce<T>;
  export function forceY<T>(y?: number): PositionForce<T>;
}
