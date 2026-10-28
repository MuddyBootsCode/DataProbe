import { describe, it, expect } from "vitest";
import { graphData, filterGraph } from "./graph-data";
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
});
