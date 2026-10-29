import type { ExpansionPattern } from "./types";

/** A tree pattern can remove any branch without leaving orphaned filters. */
export function removeBranch(
  pattern: ExpansionPattern,
  edgeId: string,
): ExpansionPattern {
  const edge = pattern.edges.find((item) => item.id === edgeId);
  if (!edge) return pattern;
  const removed = new Set([edge.to]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const item of pattern.edges) {
      if (removed.has(item.from) && !removed.has(item.to)) {
        removed.add(item.to);
        changed = true;
      }
    }
  }
  const edgeIds = new Set(
    pattern.edges.filter((item) => removed.has(item.to)).map((item) => item.id),
  );
  return {
    ...pattern,
    nodes: pattern.nodes.filter((item) => !removed.has(item.id)),
    edges: pattern.edges.filter((item) => !edgeIds.has(item.id)),
    filters: pattern.filters.filter(
      (item) => !removed.has(item.targetId) && !edgeIds.has(item.targetId),
    ),
  };
}
