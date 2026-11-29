import { expect, it } from "vitest";
import {
  groupedGraph,
  segmentInRect,
  collapseAdded,
  memberOffset,
  groupRadius,
  positionGroupMembers,
  contextSelection,
} from "./graph-interactions";
const node = (id: string, make: string) => ({
  id,
  label: "Vehicle",
  key: id,
  table: "vehicles",
  source: null,
  target: null,
  properties: { make },
});
const edge = (id: string, source: string, target: string) => ({
  id,
  label: "LINK",
  key: id,
  table: "links",
  source,
  target,
  properties: {},
});
it("projects groups without changing source identities and restores exact expanded relationships", () => {
  const original = {
    nodes: [node("1", "Toyota"), node("2", "Toyota"), node("3", "Ford")],
    edges: [edge("a", "1", "3"), edge("b", "2", "3"), edge("inside", "1", "2")],
    truncated: false,
  };
  const rules = [
    { id: "r", label: "Vehicle", property: "make", value: "Toyota" },
  ];
  const grouped = groupedGraph(original, rules, []);
  expect(grouped.nodes).toHaveLength(2);
  expect(grouped.edges).toHaveLength(1);
  expect(grouped.edges[0].properties.count).toBe(2);
  expect(original.nodes).toHaveLength(3);
  expect(groupedGraph(original, rules, ["r"]).edges).toEqual(original.edges);
  expect(groupedGraph(original, rules, ["r"]).nodes).toHaveLength(4);
});
it("selects crossing relationships and confines expanded members inside the group", () => {
  expect(
    segmentInRect(
      { x: -10, y: 5 },
      { x: 20, y: 5 },
      { left: 0, top: 0, right: 10, bottom: 10 },
    ),
  ).toBe(true);
  expect(
    segmentInRect(
      { x: -10, y: -5 },
      { x: 20, y: -5 },
      { left: 0, top: 0, right: 10, bottom: 10 },
    ),
  ).toBe(false);
  for (let i = 0; i < 100; i++) {
    const p = memberOffset(i, 100);
    expect(Math.hypot(p.x, p.y) + 24).toBeLessThan(groupRadius(100));
  }
});
it("collapse protects records used by other expansions", () => {
  const g = {
    nodes: [node("a", "x"), node("b", "x"), node("c", "x")],
    edges: [edge("ab", "a", "b"), edge("bc", "b", "c")],
    truncated: false,
  };
  expect(
    collapseAdded(g, { nodes: ["b"], edges: ["ab"] }, [
      { nodes: ["c"], edges: ["bc"] },
    ]).nodes,
  ).toHaveLength(3);
});

import { displayLabel } from "./appearance";
it("composes primary and secondary labels without executing text", () => {
  expect(
    displayLabel("{make} {model} · {name|trim|upper}", {
      make: "Toyota",
      model: "Prius",
      name: " zoë ",
    }),
  ).toBe("Toyota Prius · ZOË");
  expect(displayLabel("{absent}", {})).toBe("");
  expect(displayLabel("literal <script>", {})).toBe("literal <script>");
});

import { curveInRect } from "./graph-interactions";
it("box selection follows curved rather than straight links", () => {
  expect(
    curveInRect({ x: 0, y: 0 }, { x: 100, y: 0 }, [50, 100], {
      left: 45,
      right: 55,
      top: 45,
      bottom: 55,
    }),
  ).toBe(true);
  expect(
    segmentInRect(
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { left: 45, right: 55, top: 45, bottom: 55 },
    ),
  ).toBe(false);
});

it("keeps expanded members inside after drag release restores only the group's saved pin", () => {
  const members = Array.from({ length: 4 }, (_, i) => ({
    ...node(`child-${i}`, "Toyota"),
    x: 0,
    y: 0,
    fx: undefined as number | undefined,
    fy: undefined as number | undefined,
  }));
  const group = {
    ...node("group", "Toyota"),
    x: 0,
    y: 0,
    fx: undefined as number | undefined,
    fy: undefined as number | undefined,
    group: { id: "rule", members: members.map((n) => n.id), expanded: true },
  };
  const other = { ...node("other", "Ford"), x: 900, y: 800, fx: 900, fy: 800 };
  const nodes = [group, ...members, other];
  for (const [x, y] of [
    [350, -200],
    [-150, 400],
    [0, 0],
  ]) {
    Object.assign(group, { x, y });
    positionGroupMembers(nodes);
    // Releasing the drag restores the manual parent pin, clearing child anchors.
    for (const child of members)
      Object.assign(child, { fx: undefined, fy: undefined });
    Object.assign(group, { fx: x, fy: y });
    positionGroupMembers(nodes);
    for (const child of members) {
      expect(Math.hypot(child.x - x, child.y - y) + 24).toBeLessThan(
        groupRadius(4),
      );
      expect(child.fx).toBe(child.x);
      expect(child.fy).toBe(child.y);
    }
  }
  expect(other).toMatchObject({ x: 900, y: 800, fx: 900, fy: 800 });
  expect(members[0].properties).toEqual({ make: "Toyota" });
});

it("follows a moving unpinned group and leaves collapsed members alone", () => {
  const child = {
    ...node("child", "Toyota"),
    x: 1000,
    y: 1000,
    fx: undefined as number | undefined,
    fy: undefined as number | undefined,
  };
  const group = {
    ...node("group", "Toyota"),
    x: 0,
    y: 0,
    group: { id: "rule", members: [child.id], expanded: true },
  };
  for (let tick = 0; tick < 50; tick++) {
    group.x += 12;
    group.y -= 8;
    child.fx = child.fy = undefined;
    child.x += 500;
    child.y += 500;
    positionGroupMembers([group, child]);
    expect(Math.hypot(child.x - group.x, child.y - group.y) + 24).toBeLessThan(
      groupRadius(1),
    );
    expect(child.fx).toBe(child.x);
  }
  group.group.expanded = false;
  const last = { ...child };
  group.x += 1000;
  positionGroupMembers([group, child]);
  expect(child).toEqual(last);
});
it("keeps the selection when the right-clicked node is part of it", () => {
  const selected = ["a", "b", "rel-ab"];
  expect(contextSelection(["a"], selected)).toBe(selected);
  expect(contextSelection(["c"], selected)).toEqual(["c"]);
  // A group counts as selected only when all its members are.
  expect(contextSelection(["a", "b"], selected)).toBe(selected);
  expect(contextSelection(["a", "c"], selected)).toEqual(["a", "c"]);
  expect(contextSelection(["a"], [])).toEqual(["a"]);
});
