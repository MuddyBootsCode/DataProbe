import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { schemaLayouts, layoutPositions, graphScope } from "./layouts";
import { schemaGraph } from "./schema-graph";
import { icons, iconFor } from "./appearance";
import type { Source } from "./types";

const source: Source = {
  sourceId: "s",
  sessionId: "session",
  name: "schema",
  path: "/source",
  tables: [
    {
      name: "people",
      path: "/source/people.lance",
      version: 1,
      rows: 1200,
      fields: [],
    },
    {
      name: "projects",
      path: "/source/projects.lance",
      version: 1,
      rows: 0,
      fields: [],
    },
    {
      name: "knows",
      path: "/source/knows.lance",
      version: 1,
      rows: 3500,
      fields: [],
    },
    {
      name: "works",
      path: "/source/works.lance",
      version: 1,
      rows: 27,
      fields: [],
    },
  ],
  diagnostic: null,
  workspace: { revision: 0, mapping: null, appearance: {} },
  mapping: {
    version: 1,
    nodes: [
      { label: "Person", table: "people", key: "id", display: "name" },
      { label: "Project", table: "projects", key: "id", display: "name" },
    ],
    edges: [
      {
        label: "KNOWS",
        table: "knows",
        key: "edge_id",
        source: "src",
        target: "dst",
        sourceType: "person",
        targetType: "Person",
      },
      {
        label: "WORKS_ON",
        table: "works",
        key: "edge_id",
        source: "src",
        target: "dst",
        sourceType: "Person",
        targetType: "Project",
      },
    ],
  },
};

describe("schema canvas and layout contracts", () => {
  const graph = schemaGraph(source);
  it("isolates local drag positions by project, view and dataset version", () => {
    const first = {
      ...source,
      project: { id: "one", name: "First", path: source.path },
    };
    const second = { ...first, project: { ...first.project, id: "two" } };
    expect(graphScope(first, true)).not.toBe(graphScope(second, true));
    expect(graphScope(first, true)).not.toBe(graphScope(first, false));
    expect(graphScope(first, true)).not.toBe(
      graphScope(
        { ...first, tables: first.tables.map((t) => ({ ...t, version: 2 })) },
        true,
      ),
    );
  });
  it("uses mapped types and directed relationships as a graph, including self loops", () => {
    expect(graph.nodes).toHaveLength(2);
    expect(graph.edges).toHaveLength(2);
    expect(graph.edges[0].source).toBe(graph.edges[0].target);
    expect(graph.edges[1].target).toBe(graph.nodes[1].id);
    expect(graph.nodes[0].label).toBe("Person");
    expect(graph.nodes.map((node) => node.schemaCount)).toEqual([1200, 0]);
    expect(graph.edges.map((edge) => edge.schemaCount)).toEqual([3500, 27]);
  });
  it("places every node with finite coordinates despite cycles and keeps topology intact", () => {
    for (const layout of schemaLayouts) {
      const positions = layoutPositions(graph, layout);
      expect(Object.keys(positions)).toHaveLength(
        layout === "force" ? 0 : graph.nodes.length,
      );
      for (const position of Object.values(positions)) {
        expect(Number.isFinite(position.x) && Number.isFinite(position.y)).toBe(
          true,
        );
      }
    }
    expect(graph.edges).toHaveLength(2);
    expect(
      layoutPositions({ nodes: [], edges: [], truncated: false }, "chord"),
    ).toEqual({});
  });
  it("keeps the full Free catalog aligned with backend validation and preserves legacy icons", () => {
    const names = JSON.parse(
      readFileSync(
        new URL(
          "../../crates/dataprobe-core/src/free-icons.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    expect(Object.keys(icons).sort()).toEqual(names);
    expect(names.length).toBeGreaterThan(1000);
    expect(iconFor("solid:dragon").iconName).toBe("dragon");
    expect(iconFor("person").iconName).toBe("user");
    expect(iconFor("solid:person").iconName).toBe("person");
  });
});
