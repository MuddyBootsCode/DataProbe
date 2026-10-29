import { describe, it, expect } from "vitest";
import { graphData, filterGraph, linkMidpoint } from "./graph-data";
import { entityName, typeStyle } from "./appearance";
import type { Entity, Graph, Source } from "./types";

describe("graph presentation contract", () => {
  const person: Entity = {
    id: "person:1",
    label: "Person",
    table: "people",
    key: "1",
    properties: { name: "Ada", external_id: "9007199254740993" },
    source: null,
    target: null,
  };
  const graph: Graph = {
    nodes: [person],
    edges: [
      {
        ...person,
        id: "knows:1",
        label: "KNOWS",
        source: person.id,
        target: person.id,
      },
    ],
    truncated: false,
  };
  const source: Source = {
    sessionId: "s",
    sourceId: "dataset",
    path: "/data",
    name: "test",
    tables: [],
    mapping: {
      version: 1,
      nodes: [{ label: "Person", table: "people", key: "id", display: "name" }],
      edges: [],
    },
    workspace: { revision: 0, mapping: null, appearance: {} },
    diagnostic: null,
  };
  it("keeps force-layout mutation away from query and inspection records", () => {
    const data = graphData(graph, { "person:1": { x: 12, y: 24 } });
    data.nodes[0].properties.name = "Mutated";
    data.links[0].source = "changed";
    expect(person.properties.name).toBe("Ada");
    expect(graph.edges[0].source).toBe("person:1");
    expect(data.nodes[0].fx).toBe(12);
  });
  it("keeps filtered graphs free of dangling endpoints", () => {
    expect(filterGraph(graph, ["Person"]).edges).toHaveLength(0);
    expect(filterGraph(graph, ["KNOWS"]).nodes).toHaveLength(1);
    expect(filterGraph(graph, ["KNOWS"]).edges).toHaveLength(0);
    expect(graph.edges).toHaveLength(1);
  });
  it("resolves the same type appearance and exact label values across views", () => {
    expect(entityName(person, source)).toBe("Ada");
    const changed = {
      ...source,
      workspace: {
        ...source.workspace,
        appearance: {
          Person: {
            icon: "flask",
            color: "#80b5ff",
            size: 21,
            display: "external_id",
          },
        },
      },
    };
    expect(typeStyle(changed, "Person").size).toBe(21);
    expect(entityName(person, changed)).toBe("9007199254740993");
    expect(entityName({ ...person, properties: {} }, source)).toBe("Person 1");
  });
  it("caps visible nodes after filtering without leaving dangling edges or mutating results", () => {
    const many = {
      ...graph,
      nodes: Array.from({ length: 5001 }, (_, i) => ({
        ...person,
        id: `p:${i}`,
      })),
      edges: [{ ...graph.edges[0], source: "p:0", target: "p:5000" }],
    };
    expect(filterGraph(many, []).nodes).toHaveLength(500);
    const limited = filterGraph(many, [], 5000);
    expect(limited.nodes).toHaveLength(5000);
    expect(limited.edges).toHaveLength(0);
    expect(limited.truncated).toBe(true);
    expect(filterGraph(many, ["Person"], 5000).nodes).toHaveLength(0);
    expect(many.nodes).toHaveLength(5001);
  });
  it("anchors relationship counts on straight, curved and self-loop links", () => {
    const start = { x: 0, y: 0 },
      end = { x: 8, y: 0 };
    expect(linkMidpoint(start, end)).toEqual({ x: 4, y: 0 });
    expect(linkMidpoint(start, end, [4, 8])).toEqual({ x: 4, y: 4 });
    expect(linkMidpoint(start, start, [8, 8, -8, 8])).toEqual({ x: 0, y: 6 });
  });
});
