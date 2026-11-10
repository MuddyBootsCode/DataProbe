import type { Mapping, Table } from "./types";

const quote = (value: string) => JSON.stringify(value);

/** A mapping to start from, using lance-csr's usual column names: `src` and `dst` mark a relationship table, `id` a node table. Endpoint types and relationship keys aren't in the tables, so they stay blank. */
export function starterMapping(tables: Table[]): Mapping {
  const has = (t: Table, name: string) => t.fields.some((f) => f.name === name);
  const edges = tables.filter((t) => has(t, "src") && has(t, "dst"));
  return {
    version: 1,
    nodes: tables
      .filter((t) => !edges.includes(t) && has(t, "id"))
      .map((t) => ({ label: t.name, table: t.name, key: "id", display: null })),
    edges: edges.map((t) => ({
      label: t.name,
      table: t.name,
      key: "",
      source: "src",
      target: "dst",
      sourceType: "",
      targetType: "",
    })),
  };
}

/** The lance-csr Python setup equivalent to a Probe mapping; labels name the datasets, as lance-csr expects. */
export function graphConfigSnippet(mapping: Mapping | null): string {
  const nodes = mapping?.nodes.length
    ? mapping.nodes
    : [{ label: "Person", table: "people", key: "id" }];
  const edges = mapping?.nodes.length
    ? mapping.edges
    : [
        {
          label: "KNOWS",
          table: "knows",
          source: "src",
          target: "dst",
          sourceType: "Person",
          targetType: "Person",
        },
      ];
  const lines = [
    "config = (",
    "    GraphConfig.builder()",
    ...nodes.map((n) => `    .node_table(${quote(n.label)}, ${quote(n.key)})`),
    ...edges.map(
      (e) =>
        `    .rel_table(${[e.label, e.sourceType, e.targetType, e.source, e.target].map(quote).join(", ")})`,
    ),
    "    .build()",
    ")",
    "datasets = {",
    ...[...nodes, ...edges].map(
      (t) =>
        `    ${quote(t.label)}: lance.dataset(${quote(`${t.table}.lance`)}),`,
    ),
    "}",
    "engine = CypherEngine(config, datasets, use_csr=True)",
  ];
  return lines.join("\n");
}
