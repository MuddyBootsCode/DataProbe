import type { Entity, ExpansionPattern, Graph } from "./types";

export function patternKeyAction(code: string) {
  const actions: Record<string, string> = {
    ArrowLeft: "left",
    Numpad4: "left",
    ArrowRight: "right",
    Numpad6: "right",
    ArrowUp: "up",
    Numpad8: "up",
    ArrowDown: "down",
    Numpad2: "down",
    Equal: "in",
    NumpadAdd: "in",
    Minus: "out",
    NumpadSubtract: "out",
    Home: "fit",
    Numpad5: "fit",
  };
  return actions[code] ?? null;
}

/** Stable left-to-right positions keep every hop and branch readable while editing. */
export function patternPositions(pattern: ExpansionPattern) {
  const children = new Map(
    pattern.nodes.map((node) => [node.id, [] as string[]]),
  );
  for (const edge of pattern.edges) children.get(edge.from)?.push(edge.to);
  const positions: Record<string, { x: number; y: number }> = {};
  let row = 0;
  function place(id: string, depth: number): number {
    const next = children.get(id) ?? [];
    const childRows = next.map((child) => place(child, depth + 1));
    const y = childRows.length
      ? (childRows[0] + childRows[childRows.length - 1]) / 2
      : 56 + row++ * 116;
    positions[id] = { x: 28 + depth * 300, y };
    return y;
  }
  if (pattern.nodes[0]) place(pattern.nodes[0].id, 0);
  return positions;
}

/** Selecting a relationship stages its endpoints as well, so the graph remains valid. */
export function selectedPreviewGraph(graph: Graph, entity: Entity): Graph {
  if (!entity.source || !entity.target)
    return {
      ...graph,
      nodes: graph.nodes.filter((node) => node.id === entity.id),
      edges: [],
      truncated: false,
    };
  const ids = new Set([entity.source, entity.target]);
  return {
    ...graph,
    nodes: graph.nodes.filter((node) => ids.has(node.id)),
    edges: graph.edges.filter((edge) => edge.id === entity.id),
    truncated: false,
  };
}

/** Removing a node's anchor makes it match every record of its type again. */
export function clearAnchor(
  pattern: ExpansionPattern,
  nodeId: string,
): ExpansionPattern {
  return {
    ...pattern,
    nodes: pattern.nodes.map((node) =>
      node.id === nodeId ? { ...node, entityId: undefined } : node,
    ),
  };
}

/** The relationship a node's × or Delete removes; the start node and pinned relationships have none. */
export function removableEdge(pattern: ExpansionPattern, id: string) {
  const edge = pattern.edges.find((item) => item.id === id || item.to === id);
  return edge && !edge.entityId ? edge : undefined;
}

/** A tree pattern can remove any branch without leaving orphaned filters. */
export function removeBranch(
  pattern: ExpansionPattern,
  edgeId: string,
): ExpansionPattern {
  const edge = pattern.edges.find((item) => item.id === edgeId);
  if (!edge) return pattern;
  const removed = new Set([edge.to]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const item of pattern.edges) {
      if (removed.has(item.from) && !removed.has(item.to)) {
        removed.add(item.to);
        changed = true;
      }
    }
  }
  const edgeIds = new Set(
    pattern.edges.filter((item) => removed.has(item.to)).map((item) => item.id),
  );
  return {
    ...pattern,
    nodes: pattern.nodes.filter((item) => !removed.has(item.id)),
    edges: pattern.edges.filter((item) => !edgeIds.has(item.id)),
    filters: pattern.filters.filter(
      (item) => !removed.has(item.targetId) && !edgeIds.has(item.targetId),
    ),
  };
}
