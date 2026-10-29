import { describe, expect, it } from "vitest";
import { removeBranch } from "./advanced-expand-model";
import type { ExpansionPattern } from "./types";

describe("Advanced Expand branch edits", () => {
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
});
