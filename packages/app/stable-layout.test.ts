import { describe, it, expect } from "vitest";
import {
  arrangeForce,
  holdForce,
  pushClear,
  release,
  seedPositions,
  settle,
  sizesChanged,
  type LayoutNode,
} from "./stable-layout";

const distance = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);

describe("seedPositions", () => {
  it("starts a new node beside the placed node it connects to", () => {
    const seeds = seedPositions(
      ["b"],
      [{ source: "a", target: "b" }],
      { a: { x: 100, y: -50 } },
      40,
    );
    expect(seeds.b.anchor).toEqual({ x: 100, y: -50 });
    expect(distance(seeds.b.position, { x: 100, y: -50 })).toBeCloseTo(40);
  });

  it("anchors a node at the centre of all its placed neighbours", () => {
    const seeds = seedPositions(
      ["c"],
      [
        { source: "a", target: "c" },
        { source: { id: "c" }, target: { id: "b" } },
      ],
      { a: { x: 0, y: 0 }, b: { x: 200, y: 100 } },
    );
    expect(seeds.c.anchor).toEqual({ x: 100, y: 50 });
  });

  it("spreads siblings around their origin instead of stacking them", () => {
    const seeds = seedPositions(
      ["b", "c", "d"],
      ["b", "c", "d"].map((id) => ({ source: "a", target: id })),
      { a: { x: 0, y: 0 } },
    );
    const points = ["b", "c", "d"].map((id) => seeds[id].position);
    expect(distance(points[0], points[1])).toBeGreaterThan(10);
    expect(distance(points[1], points[2])).toBeGreaterThan(10);
    expect(distance(points[0], points[2])).toBeGreaterThan(10);
  });

  it("follows chains of new nodes outward from the placed graph", () => {
    const seeds = seedPositions(
      ["c", "b"],
      [
        { source: "a", target: "b" },
        { source: "b", target: "c" },
      ],
      { a: { x: 0, y: 0 } },
      40,
    );
    expect(seeds.c.anchor).toEqual(seeds.b.position);
  });

  it("puts unconnected new nodes beside the graph, not inside it", () => {
    const seeds = seedPositions(["z"], [], {
      a: { x: -100, y: 0 },
      b: { x: 100, y: 20 },
    });
    expect(seeds.z.position.x).toBeGreaterThan(100);
    expect(seeds.z.anchor).toEqual(seeds.z.position);
  });

  it("ignores self-loops and nodes that are already placed", () => {
    const seeds = seedPositions(["a", "b"], [{ source: "b", target: "b" }], {
      a: { x: 0, y: 0 },
    });
    expect(seeds.a).toBeUndefined();
    expect(seeds.b.position.x).toBeGreaterThan(0);
  });
});

describe("arrangeForce", () => {
  it("asks for the full layout when nothing on the stage was placed before", () => {
    const nodes: LayoutNode[] = [{ id: "a" }, { id: "b" }];
    expect(
      arrangeForce(nodes, [], {
        previous: { x: { x: 1, y: 1 } },
        settled: {},
        pins: {},
      }),
    ).toBe(false);
    expect(nodes[0].fx).toBeUndefined();
    expect(nodes[0].layoutAnchor).toBeUndefined();
  });

  it("keeps the settled positions through an empty stage", () => {
    expect(arrangeForce([], [], { previous: {}, settled: {}, pins: {} })).toBe(
      true,
    );
  });

  it("keeps settled nodes fixed and lays out only the added ones", () => {
    const nodes: LayoutNode[] = [{ id: "a" }, { id: "b" }, { id: "new" }];
    const kept = arrangeForce(nodes, [{ source: "a", target: "new" }], {
      previous: { a: { x: 10, y: 20 }, b: { x: 50, y: 60 } },
      settled: { a: { x: 10, y: 20 }, b: { x: 50, y: 60 } },
      pins: {},
    });
    expect(kept).toBe(true);
    expect(nodes[0]).toMatchObject({ x: 10, y: 20, fx: 10, fy: 20 });
    expect(nodes[1]).toMatchObject({ fx: 50, fy: 60 });
    expect(nodes[2].fx).toBeUndefined();
    expect(nodes[2].layoutAnchor).toEqual({ x: 10, y: 20 });
  });

  it("keeps the current position of a settled node over its stored one", () => {
    const nodes: LayoutNode[] = [{ id: "a" }];
    arrangeForce(nodes, [], {
      previous: { a: { x: 5, y: 5 } },
      settled: { a: { x: 0, y: 0 } },
      pins: {},
    });
    expect(nodes[0]).toMatchObject({ fx: 5, fy: 5 });
  });

  it("restores settled positions when the stage comes back from another layout", () => {
    const nodes: LayoutNode[] = [{ id: "a" }];
    expect(
      arrangeForce(nodes, [], {
        previous: {},
        settled: { a: { x: 7, y: 8 } },
        pins: {},
      }),
    ).toBe(true);
    expect(nodes[0]).toMatchObject({ fx: 7, fy: 8 });
  });

  it("leaves nodes that are still being laid out free where they are", () => {
    const nodes: LayoutNode[] = [{ id: "a" }, { id: "moving" }];
    arrangeForce(nodes, [], {
      previous: { a: { x: 0, y: 0 }, moving: { x: 30, y: 40 } },
      settled: { a: { x: 0, y: 0 } },
      pins: {},
    });
    expect(nodes[1]).toMatchObject({ x: 30, y: 40 });
    expect(nodes[1].fx).toBeUndefined();
    expect(nodes[1].layoutAnchor).toEqual({ x: 30, y: 40 });
  });

  it("does not touch user pins, which graphData already fixed", () => {
    const nodes: LayoutNode[] = [{ id: "p", x: 1, y: 2, fx: 1, fy: 2 }];
    arrangeForce(nodes, [], {
      previous: { p: { x: 9, y: 9 } },
      settled: { p: { x: 9, y: 9 } },
      pins: { p: { x: 1, y: 2 } },
    });
    expect(nodes[0]).toMatchObject({ x: 1, y: 2, fx: 1, fy: 2 });
    expect(nodes[0].layoutAnchor).toBeUndefined();
  });

  it("seeds new nodes next to a user pin they connect to", () => {
    const nodes: LayoutNode[] = [
      { id: "p", x: 300, y: 0, fx: 300, fy: 0 },
      { id: "new" },
    ];
    arrangeForce(nodes, [{ source: "p", target: "new" }], {
      previous: {},
      settled: {},
      pins: { p: { x: 300, y: 0 } },
    });
    expect(nodes[1].layoutAnchor).toEqual({ x: 300, y: 0 });
  });
});

