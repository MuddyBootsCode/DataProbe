import type { DataFinding, Graph, Source } from "./types";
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

export interface SchemaColumn {
  name: string;
  dataType: string;
  nullable: boolean;
  nested: boolean;
  key: boolean;
  references?: { table: string; column: string };
}
export interface SchemaTable {
  name: string;
  role: "node" | "relationship" | "unmapped";
  label?: string;
  detail?: string;
  rows: number | null;
  columns: SchemaColumn[];
}
export interface SchemaLink {
  id: string;
  /** Which endpoint of the relationship table this column holds. */
  end: "source" | "target";
  from: { table: string; column: string };
  to: { table: string; column: string };
  warnings: DataFinding[];
}

/** Tables of the mapping as an ERD: endpoint columns reference their node type's key column. */
export function schemaTables(
  source: Source,
  unmapped = false,
): { tables: SchemaTable[]; links: SchemaLink[] } {
  const mapping = source.mapping;
  if (!mapping) return { tables: [], links: [] };
  const nodeOf = (label: string) =>
    mapping.nodes.find((n) => n.label.toLowerCase() === label.toLowerCase());
  const warnings = source.workspace.review?.warnings ?? [];
  const links: SchemaLink[] = mapping.edges.flatMap((edge) =>
    (
      [
        ["source", edge.source, edge.sourceType],
        ["target", edge.target, edge.targetType],
      ] as const
    ).flatMap(([end, column, type]) => {
      const node = nodeOf(type);
      if (!node) return [];
      return [
        {
          id: `${edge.table}.${column}`,
          end,
          from: { table: edge.table, column },
          to: { table: node.table, column: node.key },
          warnings: warnings.filter(
            (f) => f.table === edge.table && f.column === column,
          ),
        },
      ];
    }),
  );
  const tables = (source.publishedTables ?? source.tables).flatMap(
    (table): SchemaTable[] => {
      const node = mapping.nodes.find((n) => n.table === table.name);
      const edge = mapping.edges.find((e) => e.table === table.name);
      if (!node && !edge && !unmapped) return [];
      const ends =
        edge &&
        `${nodeOf(edge.sourceType)?.label ?? edge.sourceType} → ${nodeOf(edge.targetType)?.label ?? edge.targetType}`;
      return [
        {
          name: table.name,
          role: node ? "node" : edge ? "relationship" : "unmapped",
          label: node?.label ?? edge?.label,
          detail: edge
            ? edge.key
              ? ends
              : `${ends} · grouped by endpoints`
            : undefined,
          rows: table.rows,
          columns: table.fields.map((field) => ({
            name: field.name,
            dataType: field.dataType,
            nullable: field.nullable,
            nested: field.children.length > 0,
            key: !!(node || edge) && field.name === (node?.key ?? edge?.key),
            references: links.find(
              (l) =>
                l.from.table === table.name && l.from.column === field.name,
            )?.to,
          })),
        },
      ];
    },
  );
  return { tables, links };
}
