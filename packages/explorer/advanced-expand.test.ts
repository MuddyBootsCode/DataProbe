import { describe, expect, it } from "vitest";
import {
  clearAnchor,
  patternPositions,
  patternKeyAction,
  removableEdge,
  removeBranch,
  selectedPreviewGraph,
} from "./advanced-expand-model";
import type { ExpansionPattern, Graph } from "./types";

describe("Query Builder branch edits", () => {
  it("clears the starting anchor so the type matches every node", () => {
    const pattern: ExpansionPattern = {
      nodes: [
        { id: "n0", label: "Person", entityId: "person:2" },
        { id: "n1", label: "Paper", entityId: "paper:1" },
      ],
      edges: [],
      filters: [],
      limit: 50,
    };
    const result = clearAnchor(pattern, "n0");
    expect(result.nodes[0].entityId).toBeUndefined();
    expect(result.nodes[1].entityId).toBe("paper:1");
    expect(pattern.nodes[0].entityId).toBe("person:2");
  });
  it("finds the relationship a node or chip removes, never the start or a pinned one", () => {
    const pattern: ExpansionPattern = {
      nodes: ["n0", "n1", "n2"].map((id) => ({ id, label: "Person" })),
      edges: [
        {
          id: "e0",
          from: "n0",
          to: "n1",
          label: "KNOWS",
          direction: "out",
          entityId: "knows:1",
        },
        { id: "e1", from: "n1", to: "n2", label: "KNOWS", direction: "out" },
      ],
      filters: [],
      limit: 50,
    };
    expect(removableEdge(pattern, "n2")?.id).toBe("e1");
    expect(removableEdge(pattern, "e1")?.id).toBe("e1");
    expect(removableEdge(pattern, "n0")).toBeUndefined();
    expect(removableEdge(pattern, "n1")).toBeUndefined();
    expect(removableEdge(pattern, "e0")).toBeUndefined();
  });
  it("maps arrow and keypad navigation without capturing unrelated keys", () => {
    expect(patternKeyAction("ArrowLeft")).toBe("left");
    expect(patternKeyAction("Numpad6")).toBe("right");
    expect(patternKeyAction("Numpad8")).toBe("up");
    expect(patternKeyAction("Numpad2")).toBe("down");
    expect(patternKeyAction("NumpadAdd")).toBe("in");
    expect(patternKeyAction("NumpadSubtract")).toBe("out");
    expect(patternKeyAction("Numpad5")).toBe("fit");
    expect(patternKeyAction("KeyA")).toBeNull();
  });
  it("removes a branch and descendants while preserving its sibling and anchor", () => {
    const pattern: ExpansionPattern = {
      nodes: [
        { id: "n0", label: "Person", entityId: "exact-person" },
        { id: "n1", label: "Project" },
        { id: "n2", label: "Paper" },
        { id: "n3", label: "Person" },
      ],
      edges: [
        { id: "e0", from: "n0", to: "n1", label: "WORKS_ON", direction: "out" },
        {
          id: "e1",
          from: "n1",
          to: "n2",
          label: "PUBLISHED",
          direction: "out",
        },
        { id: "e2", from: "n0", to: "n3", label: "KNOWS", direction: "any" },
      ],
      filters: [
        {
          targetId: "n0",
          property: "id",
          operator: "eq",
          value: { type: "integer", value: "9007199254740993" },
        },
        {
          targetId: "e1",
          property: "year",
          operator: "gte",
          value: { type: "integer", value: "2024" },
        },
        {
          targetId: "n3",
          property: "name",
          operator: "eq",
          value: { type: "string", value: "Ada" },
        },
      ],
      limit: 50,
    };
    const result = removeBranch(pattern, "e0");
    expect(result.nodes.map((node) => node.id)).toEqual(["n0", "n3"]);
    expect(result.edges.map((edge) => edge.id)).toEqual(["e2"]);
    expect(result.filters.map((filter) => filter.targetId)).toEqual([
      "n0",
      "n3",
    ]);
    expect(pattern.nodes).toHaveLength(4);
  });
  it("lays out a multi-hop branch from left to right and stages complete selected relationships", () => {
    const pattern: ExpansionPattern = {
      nodes: ["n0", "n1", "n2", "n3"].map((id) => ({ id, label: "Person" })),
      edges: [
        { id: "e0", from: "n0", to: "n1", label: "KNOWS", direction: "out" },
        { id: "e1", from: "n1", to: "n2", label: "KNOWS", direction: "out" },
        { id: "e2", from: "n0", to: "n3", label: "KNOWS", direction: "out" },
      ],
      filters: [],
      limit: 50,
    };
    const positions = patternPositions(pattern);
    expect(positions.n0.x).toBeLessThan(positions.n1.x);
    expect(positions.n1.x).toBeLessThan(positions.n2.x);
    expect(positions.n0.y).toBeGreaterThan(positions.n2.y);
    expect(positions.n0.y).toBeLessThan(positions.n3.y);
    const nodes = pattern.nodes.map(({ id, label }) => ({
      id,
      label,
      table: "",
      key: id,
      properties: {},
      source: null,
      target: null,
    }));
    const edge = {
      id: "e1",
      label: "KNOWS",
      table: "",
      key: "e1",
      properties: {},
      source: "n1",
      target: "n2",
    };
    const graph: Graph = { nodes, edges: [edge], truncated: true };
    expect(selectedPreviewGraph(graph, edge)).toEqual({
      nodes: [nodes[1], nodes[2]],
      edges: [edge],
      truncated: false,
    });
    expect(selectedPreviewGraph(graph, nodes[0])).toEqual({
      nodes: [nodes[0]],
      edges: [],
      truncated: false,
    });
  });
});
