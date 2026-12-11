import { expect, it } from "vitest";
import {
  DEFAULT_PATH_SETTINGS,
  pathEndpoints,
  pathRequest,
  routeSummary,
  routeFits,
  routeIds,
  routeOnStage,
  type PathResult,
} from "./path-query";
import type { Entity } from "./types";

const node = (label: string, key: string, table: string): Entity => ({
  id: `${label}:${key}`,
  label,
  key,
  table,
  properties: {},
  source: null,
  target: null,
});
const ada = node("Person", "9007199254740993", "people"),
  bob = node("Person", "2", "people"),
  car = node("Vehicle", "V`1", "vehicles");

it("asks for a bounded search between the two node IDs", () => {
  expect(pathRequest(ada, car, DEFAULT_PATH_SETTINGS)).toEqual({
    from: ada.id,
    to: car.id,
    steps: 4,
    outgoing: false,
    all: false,
  });
  expect(
    pathRequest(bob, ada, { mode: "all", steps: 6, direction: "outgoing" }),
  ).toEqual({ from: bob.id, to: ada.id, steps: 6, outgoing: true, all: true });
  for (const steps of [0, 7, 2.5])
    expect(() =>
      pathRequest(ada, bob, { ...DEFAULT_PATH_SETTINGS, steps }),
    ).toThrow("Choose between 1 and 6 steps");
  expect(() => pathRequest(ada, ada, DEFAULT_PATH_SETTINGS)).toThrow(
    "Choose two different nodes",
  );
});

it("summarises found, capped and missing routes", () => {
  const graph = { nodes: [ada, bob], edges: [], truncated: false };
  const found = (paths: number, more: boolean): PathResult => ({
    graph,
    paths,
    more,
    steps: 1,
    elapsedMs: 12,
  });
  const names = "Ada and Bob";
  expect(routeSummary(found(1, true), DEFAULT_PATH_SETTINGS, names)).toBe(
    "Shortest path of 1 step between Ada and Bob · 12 ms",
  );
  expect(routeSummary(found(4, false), DEFAULT_PATH_SETTINGS, names)).toBe(
    "4 shortest paths of 1 step between Ada and Bob · 12 ms",
  );
  const all = { ...DEFAULT_PATH_SETTINGS, mode: "all" as const };
  expect(routeSummary(found(25, true), all, names)).toBe(
    "25 shortest paths (not all shown) of 1 step between Ada and Bob · 12 ms",
  );
  // A capped search can return one route while others of the same length exist.
  expect(routeSummary(found(1, true), all, names)).toBe(
    "Shortest path (not all shown) of 1 step between Ada and Bob · 12 ms",
  );
  const none: PathResult = {
    graph: { nodes: [], edges: [], truncated: false },
    paths: 0,
    more: false,
    steps: null,
    elapsedMs: 3,
  };
  expect(
    routeSummary(none, { ...DEFAULT_PATH_SETTINGS, steps: 1 }, names),
  ).toBe("No path within 1 step between Ada and Bob");
});

it("draws a route only when all of it fits the canvas limits", () => {
  const edge = { ...node("OWNS", "1", "owns"), source: ada.id, target: car.id };
  const route = { nodes: [ada, car], edges: [edge], truncated: false };
  const shown = { nodes: [ada, bob], edges: [], truncated: false };
  expect(routeFits(shown, route, 3)).toBe(true);
  expect(routeFits(shown, route, 2)).toBe(false);
  expect(routeFits({ ...shown, edges: [edge] }, route, 1)).toBe(false);
  expect(
    routeSummary(
      {
        graph: { ...route, truncated: true },
        paths: 1,
        more: false,
        steps: 1,
        elapsedMs: 5,
      },
      DEFAULT_PATH_SETTINGS,
      "Ada and car",
    ),
  ).toBe(
    "Shortest path of 1 step between Ada and car · 5 ms · some relationships not shown",
  );
});

it("needs exactly two selected nodes", () => {
  const graph = {
    nodes: [ada, bob, car],
    edges: [{ ...node("OWNS", "1", "owns"), source: ada.id, target: car.id }],
    truncated: false,
  };
  expect(pathEndpoints(graph, [ada.id, car.id])).toEqual([ada, car]);
  expect(pathEndpoints(graph, [ada.id])).toBeNull();
  expect(pathEndpoints(graph, [ada.id, bob.id, car.id])).toBeNull();
  expect(pathEndpoints(graph, [ada.id, "OWNS:1"])).toBeNull();
  expect(pathEndpoints(graph, [ada.id, ada.id])).toBeNull();
  expect(routeIds(graph)).toEqual([ada.id, bob.id, car.id, "OWNS:1"]);
});

it("ends a route once Undo removes one of its relationships", () => {
  const edge = { ...node("OWNS", "1", "owns"), source: ada.id, target: car.id };
  const ids = routeIds({ nodes: [ada, car], edges: [edge], truncated: false });
  const stage = { nodes: [ada, bob, car], edges: [edge], truncated: false };
  expect(routeOnStage(stage, ids)).toBe(true);
  // Both endpoints were already on stage, so Undo removes only the relationship.
  expect(routeOnStage({ ...stage, edges: [] }, ids)).toBe(false);
});
