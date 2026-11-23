import type { Source, Value } from "./types";
import { entityName } from "./appearance";

export interface ValueEntry {
  path: (string | number)[];
  value: Value;
}

/** Flatten objects without disclosure trees; keep simple lists together and bound the preview. */
export function valueEntries(value: Value, limit: number) {
  const pending: ValueEntry[] = [{ path: [], value }],
    entries: ValueEntry[] = [];
  while (pending.length && entries.length < limit) {
    const current = pending.pop()!,
      item = current.value;
    if (
      item === null ||
      typeof item !== "object" ||
      (Array.isArray(item) &&
        item.every((part) => part === null || typeof part !== "object")) ||
      Object.keys(item).length === 0
    ) {
      entries.push(current);
    } else {
      const children = Array.isArray(item)
        ? item.slice(0, limit + 1).map((value, index) => ({
            path: [...current.path, index],
            value,
          }))
        : Object.entries(item)
            .slice(0, limit + 1)
            .map(([key, value]) => ({
              path: [...current.path, key],
              value,
            }));
      for (let i = children.length - 1; i >= 0; i--) pending.push(children[i]);
    }
  }
  return { entries, more: pending.length > 0 };
}

/** Bracket notation distinguishes literal dotted keys and array indexes from nested fields. */
export function valuePath(path: (string | number)[]): string {
  return path
    .map((part, index) =>
      typeof part === "number"
        ? `[${part}]`
        : /^[A-Za-z_$][\w$]*$/.test(part)
          ? `${index ? "." : ""}${part}`
          : `[${JSON.stringify(part)}]`,
    )
    .join("");
}

function record(value: Value | undefined): Record<string, Value> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value
    : null;
}

/** Only typed Path result columns receive this summary; ordinary user objects stay ordinary data. */
export function pathSummary(value: Value, source: Source): string | null {
  const path = record(value);
  if (!Array.isArray(path?.nodes) || !Array.isArray(path.relationships))
    return null;
  const nodes = path.nodes,
    relationships = path.relationships,
    parts: string[] = [];
  if (!nodes.length) return "Empty path";
  // Nodes and relationship endpoints carry only type and properties, so match them by mapped key.
  const identity = (value: Value | undefined) => {
    const node = record(value);
    if (!node) return undefined;
    const properties = record(node.properties) ?? {},
      key = source.mapping?.nodes.find((type) => type.label === node.type)?.key;
    return JSON.stringify([node.type, key ? properties[key] : properties]);
  };
  for (let i = 0; i < Math.min(nodes.length, 6); i++) {
    if (i) {
      // Undirected patterns walk relationships either way; the arrow follows the stored direction.
      const relationship = record(relationships[i - 1]),
        type = String(relationship?.type ?? "relationship"),
        start = identity(relationship?.source),
        end = identity(relationship?.target),
        previous = identity(nodes[i - 1]),
        current = identity(nodes[i]);
      parts.push(
        start === previous && end === current
          ? `—${type}→`
          : start === current && end === previous
            ? `←${type}—`
            : `— ${type} —`,
      );
    }
    const node = record(nodes[i]),
      label = String(node?.type ?? "Node"),
      properties = record(node?.properties) ?? {};
    const mapping = source.mapping?.nodes.find((type) => type.label === label);
    parts.push(
      entityName(
        { label, properties, key: properties[mapping?.key ?? ""] ?? "" },
        source,
      ).trim(),
    );
  }
  if (nodes.length > 6) parts.push("— …");
  return parts.join(" ");
}
