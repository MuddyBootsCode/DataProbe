import type { Graph } from "./types";

/** Hiding a type also hides incident edges, preserving a valid displayed graph. */
export function filterGraph(
  graph: Graph,
  hidden: string[],
  limit = 500,
): Graph {
  const excluded = new Set(hidden);
  const candidates = graph.nodes.filter((node) => !excluded.has(node.label));
  const nodes = candidates.slice(0, limit);
  const ids = new Set(nodes.map((node) => node.id));
  return {
    ...graph,
    nodes,
    truncated: graph.truncated || nodes.length < candidates.length,
    edges: graph.edges.filter(
      (edge) =>
        !excluded.has(edge.label) &&
        ids.has(edge.source!) &&
        ids.has(edge.target!),
    ),
  };
}

/** Follow the renderer's quadratic/cubic curve so relationship badges sit on the link. */
export function linkMidpoint(
  a: { x: number; y: number },
  b: { x: number; y: number },
  controls?: number[] | null,
) {
  if (controls?.length === 4)
    return {
      x: (a.x + 3 * controls[0] + 3 * controls[2] + b.x) / 8,
      y: (a.y + 3 * controls[1] + 3 * controls[3] + b.y) / 8,
    };
  if (controls?.length === 2)
    return {
      x: (a.x + 2 * controls[0] + b.x) / 4,
      y: (a.y + 2 * controls[1] + b.y) / 4,
    };
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** ForceGraph mutates nodes and links; result records remain immutable. */
export function graphData(
  graph: Graph,
  positions: Record<string, { x: number; y: number }>,
) {
  return {
    nodes: graph.nodes.map((node) => ({
      ...node,
      ...(positions[node.id]
        ? {
            ...positions[node.id],
            fx: positions[node.id].x,
            fy: positions[node.id].y,
          }
        : {}),
      properties: { ...node.properties },
    })),
    links: graph.edges.map((edge) => ({
      id: edge.id,
      source: edge.source!,
      target: edge.target!,
      entity: edge,
    })),
  };
}
