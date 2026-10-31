import { matchesProperty, type PropertyRule } from "./exploration";
import type { Graph } from "./types";

/** Hiding a type also hides incident edges, preserving a valid displayed graph. */
export function filterGraph(
  graph: Graph,
  hidden: string[],
  limit = 500,
  search = "",
  hiddenIds: string[] = [],
  propertyRules: PropertyRule[] = [],
): Graph {
  const excluded = new Set(hidden);
  const removed = new Set(hiddenIds),
    term = search.toLocaleLowerCase();
  const matches = (record: any) =>
    JSON.stringify([record.label, record.key, record.properties])
      .toLocaleLowerCase()
      .includes(term) &&
    propertyRules.every((rule) => matchesProperty(record, rule));
  const matchedEdges = graph.edges.filter(
    (e) => !excluded.has(e.label) && !removed.has(e.id) && matches(e),
  );
  const endpoints = new Set(matchedEdges.flatMap((e) => [e.source, e.target]));
  const candidates = graph.nodes.filter(
    (node) =>
      !excluded.has(node.label) &&
      !removed.has(node.id) &&
      ((!term && !propertyRules.length) ||
        matches(node) ||
        endpoints.has(node.id)),
  );
  const nodes = candidates.slice(0, limit);
  const ids = new Set(nodes.map((node) => node.id));
  return {
    ...graph,
    nodes,
    truncated: graph.truncated || nodes.length < candidates.length,
    edges: graph.edges.filter(
      (edge) =>
        !excluded.has(edge.label) &&
        !removed.has(edge.id) &&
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
  previous: Record<string, { x: number; y: number }> = {},
) {
  return {
    nodes: graph.nodes.map((node) => ({
      ...node,
      ...(previous[node.id] ?? {}),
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

/** Merge expansion results by identity, keeping complete relationships within the visible cap. */
export function mergeGraph(
  current: Graph,
  incoming: Graph,
  limit: number,
): Graph {
  const nodes = new Map(
    current.nodes.slice(0, limit).map((node) => [node.id, node]),
  );
  for (const node of incoming.nodes) {
    if (!nodes.has(node.id) && nodes.size < limit) nodes.set(node.id, node);
  }
  const edges = new Map(
    current.edges
      .filter(
        (edge) => nodes.has(edge.source ?? "") && nodes.has(edge.target ?? ""),
      )
      .slice(0, limit * 2)
      .map((edge) => [edge.id, edge]),
  );
  for (const edge of incoming.edges) {
    if (
      !edges.has(edge.id) &&
      edges.size < limit * 2 &&
      nodes.has(edge.source ?? "") &&
      nodes.has(edge.target ?? "")
    )
      edges.set(edge.id, edge);
  }
  return {
    nodes: [...nodes.values()],
    edges: [...edges.values()],
    truncated:
      current.truncated ||
      incoming.truncated ||
      nodes.size <
        new Set([...current.nodes, ...incoming.nodes].map((n) => n.id)).size ||
      edges.size <
        new Set([...current.edges, ...incoming.edges].map((e) => e.id)).size,
  };
}
