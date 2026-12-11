import type { Entity, ExpansionPattern, Mapping } from "./types";
import { compareExact, exactDecimal } from "./value-presentation";
export interface PropertyRule {
  field: string;
  operator: "equals" | "contains" | "greater" | "less" | "null";
  value: string;
}
/** Decimal and integer comparisons stay exact across the JavaScript boundary. These filters affect loaded records only. */
export function matchesProperty(record: Entity, rule: PropertyRule): boolean {
  const value = record.properties[rule.field];
  if (rule.operator === "null") return value === null;
  if (value === undefined || value === null) return false;
  if (rule.operator === "equals") {
    if (typeof value !== "number") return String(value) === rule.value;
    // Numbers match by value, as the Records filter does; strings keep exact text.
    const a = exactDecimal(String(value)),
      b = exactDecimal(rule.value.trim());
    return a && b
      ? compareExact(a, b) === 0
      : !!rule.value.trim() && Number(rule.value) === value;
  }
  if (rule.operator === "contains")
    return String(typeof value === "object" ? JSON.stringify(value) : value)
      .toLocaleLowerCase()
      .includes(rule.value.toLocaleLowerCase());
  let comparison: number;
  const a = typeof value === "boolean" ? null : exactDecimal(String(value)),
    b = exactDecimal(rule.value.trim());
  if (a && b) comparison = compareExact(a, b);
  else {
    const a = Number(value),
      b = Number(rule.value);
    if (
      !Number.isFinite(a) ||
      !Number.isFinite(b) ||
      typeof value === "boolean" ||
      !rule.value.trim()
    )
      return false;
    comparison = a > b ? 1 : a < b ? -1 : 0;
  }
  return rule.operator === "greater" ? comparison > 0 : comparison < 0;
}
export function neighborChoices(mapping: Mapping, entity: Entity) {
  return mapping.edges.flatMap((edge) => [
    ...(edge.sourceType === entity.label
      ? [
          {
            label: edge.label,
            direction: "out" as const,
            target: edge.targetType,
          },
        ]
      : []),
    ...(edge.targetType === entity.label
      ? [
          {
            label: edge.label,
            direction: "in" as const,
            target: edge.sourceType,
          },
        ]
      : []),
  ]);
}
export function neighborPattern(
  entity: Entity,
  choice: {
    label: string;
    direction: ExpansionPattern["edges"][number]["direction"];
    target: string;
  },
  limit: number,
): ExpansionPattern {
  return {
    nodes: [
      { id: "origin", label: entity.label, entityId: entity.id },
      { id: "neighbor", label: choice.target },
    ],
    edges: [
      {
        id: "connection",
        from: "origin",
        to: "neighbor",
        label: choice.label,
        direction: choice.direction,
      },
    ],
    filters: [],
    limit,
  };
}
