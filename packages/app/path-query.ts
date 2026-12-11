import type { Entity, Graph } from "./types";

export type PathMode = "shortest" | "all";
export type PathDirection = "either" | "outgoing";
export interface PathSettings {
  mode: PathMode;
  /** Relationship steps, 1 to MAX_PATH_STEPS, so a search never runs unbounded. */
  steps: number;
  direction: PathDirection;
}
export const MAX_PATH_STEPS = 6;
export const DEFAULT_PATH_SETTINGS: PathSettings = {
  mode: "shortest",
  steps: 4,
  direction: "either",
};

/** The `path` op's request. The backend searches every relationship type a level at a time. */
export interface PathRequest {
  from: string;
  to: string;
  steps: number;
  outgoing: boolean;
  all: boolean;
}

/** The `path` op's answer. `graph` is empty when no route exists within the step limit. */
export interface PathResult {
  graph: Graph;
  /** Routes returned; all shortest paths stop at 25. */
  paths: number;
  /** More shortest routes exist than were returned, or may because a read was capped. */
  more: boolean;
  steps: number | null;
  elapsedMs: number;
}

/** The two selected nodes a path runs between, or null unless exactly two nodes are selected. */
export function pathEndpoints(
  graph: Graph,
  selectedIds: string[],
): [Entity, Entity] | null {
  if (selectedIds.length !== 2) return null;
  const [a, b] = selectedIds.map((id) => graph.nodes.find((n) => n.id === id));
  return a && b && a.id !== b.id ? [a, b] : null;
}

/** The search between two nodes by entity ID, with the step limit checked. */
export function pathRequest(
  from: Entity,
  to: Entity,
  settings: PathSettings,
): PathRequest {
  const steps = settings.steps;
  if (!Number.isInteger(steps) || steps < 1 || steps > MAX_PATH_STEPS)
    throw new Error(`Choose between 1 and ${MAX_PATH_STEPS} steps`);
  if (from.id === to.id) throw new Error("Choose two different nodes");
  return {
    from: from.id,
    to: to.id,
    steps,
    outgoing: settings.direction === "outgoing",
    all: settings.mode === "all",
  };
}

const plural = (n: number) => (n === 1 ? "step" : "steps");

/** The status line after a search. `names` reads "A and B". */
export function routeSummary(
  result: PathResult,
  settings: PathSettings,
  names: string,
): string {
  if (result.steps === null || !result.graph.nodes.length)
    return `No path within ${settings.steps} ${plural(settings.steps)} between ${names}`;
  // All shortest paths says when routes were left out, even if only one was returned.
  const partial =
    settings.mode === "all" && result.more ? " (not all shown)" : "";
  const routes =
    result.paths > 1 ? `${result.paths} shortest paths` : "Shortest path";
  const cut = result.graph.truncated ? " · some relationships not shown" : "";
  return `${routes}${partial} of ${result.steps} ${plural(result.steps)} between ${names} · ${result.elapsedMs} ms${cut}`;
}

/**
 * Whether merging the route keeps all of it within the canvas limits. A route that would
 * lose nodes or relationships to the limit is not drawn, so the highlight is never partial.
 */
export function routeFits(current: Graph, route: Graph, limit: number) {
  const nodes = new Set([...current.nodes, ...route.nodes].map((n) => n.id));
  const edges = new Set([...current.edges, ...route.edges].map((e) => e.id));
  return nodes.size <= limit && edges.size <= limit * 2;
}

/** Every node and relationship on the returned routes, for highlighting. */
export function routeIds(graph: Graph): string[] {
  return [...graph.nodes, ...graph.edges].map((e) => e.id);
}

/** True while every node and relationship of a route is still in the graph. */
export function routeOnStage(graph: Graph, ids: string[]): boolean {
  const present = new Set(routeIds(graph));
  return ids.every((id) => present.has(id));
}
