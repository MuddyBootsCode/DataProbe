import type { Mapping, Table } from "./types";

export interface QuerySuggestion {
  label: string;
  type: "keyword" | "type" | "property" | "variable";
  detail?: string;
  boost?: number;
}

export interface QueryCompletion {
  from: number;
  options: QuerySuggestion[];
}

const keywords = [
  "MATCH",
  "WHERE",
  "RETURN",
  "LIMIT",
  "ORDER BY",
  "AND",
  "OR",
  "WITH",
  "AS",
  "SKIP",
];

/** The legacy Cypher highlighter has no parse tree, so scan only to the caret. */
function inLiteralOrComment(text: string): boolean {
  let state: "code" | "single" | "double" | "line" | "block" = "code";
  for (let i = 0; i < text.length; i++) {
    const char = text[i],
      next = text[i + 1];
    if (state === "line") {
      if (char === "\n") state = "code";
    } else if (state === "block") {
      if (char === "*" && next === "/") {
        state = "code";
        i++;
      }
    } else if (state === "single" || state === "double") {
      if (char === "\\") i++;
      else if (char === (state === "single" ? "'" : '"')) state = "code";
    } else if (char === "'" || char === '"') {
      state = char === "'" ? "single" : "double";
    } else if (char === "/" && next === "/") {
      state = "line";
      i++;
    } else if (char === "/" && next === "*") {
      state = "block";
      i++;
    }
  }
  return state !== "code";
}

/** Infer a variable's type from explicit labels and single mapped relationship hops. */
function bindings(text: string, mapping: Mapping): Map<string, string> {
  const result = new Map<string, string>();
  for (const hit of text.matchAll(
    /\(\s*([A-Za-z_]\w*)\s*:\s*([A-Za-z_]\w*)/g,
  )) {
    const mapped = mapping.nodes.find(
      (node) => node.label.toLowerCase() === hit[2].toLowerCase(),
    );
    if (mapped) result.set(hit[1].toLowerCase(), mapped.label);
  }
  for (const hit of text.matchAll(
    /\(\s*([A-Za-z_]\w*)\s*\)\s*(<-|-)\s*\[\s*(?:([A-Za-z_]\w*)\s*)?:\s*([A-Za-z_]\w*)\s*\]\s*(->|-)\s*\(\s*([A-Za-z_]\w*)\s*\)/g,
  )) {
    const edge = mapping.edges.find(
      (candidate) => candidate.label.toLowerCase() === hit[4].toLowerCase(),
    );
    if (!edge) continue;
    if (hit[3]) result.set(hit[3].toLowerCase(), edge.label);
    if (hit[2] === "-" && hit[5] === "->") {
      result.set(hit[1].toLowerCase(), edge.sourceType);
      result.set(hit[6].toLowerCase(), edge.targetType);
    } else if (hit[2] === "<-" && hit[5] === "-") {
      result.set(hit[1].toLowerCase(), edge.targetType);
      result.set(hit[6].toLowerCase(), edge.sourceType);
    }
  }
  for (const hit of text.matchAll(
    /\bWITH\s+([A-Za-z_]\w*)\s+AS\s+([A-Za-z_]\w*)/gi,
  )) {
    const label = result.get(hit[1].toLowerCase());
    if (label) result.set(hit[2].toLowerCase(), label);
  }
  return result;
}

/** Offer schema names in their syntactic position without querying source data. */
export function schemaCompletions(
  text: string,
  position: number,
  mapping: Mapping | null,
  tables: Table[],
  explicit = false,
): QueryCompletion | null {
  const before = text.slice(0, position);
  if (inLiteralOrComment(before)) return null;
  const word = /[A-Za-z_]\w*$/.exec(before);
  const from = word ? position - word[0].length : position;
  const stem = before.slice(0, from);
  const typed = word?.[0].toLowerCase() ?? "";
  const filter = (items: QuerySuggestion[]) =>
    items.filter((item) => item.label.toLowerCase().startsWith(typed));
  if (!word && !explicit && !/[.:]$/.test(stem)) return null;
  if (/\[[^\[\]]*:\s*$/.test(stem))
    return {
      from,
      options: filter(
        (mapping?.edges ?? []).map((edge) => ({
          label: edge.label,
          type: "type",
          detail: `${edge.sourceType} → ${edge.targetType}`,
        })),
      ),
    };
  if (/\([^()]*:\s*$/.test(stem))
    return {
      from,
      options: filter(
        (mapping?.nodes ?? []).map((node) => ({
          label: node.label,
          type: "type",
          detail: "Node type",
        })),
      ),
    };
  const access = /([A-Za-z_]\w*)\.\s*$/.exec(stem);
  if (access) {
    const bound = mapping
      ? bindings(before, mapping)
      : new Map<string, string>();
    const type = bound.get(access[1].toLowerCase());
    const choices = [
      ...(mapping?.nodes ?? []),
      ...(mapping?.edges ?? []),
    ].filter((candidate) => !type || candidate.label === type);
    const properties = new Map<string, Set<string>>();
    for (const candidate of choices) {
      const table = tables.find((entry) => entry.name === candidate.table);
      for (const field of table?.fields ?? []) {
        if (!/^[A-Za-z_]\w*$/.test(field.name)) continue;
        const details = properties.get(field.name) ?? new Set<string>();
        details.add(`${candidate.label} · ${field.dataType}`);
        properties.set(field.name, details);
      }
    }
    return {
      from,
      options: filter(
        [...properties].map(([label, details]) => ({
          label,
          type: "property",
          detail: [...details].join(", "),
        })),
      ),
    };
  }
  const known = mapping ? bindings(before, mapping) : new Map<string, string>();
  return {
    from,
    options: filter([
      ...[...known].map(([label, type]) => ({
        label,
        type: "variable" as const,
        detail: type,
        boost: 2,
      })),
      ...keywords.map((label) => ({ label, type: "keyword" as const })),
    ]),
  };
}
