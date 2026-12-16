import { describe, expect, it } from "vitest";
import { schemaCompletions, sqlCompletions } from "./query-completion";
import type { Mapping, Table } from "./types";

const mapping: Mapping = {
  version: 1,
  nodes: [
    { label: "Person", table: "people", key: "id", display: "name" },
    { label: "Project", table: "projects", key: "id", display: "title" },
  ],
  edges: [
    {
      label: "WORKS_ON",
      table: "work",
      key: "id",
      source: "person_id",
      target: "project_id",
      sourceType: "Person",
      targetType: "Project",
    },
  ],
};
const tables: Table[] = [
  {
    name: "people",
    path: "",
    version: 1,
    rows: 1,
    fields: [
      { name: "id", dataType: "Int64", nullable: false, children: [] },
      { name: "name", dataType: "Utf8", nullable: false, children: [] },
    ],
  },
  {
    name: "projects",
    path: "",
    version: 1,
    rows: 1,
    fields: [
      { name: "id", dataType: "Int64", nullable: false, children: [] },
      { name: "title", dataType: "Utf8", nullable: false, children: [] },
    ],
  },
  {
    name: "work",
    path: "",
    version: 1,
    rows: 1,
    fields: [
      { name: "id", dataType: "Int64", nullable: false, children: [] },
      { name: "weight", dataType: "Float64", nullable: false, children: [] },
    ],
  },
];

function labels(query: string) {
  return schemaCompletions(query, query.length, mapping, tables)?.options.map(
    (option) => option.label,
  );
}

describe("schema-based Cypher completion", () => {
  it("uses graph syntax to distinguish node and relationship types", () => {
    expect(labels("MATCH (a:Per")).toEqual(["Person"]);
    expect(labels("MATCH (a)-[:WOR")).toEqual(["WORKS_ON"]);
    expect(labels("MATCH (a:Person) RET")).toContain("RETURN");
  });

  it("resolves explicit and relationship-inferred aliases to property types", () => {
    const explicitText = "MATCH (a:Person) RETURN a.na";
    const explicit = schemaCompletions(
      explicitText,
      explicitText.length,
      mapping,
      tables,
    );
    expect(explicit?.options).toEqual([
      expect.objectContaining({ label: "name", detail: "Person · Utf8" }),
    ]);
    const inferred = "MATCH (a)-[r:WORKS_ON]->(b) RETURN b.ti, r.we";
    const project = schemaCompletions(
      inferred,
      inferred.indexOf(".ti") + 3,
      mapping,
      tables,
    );
    expect(project?.options).toEqual([
      expect.objectContaining({ label: "title", detail: "Project · Utf8" }),
    ]);
    expect(labels(inferred)).toEqual(["weight"]);
  });

  it("labels ambiguous properties and follows a simple WITH alias", () => {
    const ambiguous = labels("MATCH (a) RETURN a.");
    expect(ambiguous).toContain("name");
    expect(ambiguous).toContain("title");
    const aliasText = "MATCH (a:Person) WITH a AS p RETURN p.na";
    const aliased = schemaCompletions(
      aliasText,
      aliasText.length,
      mapping,
      tables,
    );
    expect(aliased?.options[0]?.detail).toBe("Person · Utf8");
  });

  it("does not complete comments or strings, and reads the current mapping", () => {
    expect(labels("MATCH (a:Person) // RET")).toBeUndefined();
    expect(labels("MATCH (a:Person) /* RET")).toBeUndefined();
    expect(labels("MATCH (a:Person) WHERE a.name = 'Per")).toBeUndefined();
    const changed: Mapping = { ...mapping, nodes: mapping.nodes.slice(1) };
    const partial = "MATCH (a:Per";
    expect(
      schemaCompletions(partial, partial.length, changed, tables)?.options,
    ).toEqual([]);
  });
});

function sqlLabels(query: string, pos = query.length, explicit = false) {
  return sqlCompletions(query, pos, mapping, tables, explicit)?.options.map(
    (option) => option.label,
  );
}

describe("schema-based SQL completion", () => {
  it("completes table names, mapped graph labels, and GRAPH_TABLE after FROM and JOIN", () => {
    const afterFrom = sqlLabels("SELECT * FROM ", undefined, true);
    expect(afterFrom).toContain("people");
    expect(afterFrom).toContain("projects");
    expect(afterFrom).toContain("Person");
    expect(afterFrom).toContain("WORKS_ON");
    expect(afterFrom).toContain("GRAPH_TABLE");
    expect(sqlLabels("SELECT * FROM peo")).toEqual(["people"]);
    expect(sqlLabels("SELECT * FROM people a JOIN wo")).toEqual([
      "work",
      "WORKS_ON",
    ]);
  });

  it("resolves table names and aliases to table column types", () => {
    const aliasText = "SELECT p.na FROM people p";
    const result = sqlCompletions(
      aliasText,
      aliasText.indexOf(".na") + 3,
      mapping,
      tables,
    );
    expect(result?.options).toEqual([
      expect.objectContaining({ label: "name", detail: "people · Utf8" }),
    ]);

    const joinText =
      "SELECT p.name, pr.ti FROM people AS p JOIN projects pr ON p.id = pr.id";
    const joined = sqlCompletions(
      joinText,
      joinText.indexOf(".ti") + 3,
      mapping,
      tables,
    );
    expect(joined?.options).toEqual([
      expect.objectContaining({ label: "title", detail: "projects · Utf8" }),
    ]);
  });

  it("completes columns of referenced tables and delegates inside GRAPH_TABLE", () => {
    expect(sqlLabels("SELECT na FROM people", 9)).toContain("name");
    expect(sqlLabels("SELECT * FROM GRAPH_TABLE (MATCH (a:Per")).toEqual([
      "Person",
    ]);
    expect(
      sqlLabels("SELECT * FROM GRAPH_TABLE (MATCH (a:Person) COLUMNS (a.na"),
    ).toEqual(["name"]);
  });

  it("resolves a graph label before a raw table of the same name, like the engine", () => {
    // A raw `person` table exists, but the label Person maps to `people`.
    const shadowed: Table[] = [...tables, { ...tables[1], name: "person" }];
    const text = "SELECT p. FROM person p";
    const result = sqlCompletions(
      text,
      text.indexOf(".") + 1,
      mapping,
      shadowed,
    );
    expect(result?.options.map((o) => o.label)).toEqual(["id", "name"]);
  });

  it("does not complete inside SQL comments or strings", () => {
    expect(sqlLabels("SELECT * FROM people -- SEL")).toBeUndefined();
    expect(sqlLabels("SELECT * FROM people /* SEL")).toBeUndefined();
    expect(sqlLabels("SELECT * FROM people WHERE name = 'Per")).toBeUndefined();
  });
});
