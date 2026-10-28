import type { Graph } from "./types";

/** Hiding a type also hides incident edges, preserving a valid displayed graph. */
export function filterGraph(graph: Graph, hidden: string[]): Graph {
  const excluded = new Set(hidden);
  const nodes = graph.nodes.filter((node) => !excluded.has(node.label));
  const ids = new Set(nodes.map((node) => node.id));
  return {
    ...graph,
    nodes,
    edges: graph.edges.filter(
      (edge) =>
        !excluded.has(edge.label) &&
        ids.has(edge.source!) &&
        ids.has(edge.target!),
    ),
  };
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
