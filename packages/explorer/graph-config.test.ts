import { describe, expect, it } from "vitest";
import { graphConfigSnippet, starterMapping } from "./graph-config";
import type { Table } from "./types";

const table = (name: string, columns: string[]): Table => ({
  name,
  path: `${name}.lance`,
  version: 1,
  rows: 0,
  fields: columns.map((c) => ({
    name: c,
    dataType: "Int64",
    nullable: false,
    children: [],
  })),
});

describe("starterMapping", () => {
  it("maps id tables to nodes, src/dst tables to relationships, and skips the rest", () => {
    expect(
      starterMapping([
        table("Customer", ["id", "name"]),
        table("PLACED", ["id", "src", "dst"]),
        table("notes", ["text"]),
      ]),
    ).toEqual({
      version: 1,
      nodes: [
        { label: "Customer", table: "Customer", key: "id", display: null },
      ],
      edges: [
        {
          label: "PLACED",
          table: "PLACED",
          key: "",
          source: "src",
          target: "dst",
          sourceType: "",
          targetType: "",
        },
      ],
    });
  });
});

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
