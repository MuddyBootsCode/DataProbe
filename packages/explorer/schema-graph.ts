import type { Graph, Source } from "./types";
export function schemaNodeId(label: string) {
  return `schema:node:${label.toLowerCase()}`;
}
/** A schema uses the same graph canvas, with types as nodes and declared relations as edges. */
export function schemaGraph(source: Source): Graph {
  const mapping = source.mapping;
  if (!mapping) return { nodes: [], edges: [], truncated: false };
  return {
    nodes: mapping.nodes.map((node) => ({
      id: schemaNodeId(node.label),
      label: node.label,
      table: node.table,
      key: node.label,
      properties: { name: node.label },
      source: null,
      target: null,
      schemaCount:
        (source.publishedTables ?? source.tables).find(
          (table) => table.name === node.table,
        )?.rows ?? undefined,
    })),
    edges: mapping.edges.map((edge) => ({
      id: `schema:edge:${edge.label.toLowerCase()}`,
      label: edge.label,
      table: edge.table,
      key: edge.label,
      properties: {},
      source: schemaNodeId(edge.sourceType),
      target: schemaNodeId(edge.targetType),
      schemaCount:
        (source.publishedTables ?? source.tables).find(
          (table) => table.name === edge.table,
        )?.rows ?? undefined,
    })),
    truncated: false,
  };
}
