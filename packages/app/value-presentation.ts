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

/** An exact decimal: sign, whole digits without leading zeros, fraction without trailing zeros. */
type Exact = { negative: boolean; whole: string; fraction: string };

export function exactDecimal(text: string): Exact | null {
  const match = /^(-?)(\d*)(?:\.(\d*))?$/.exec(text);
  if (!match || !(match[2] || match[3])) return null;
  const whole = match[2].replace(/^0+/, ""),
    fraction = (match[3] ?? "").replace(/0+$/, "");
  return { negative: !!match[1] && !!(whole || fraction), whole, fraction };
}

export function compareExact(a: Exact, b: Exact): number {
  if (a.negative !== b.negative) return a.negative ? -1 : 1;
  const magnitude =
    order(a.whole.length, b.whole.length) ||
    order(a.whole, b.whole) ||
    order(a.fraction, b.fraction);
  return a.negative ? -magnitude : magnitude;
}

type SortKey =
  | { rank: 0; number: number; exact: Exact | null }
  | { rank: 1; lower: string; raw: string }
  | { rank: 2 };

const order = <T>(a: T, b: T) => (a < b ? -1 : a > b ? 1 : 0);

const decimal = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

function sortKey(value: Value | undefined): SortKey {
  if (value === null || value === undefined) return { rank: 2 };
  const text =
    typeof value === "object" ? JSON.stringify(value) : String(value);
  if (
    typeof value === "number" ||
    (typeof value === "string" && decimal.test(value))
  ) {
    const number = Number(text);
    if (Number.isFinite(number))
      return {
        rank: 0,
        number,
        exact: exactDecimal(text),
      };
  }
  return { rank: 1, lower: text.toLocaleLowerCase(), raw: text };
}

/**
 * The total order the Rust `page` op sorts Records by: numbers, then text, then nulls,
 * which stay last in both directions. Numbers compare as floats first, so exact decimals
 * (Int64 and Decimal values travel as strings) only break ties and the order stays total.
 */
export function compareValues(
  a: Value | undefined,
  b: Value | undefined,
  descending = false,
): number {
  const x = sortKey(a),
    y = sortKey(b);
  if (x.rank === 2 || y.rank === 2) return x.rank - y.rank;
  let result = x.rank - y.rank;
  if (x.rank === 0 && y.rank === 0)
    result =
      order(x.number, y.number) ||
      (x.exact && y.exact
        ? compareExact(x.exact, y.exact)
        : order(x.exact === null, y.exact === null));
  else if (x.rank === 1 && y.rank === 1)
    result = order(x.lower, y.lower) || order(x.raw, y.raw);
  return descending ? -result : result;
}

export interface ColumnFilter {
  operator: "equals" | "contains" | "greater" | "less" | "null";
  value: string;
}

/** A column filter box reads `>30`, `<5`, `=Ada`, `null`, or plain text (contains). */
export function parseColumnFilter(text: string): ColumnFilter | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (/^(is\s+)?null$/i.test(trimmed)) return { operator: "null", value: "" };
  const operator = ({ ">": "greater", "<": "less", "=": "equals" } as const)[
    trimmed[0] as ">" | "<" | "="
  ];
  return operator
    ? { operator, value: trimmed.slice(1).trim() }
    : { operator: "contains", value: trimmed };
}

export function formatColumnFilter(filter: ColumnFilter): string {
  if (filter.operator === "null") return "null";
  const prefix = { greater: ">", less: "<", equals: "=", contains: "" };
  return prefix[filter.operator] + filter.value;
}
