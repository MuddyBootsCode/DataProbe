/**
 * The Force layout settles once and then stays put.
 *
 * After the first layout stops, every node is fixed where it landed. Later
 * changes move only the nodes they concern: added nodes start beside the node
 * they came from, released pins drift back towards their neighbours, and a drag
 * moves only the dragged node. User pins live in their own store; the settled
 * store here only records where the layout left everything else.
 */
export type Point = { x: number; y: number };
export type Positions = Record<string, Point>;

export interface LayoutNode {
  id: string;
  x?: number;
  y?: number;
  fx?: number;
  fy?: number;
  vx?: number;
  vy?: number;
  /** Where the centring force pulls a node that is still being laid out. */
  layoutAnchor?: Point;
}
type End = string | { id: string };
export interface LayoutLink {
  source: End;
  target: End;
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const endId = (end: End) => (typeof end === "string" ? end : end.id);
const mean = (points: Point[]): Point => ({
  x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
  y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
});

function neighbours(links: LayoutLink[]) {
  const adjacency = new Map<string, string[]>();
  for (const link of links) {
    const a = endId(link.source),
      b = endId(link.target);
    if (a === b) continue;
    adjacency.set(a, [...(adjacency.get(a) ?? []), b]);
    adjacency.set(b, [...(adjacency.get(b) ?? []), a]);
  }
  return adjacency;
}

/**
 * Start positions for nodes that are not on the stage yet.
 *
 * A node connected to placed nodes starts on a small spiral around their
 * centre, and that centre becomes its anchor. Chains of new nodes are placed
 * outward one step at a time. Nodes with no path to a placed node go in a grid
 * beside the graph, anchored where they start.
 */
export function seedPositions(
  ids: string[],
  links: LayoutLink[],
  placed: Positions,
  spread = 40,
): Record<string, { position: Point; anchor: Point }> {
  const adjacency = neighbours(links),
    seeded: Record<string, { position: Point; anchor: Point }> = {},
    around = new Map<string, number>();
  const known = (id: string) => placed[id] ?? seeded[id]?.position;
  let pending = ids.filter((id) => !placed[id]);
  while (pending.length) {
    const ready: Array<[string, Point]> = [],
      waiting: string[] = [];
    for (const id of pending) {
      const near = (adjacency.get(id) ?? [])
        .map(known)
        .filter((p): p is Point => !!p);
      if (near.length) ready.push([id, mean(near)]);
      else waiting.push(id);
    }
    if (!ready.length) break;
    for (const [id, anchor] of ready) {
      const key = `${Math.round(anchor.x)}:${Math.round(anchor.y)}`,
        k = around.get(key) ?? 0,
        radius = spread * Math.sqrt(k + 1);
      around.set(key, k + 1);
      seeded[id] = {
        anchor,
        position: {
          x: anchor.x + radius * Math.cos(k * GOLDEN_ANGLE),
          y: anchor.y + radius * Math.sin(k * GOLDEN_ANGLE),
        },
      };
    }
    pending = waiting;
  }
  if (pending.length) {
    const all = [
      ...Object.values(placed),
      ...Object.values(seeded).map((seed) => seed.position),
    ];
    const right = all.length ? Math.max(...all.map((p) => p.x)) : 0,
      top = all.length ? Math.min(...all.map((p) => p.y)) : 0,
      columns = Math.ceil(Math.sqrt(pending.length));
    pending.forEach((id, i) => {
      const position = {
        x: right + 2 * spread + (i % columns) * spread,
        y: top + Math.floor(i / columns) * spread,
      };
      seeded[id] = { position, anchor: position };
    });
  }
  return seeded;
}

/**
 * Prepare a new stage for the Force layout. Nodes the layout already settled
 * stay fixed where they are, nodes still mid-layout keep their place, and new
 * nodes start beside the nodes they connect to.
 *
 * Returns false when the stage has nodes and none of them was placed before:
 * that is a new graph, which gets the full layout. An empty stage (a filter
 * with no matches) returns true, so the settled positions survive it.
 */
export function arrangeForce(
  nodes: LayoutNode[],
  links: LayoutLink[],
  {
    previous,
    settled,
    pins,
    spread,
  }: {
    previous: Positions;
    settled: Positions;
    pins: Positions;
    spread?: number;
  },
): boolean {
  const placedAt = (id: string) => pins[id] ?? previous[id] ?? settled[id];
  if (nodes.length && !nodes.some((node) => placedAt(node.id))) return false;
  const known: Positions = {},
    fresh: LayoutNode[] = [];
  for (const node of nodes) {
    const at = placedAt(node.id);
    if (!at) {
      fresh.push(node);
      continue;
    }
    known[node.id] = at;
    if (pins[node.id]) continue;
    node.x = at.x;
    node.y = at.y;
    if (settled[node.id]) {
      node.fx = at.x;
      node.fy = at.y;
    } else node.layoutAnchor = { ...at };
  }
  const seeds = seedPositions(
    fresh.map((node) => node.id),
    links,
    known,
    spread,
  );
  for (const node of fresh) {
    const seed = seeds[node.id];
    node.x = seed.position.x;
    node.y = seed.position.y;
    node.layoutAnchor = seed.anchor;
  }
  return true;
}

/** Fix every node that is not a user pin where the layout left it, and return those positions for the settled store. */
export function settle(nodes: LayoutNode[], pins: Positions): Positions {
  const settled: Positions = {};
  for (const node of nodes) {
    if (pins[node.id] || node.x === undefined || node.y === undefined) continue;
    node.fx = node.x;
    node.fy = node.y;
    delete node.layoutAnchor;
    settled[node.id] = { x: node.x, y: node.y };
  }
  return settled;
}

/** Free the given nodes for a short local layout, each anchored at the centre of its placed neighbours. */
export function release(
  nodes: LayoutNode[],
  ids: string[],
  links: LayoutLink[],
) {
  const byId = new Map(nodes.map((node) => [node.id, node])),
    adjacency = neighbours(links),
    freed = new Set(ids);
  for (const id of ids) {
    const node = byId.get(id);
    if (!node) continue;
    node.fx = undefined;
    node.fy = undefined;
    const near = (adjacency.get(id) ?? [])
      .filter((other) => !freed.has(other))
      .map((other) => byId.get(other))
      .filter(
        (other): other is LayoutNode & Point =>
          other?.x !== undefined && other.y !== undefined,
      );
    node.layoutAnchor = near.length
      ? mean(near)
      : { x: node.x ?? 0, y: node.y ?? 0 };
  }
}

/**
 * A d3 force that stops every free node while `held()` is true, so dragging
 * one node never moves the others. Register it after the other forces: it
 * clears the velocity they added in the same tick.
 */
export function holdForce<N extends LayoutNode>(held: () => boolean) {
  let nodes: N[] = [];
  const force = () => {
    if (!held()) return;
    for (const node of nodes) {
      node.vx = 0;
      node.vy = 0;
    }
  };
  force.initialize = (next: N[]) => {
    nodes = next;
  };
  return force;
}

/**
 * Move a node out of an expanded group's area. A settled node is freed and
 * anchored at its new place, so collisions can separate it from other nodes
 * pushed to the same spot. A user pin stays fixed at its new place.
 */
export function pushClear(node: LayoutNode, to: Point, pinned: boolean) {
  node.x = to.x;
  node.y = to.y;
  if (node.fx === undefined) return;
  if (pinned) {
    node.fx = to.x;
    node.fy = to.y;
  } else {
    node.fx = undefined;
    node.fy = undefined;
    node.layoutAnchor = { ...to };
  }
}

/**
 * Whether a node type that was already drawn changed size. Types that only
 * appear or disappear (an Expand that brings a new type) do not count.
 */
export function sizesChanged(
  before: Record<string, number>,
  after: Record<string, number>,
) {
  return Object.entries(after).some(
    ([label, size]) => label in before && before[label] !== size,
  );
}
