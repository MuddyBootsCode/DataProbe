import { describe, expect, it } from "vitest";
import { graphConfigSnippet } from "./graph-config";

describe("graphConfigSnippet", () => {
  it("maps nodes and relationships onto the lance-csr builder", () => {
    const text = graphConfigSnippet({
      version: 1,
      nodes: [{ label: "Person", table: "people", key: "id", display: "name" }],
      edges: [
        {
          label: "OWNS",
          table: "owns",
          key: "edge_id",
          source: "src",
          target: "dst",
          sourceType: "Person",
          targetType: "Vehicle",
        },
      ],
    });
    expect(text).toContain('.node_table("Person", "id")');
    expect(text).toContain(
      '.rel_table("OWNS", "Person", "Vehicle", "src", "dst")',
    );
    expect(text).toContain('"OWNS": lance.dataset("owns.lance"),');
  });

  it("falls back to an example without a mapping", () => {
    expect(graphConfigSnippet(null)).toContain('.node_table("Person", "id")');
  });
});
