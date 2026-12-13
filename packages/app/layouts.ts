import type { Entity, Graph, Source } from "./types";
import { project, type Coordinate } from "./map";
export type Layout = "force" | "tree" | "sequence" | "chord" | "map";
export const layouts: Layout[] = ["force", "tree", "sequence", "chord", "map"];
/** Map needs record coordinates, which schema types do not have. */
export const schemaLayouts: Layout[] = layouts.filter((l) => l !== "map");

/** Drag positions and legacy layout choices are isolated by project and dataset versions. */
export function graphScope(source: Source, schema: boolean): string {
  return (
    (source.project ? `${source.project.id}:` : "") +
    source.sourceId +
    source.tables.map((t) => `${t.name}:${t.version}`).join("|") +
    (schema ? ":schema" : ":explore")
  );
}

/** A spanning forest places cycles without deleting their real relationship edges. */
export function layoutPositions(
  graph: Graph,
  layout: Layout,
  coordinate: (node: Entity) => Coordinate | null = () => null,
): Record<string, { x: number; y: number }> {
  if (layout === "force") return {};
  const positions: Record<string, { x: number; y: number }> = {};
  if (layout === "map") {
    // Nodes without a valid coordinate get no position; the canvas lists them in its tray.
    for (const node of graph.nodes) {
      const place = coordinate(node);
      if (place) positions[node.id] = project(place);
    }
    return positions;
  }
  if (layout === "sequence") {
    graph.nodes.forEach((node, index) => {
      positions[node.id] = {
        x: (index - (graph.nodes.length - 1) / 2) * 150,
        y: 0,
      };
    });
    return positions;
  }
  if (layout === "chord") {
    const radius = Math.max(110, graph.nodes.length * 15);
    graph.nodes.forEach((node, index) => {
      const angle = (index * Math.PI * 2) / graph.nodes.length - Math.PI / 2;
      positions[node.id] = {
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius,
      };
    });
    return positions;
  }
  const levels = treeLevels(graph);
  const rows = new Map<number, string[]>();
  for (const [id, depth] of levels) {
    const row = rows.get(depth) ?? [];
    row.push(id);
    rows.set(depth, row);
  }
  for (const [depth, row] of rows) {
    row.forEach((id, index) => {
      positions[id] = {
        x: (index - (row.length - 1) / 2) * 160,
        y: depth * 110,
      };
    });
  }
  return positions;
}

/** Breadth-first depth per node, starting from nodes with no incoming edge. */
export function treeLevels(graph: {
  nodes: { id: string }[];
  edges: { source: string | null; target: string | null }[];
}): Map<string, number> {
  const neighbors = new Map(
    graph.nodes.map((node) => [node.id, [] as string[]]),
  );
  const incoming = new Set(graph.edges.map((edge) => edge.target));
  for (const edge of graph.edges) {
    neighbors.get(edge.source!)?.push(edge.target!);
    neighbors.get(edge.target!)?.push(edge.source!);
  }
  const levels = new Map<string, number>();
  const roots = [
    ...graph.nodes.filter((node) => !incoming.has(node.id)),
    ...graph.nodes,
  ];
  let nextLevel = 0;
  for (const root of roots) {
    if (levels.has(root.id)) continue;
    const queue = [root.id];
    levels.set(root.id, nextLevel);
    for (let index = 0; index < queue.length; index++) {
      const id = queue[index],
        depth = levels.get(id)!;
      for (const neighbor of neighbors.get(id) ?? []) {
        if (!levels.has(neighbor)) {
          levels.set(neighbor, depth + 1);
          queue.push(neighbor);
        }
      }
      nextLevel = Math.max(nextLevel, depth + 2);
    }
  }
  return levels;
}
