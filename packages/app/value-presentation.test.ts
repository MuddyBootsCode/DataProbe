import { describe, expect, it } from "vitest";
import {
  compareValues,
  formatColumnFilter,
  parseColumnFilter,
  pathSummary,
  valueEntries,
  valuePath,
} from "./value-presentation";
import type { Source, Value } from "./types";

describe("readable row values", () => {
  it("shows nested leaves directly while preserving exact IDs, false, null and small lists", () => {
    const value: Value = {
      external_id: "9007199254740993",
      research: {
        active: false,
        focus: "graphs",
        tags: ["Lance", null, 0, ""],
      },
      empty: {},
    };
    const result = valueEntries(value, 100);
    expect(result.more).toBe(false);
    expect(
      result.entries.map((entry) => [valuePath(entry.path), entry.value]),
    ).toEqual([
      ["external_id", "9007199254740993"],
      ["research.active", false],
      ["research.focus", "graphs"],
      ["research.tags", ["Lance", null, 0, ""]],
      ["empty", {}],
    ]);
  });
  it("bounds previews without removing access to the remaining values or mutating records", () => {
    const value: Value = Array.from({ length: 500 }, (_, id) => ({
      id: String(id),
      name: `Node ${id}`,
    }));
    const preview = valueEntries(value, 4),
      details = valueEntries(value, 1001);
    expect(preview.entries).toHaveLength(4);
    expect(preview.more).toBe(true);
    expect(details.entries).toHaveLength(1000);
    expect(details.more).toBe(false);
    expect(value).toHaveLength(500);
  });
  it("distinguishes array indexes and literal dotted keys, including empty and scalar roots", () => {
    expect(valuePath(["people", 0, "a.b"])).toBe('people[0]["a.b"]');
    expect(valuePath(["a.b"])).not.toBe(valuePath(["a", "b"]));
    for (const value of [null, false, 0, "", [], {}]) {
      expect(valueEntries(value, 4)).toEqual({
        entries: [{ path: [], value }],
        more: false,
      });
    }
  });
  it("handles deeply nested values without recursive disclosure rendering", () => {
    let value: Value = "leaf";
    for (let i = 0; i < 300; i++) value = { nested: value };
    const { entries } = valueEntries(value, 4);
    expect(entries[0].value).toBe("leaf");
    expect(entries[0].path).toHaveLength(300);
  });
});

describe("path row summaries", () => {
  const source: Source = {
    sourceId: "source",
    sessionId: "session",
    name: "demo",
    path: "/demo",
    tables: [],
    diagnostic: null,
    mapping: {
      version: 1,
      nodes: [{ label: "Person", table: "people", key: "id", display: "name" }],
      edges: [],
    },
    workspace: { revision: 0, mapping: null, appearance: {} },
  };
  const path = {
    length: "1",
    nodes: [
      { type: "Person", properties: { id: "9007199254740993", name: "Ada" } },
      { type: "Person", properties: { id: "2", name: "Grace" } },
    ],
    relationships: [{ type: "KNOWS", properties: { strength: 0.9 } }],
  };
  it("puts names and relationship types directly into each path row", () => {
    expect(pathSummary(path, source)).toBe("Ada — KNOWS — Grace");
    expect(
      pathSummary(
        {
          length: "0",
          nodes: [path.nodes[0]],
          relationships: [],
        },
        source,
      ),
    ).toBe("Ada");
    expect(pathSummary({ other: ["ordinary", "data"] }, source)).toBeNull();
  });
  it("draws each hop's arrow from the relationship's stored source and target", () => {
    const [ada, grace] = path.nodes,
      lin = { type: "Person", properties: { id: "3", name: "Lin" } },
      knows = (from: typeof ada, to: typeof ada) => ({
        type: "KNOWS",
        properties: {},
        source: from,
        target: to,
      });
    const hop = (from: typeof ada, to: typeof ada, stored = knows(from, to)) =>
      pathSummary(
        { length: "1", nodes: [from, to], relationships: [stored] },
        source,
      );
    expect(hop(ada, grace)).toBe("Ada —KNOWS→ Grace");
    // The reversed copy an undirected pattern returns keeps traversal order but not the stored direction.
    expect(hop(grace, ada, knows(ada, grace))).toBe("Grace ←KNOWS— Ada");
    expect(
      pathSummary(
        {
          length: "2",
          nodes: [grace, ada, lin],
          relationships: [knows(ada, grace), knows(ada, lin)],
        },
        source,
      ),
    ).toBe("Grace ←KNOWS— Ada —KNOWS→ Lin");
    expect(hop(ada, ada)).toBe("Ada —KNOWS→ Ada");
  });
  it("tells endpoints apart by type when node types share key values", () => {
    const vehicles: Source = {
        ...source,
        mapping: {
          ...source.mapping!,
          nodes: [
            ...source.mapping!.nodes,
            {
              label: "Vehicle",
              table: "vehicles",
              key: "id",
              display: "model",
            },
          ],
        },
      },
      avery = { type: "Person", properties: { id: "1", name: "Avery" } },
      corolla = { type: "Vehicle", properties: { id: "1", model: "Corolla" } },
      owns = { type: "OWNS", properties: {}, source: avery, target: corolla };
    expect(
      pathSummary(
        { length: "1", nodes: [corolla, avery], relationships: [owns] },
        vehicles,
      ),
    ).toBe("Corolla ←OWNS— Avery");
  });
  it("uses configured display properties and preserves exact identifier strings", () => {
    const changed: Source = {
      ...source,
      workspace: {
        ...source.workspace,
        appearance: {
          Person: { icon: "person", color: "#80b5ff", size: 10, display: null },
        },
      },
    };
    expect(pathSummary(path, changed)).toBe(
      "Person 9007199254740993 — KNOWS — Person 2",
    );
  });
});

describe("table sorting and column filters", () => {
  const sorted = (values: Value[], descending = false) =>
    values
      .map((value, index) => ({ value, index }))
      .sort((a, b) => compareValues(a.value, b.value, descending))
      .map((entry) => entry.index);
  it("orders numbers exactly, then text, with nulls last in both directions", () => {
    const values: Value[] = [
      "10",
      null,
      "9007199254740993",
      2,
      "9007199254740992",
      "1a",
      1.5,
    ];
    expect(sorted(values)).toEqual([6, 3, 0, 4, 2, 5, 1]);
    expect(sorted(values, true)).toEqual([5, 2, 4, 0, 3, 6, 1]);
    expect(sorted(["b", "C", "a", true])).toEqual([2, 0, 1, 3]);
    // Decimals that round to the same float still sort exactly.
    expect(
      sorted(["9007199254740992.01", "9007199254740992.00", "-0.50", "-0.5"]),
    ).toEqual([2, 3, 1, 0]);
  });
  it("reads a typed filter as one property condition", () => {
    expect(parseColumnFilter("  ")).toBeNull();
    expect(parseColumnFilter(">30")).toEqual({
      operator: "greater",
      value: "30",
    });
    expect(parseColumnFilter("< 5")).toEqual({ operator: "less", value: "5" });
    expect(parseColumnFilter("=Ada")).toEqual({
      operator: "equals",
      value: "Ada",
    });
    expect(parseColumnFilter("Is NULL")).toEqual({
      operator: "null",
      value: "",
    });
    expect(parseColumnFilter("lond")).toEqual({
      operator: "contains",
      value: "lond",
    });
    for (const text of [">30", "<5", "=Ada", "null", "lond"])
      expect(formatColumnFilter(parseColumnFilter(text)!)).toBe(text);
  });
});
