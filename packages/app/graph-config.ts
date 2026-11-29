import type { Mapping } from "./types";

const quote = (value: string) => JSON.stringify(value);

/** The lance-csr Python setup equivalent to a DataProbe mapping; labels name the datasets, as lance-csr expects. */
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