describe("settle", () => {
  it("fixes layout positions without turning them into user pins", () => {
    const nodes: LayoutNode[] = [
      { id: "a", x: 1, y: 2, layoutAnchor: { x: 0, y: 0 } },
      { id: "pinned", x: 3, y: 4, fx: 3, fy: 4 },
      { id: "unplaced" },
    ];
    const settled = settle(nodes, { pinned: { x: 3, y: 4 } });
    expect(settled).toEqual({ a: { x: 1, y: 2 } });
    expect(nodes[0]).toMatchObject({ fx: 1, fy: 2 });
    expect(nodes[0].layoutAnchor).toBeUndefined();
  });
});

describe("release", () => {
  it("frees the node and anchors it among its fixed neighbours", () => {
    const nodes: LayoutNode[] = [
      { id: "a", x: 0, y: 0, fx: 0, fy: 0 },
      { id: "b", x: 100, y: 0, fx: 100, fy: 0 },
      { id: "p", x: 500, y: 500, fx: 500, fy: 500 },
    ];
    release(
      nodes,
      ["p"],
      [
        { source: { id: "a" }, target: { id: "p" } },
        { source: { id: "p" }, target: { id: "b" } },
      ],
    );
    expect(nodes[2].fx).toBeUndefined();
    expect(nodes[2].layoutAnchor).toEqual({ x: 50, y: 0 });
    expect(nodes[0].fx).toBe(0);
  });

  it("anchors an isolated node where it already is", () => {
    const nodes: LayoutNode[] = [{ id: "p", x: 5, y: 6, fx: 5, fy: 6 }];
    release(nodes, ["p"], []);
    expect(nodes[0].layoutAnchor).toEqual({ x: 5, y: 6 });
  });
});

describe("holdForce", () => {
  it("stops free nodes only while held", () => {
    let held = false;
    const nodes: LayoutNode[] = [{ id: "a", vx: 3, vy: -2 }];
    const force = holdForce(() => held);
    force.initialize(nodes);
    force();
    expect(nodes[0]).toMatchObject({ vx: 3, vy: -2 });
    held = true;
    force();
    expect(nodes[0]).toMatchObject({ vx: 0, vy: 0 });
  });
});

describe("sizesChanged", () => {
  it("reports a size change of a type already drawn", () => {
    expect(sizesChanged({ Person: 12 }, { Person: 18 })).toBe(true);
  });

  it("ignores types that only appear or disappear", () => {
    expect(sizesChanged({ Person: 12 }, { Person: 12, Vehicle: 20 })).toBe(
      false,
    );
    expect(sizesChanged({ Person: 12, Vehicle: 20 }, { Person: 12 })).toBe(
      false,
    );
  });
});

describe("pushClear", () => {
  it("frees settled nodes pushed to the same spot so they can separate", () => {
    const a: LayoutNode = { id: "a", x: 50, y: 0, fx: 50, fy: 0 },
      b: LayoutNode = { id: "b", x: 100, y: 0, fx: 100, fy: 0 };
    pushClear(a, { x: 146, y: 0 }, false);
    pushClear(b, { x: 146, y: 0 }, false);
    for (const node of [a, b]) {
      expect(node).toMatchObject({ x: 146, y: 0 });
      expect(node.fx).toBeUndefined();
      expect(node.layoutAnchor).toEqual({ x: 146, y: 0 });
    }
  });

  it("keeps a user pin fixed at its new place", () => {
    const pin: LayoutNode = { id: "p", x: 10, y: 0, fx: 10, fy: 0 };
    pushClear(pin, { x: 146, y: 0 }, true);
    expect(pin).toMatchObject({ fx: 146, fy: 0 });
  });

  it("only moves a node that is already free", () => {
    const free: LayoutNode = { id: "f", x: 10, y: 0 };
    pushClear(free, { x: 146, y: 0 }, false);
    expect(free).toMatchObject({ x: 146, y: 0 });
    expect(free.fx).toBeUndefined();
    expect(free.layoutAnchor).toBeUndefined();
  });
});
