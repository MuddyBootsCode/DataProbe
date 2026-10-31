import { it, expect } from "vitest";
import {
  matchesProperty,
  neighborChoices,
  neighborPattern,
} from "./exploration";
it("compares loaded wide integers exactly and distinguishes missing from null", () => {
  const n: any = { properties: { id: "9007199254740993", note: null } };
  expect(
    matchesProperty(n, {
      field: "id",
      operator: "greater",
      value: "9007199254740992",
    }),
  ).toBe(true);
  expect(
    matchesProperty(n, {
      field: "id",
      operator: "less",
      value: "9007199254740994",
    }),
  ).toBe(true);
  expect(
    matchesProperty(n, { field: "absent", operator: "null", value: "" }),
  ).toBe(false);
  expect(
    matchesProperty(n, { field: "note", operator: "null", value: "" }),
  ).toBe(true);
});
it("builds schema-valid neighbor choices with an exact identity anchor", () => {
  const mapping: any = {
    nodes: [],
    edges: [{ label: "MEMBER", sourceType: "Person", targetType: "Team" }],
  };
  const n: any = {
    id: '["source","person","9007199254740993"]',
    label: "Person",
  };
  const choices = neighborChoices(mapping, n);
  expect(choices[0].direction).toBe("out");
  expect(neighborPattern(n, choices[0], 20).nodes[0].entityId).toBe(n.id);
  expect(neighborChoices(mapping, { ...n, label: "Other" })).toEqual([]);
});
