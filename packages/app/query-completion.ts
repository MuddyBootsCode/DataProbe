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

/** The legacy highlighters have no parse tree, so scan only to the caret. */
function inLiteralOrComment(text: string, sql = false): boolean {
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
      if (!sql && char === "\\") i++;
      else if (
        sql &&
        char === (state === "single" ? "'" : '"') &&
        next === char
      )
        i++;
      else if (char === (state === "single" ? "'" : '"')) state = "code";
    } else if (char === "'" || char === '"') {
      state = char === "'" ? "single" : "double";
    } else if (
      (!sql && char === "/" && next === "/") ||
      (sql && char === "-" && next === "-")
    ) {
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

const sqlKeywords = [
  "SELECT",
  "FROM",
  "WHERE",
  "JOIN",
  "LEFT JOIN",
  "INNER JOIN",
  "RIGHT JOIN",
  "FULL JOIN",
  "CROSS JOIN",
  "ON",
  "GROUP BY",
  "HAVING",
  "ORDER BY",
  "LIMIT",
  "OFFSET",
  "AS",
  "AND",
  "OR",
  "NOT",
  "IN",
  "IS NULL",
  "IS NOT NULL",
  "DISTINCT",
  "UNION",
  "UNION ALL",
  "WITH",
  "CASE",
  "WHEN",
  "THEN",
  "ELSE",
  "END",
  "ASC",
  "DESC",
  "COUNT",
  "SUM",
  "AVG",
  "MIN",
  "MAX",
  "GRAPH_TABLE",
  "COLUMNS",
];

const sqlClauseStops = new Set([
  "WHERE",
  "JOIN",
  "LEFT",
  "RIGHT",
  "INNER",
  "OUTER",
  "FULL",
  "CROSS",
  "ON",
  "GROUP",
  "HAVING",
  "ORDER",
  "LIMIT",
  "OFFSET",
  "UNION",
  "SET",
  "SELECT",
]);

/** Resolve a SQL table or graph label reference to its physical table metadata. Labels win, as in the engine. */
function resolveSqlTable(
  ref: string,
  mapping: Mapping | null,
  tables: Table[],
): Table | undefined {
  const lower = ref.toLowerCase();
  const mapped = [...(mapping?.nodes ?? []), ...(mapping?.edges ?? [])].find(
    (entry) => entry.label.toLowerCase() === lower,
  );
  return mapped
    ? tables.find((t) => t.name === mapped.table)
    : tables.find((t) => t.name.toLowerCase() === lower);
}

/** Collect `FROM <table> [AS] <alias>` and `JOIN <table> [AS] <alias>` bindings in SQL. */
function sqlBindings(
  text: string,
  mapping: Mapping | null,
  tables: Table[],
): { aliases: Map<string, Table>; referenced: Table[] } {
  const aliases = new Map<string, Table>(),
    seen = new Set<string>(),
    referenced: Table[] = [];
  for (const hit of text.matchAll(
    /\b(?:FROM|JOIN)\s+([A-Za-z_]\w*)(?:\s+(?:AS\s+)?([A-Za-z_]\w*))?/gi,
  )) {
    const table = resolveSqlTable(hit[1], mapping, tables);
    if (!table) continue;
    if (!seen.has(table.name)) {
      seen.add(table.name);
      referenced.push(table);
    }
    aliases.set(hit[1].toLowerCase(), table);
    const alias = hit[2];
    if (alias && !sqlClauseStops.has(alias.toUpperCase()))
      aliases.set(alias.toLowerCase(), table);
  }
  return { aliases, referenced };
}

/** Detect if the caret is inside a `GRAPH_TABLE (...)` Cypher pattern before `COLUMNS`. */
function graphTableInner(
  before: string,
): { text: string; offset: number } | null {
  const open = /\bGRAPH_TABLE\s*\(/gi;
  let last: RegExpExecArray | null = null,
    match: RegExpExecArray | null;
  while ((match = open.exec(before))) last = match;
  if (!last) return null;
  const start = last.index + last[0].length;
  let depth = 1;
  for (let i = start; i < before.length; i++) {
    if (before[i] === "(") depth++;
    else if (before[i] === ")") {
      depth--;
      if (depth === 0) return null;
    }
  }
  return { text: before.slice(start), offset: start };
}

/** Offer SQL tables, mapped labels, columns, aliases, and keywords without querying source data. */
export function sqlCompletions(
  text: string,
  position: number,
  mapping: Mapping | null,
  tables: Table[],
  explicit = false,
): QueryCompletion | null {
  const before = text.slice(0, position);
  if (inLiteralOrComment(before, true)) return null;
  // Delegate to Cypher completion inside `GRAPH_TABLE (MATCH ...)` blocks.
  const inner = graphTableInner(before);
  if (inner && /\bMATCH\b/i.test(inner.text)) {
    const delegated = schemaCompletions(
      inner.text,
      inner.text.length,
      mapping,
      tables,
      explicit,
    );
    if (delegated)
      return {
        from: inner.offset + delegated.from,
        options: delegated.options,
      };
  }
  const word = /[A-Za-z_]\w*$/.exec(before);
  const from = word ? position - word[0].length : position;
  const stem = before.slice(0, from);
  const typed = word?.[0].toLowerCase() ?? "";
  const filter = (items: QuerySuggestion[]) =>
    items.filter((item) => item.label.toLowerCase().startsWith(typed));
  if (!word && !explicit && !/\.$/.test(stem)) return null;

  const { aliases, referenced } = sqlBindings(text, mapping, tables);

  // `alias.` or `table.` column completion.
  const access = /([A-Za-z_]\w*)\.\s*$/.exec(stem);
  if (access) {
    const bound =
      aliases.get(access[1].toLowerCase()) ??
      resolveSqlTable(access[1], mapping, tables);
    const choices = bound ? [bound] : tables;
    const properties = new Map<string, Set<string>>();
    for (const table of choices) {
      for (const field of table.fields) {
        if (!/^[A-Za-z_]\w*$/.test(field.name)) continue;
        const details = properties.get(field.name) ?? new Set<string>();
        details.add(`${table.name} · ${field.dataType}`);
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

  // Table and graph-label completion right after FROM or JOIN.
  if (/\b(?:FROM|JOIN)\s+$/i.test(stem)) {
    const seen = new Set<string>();
    const options: QuerySuggestion[] = [];
    for (const table of tables) {
      seen.add(table.name.toLowerCase());
      options.push({
        label: table.name,
        type: "type",
        detail:
          table.rows != null
            ? `Table · ${table.rows.toLocaleString()} rows`
            : "Table",
        boost: 2,
      });
    }
    for (const node of mapping?.nodes ?? []) {
      if (seen.has(node.label.toLowerCase())) continue;
      seen.add(node.label.toLowerCase());
      options.push({
        label: node.label,
        type: "type",
        detail: `Node type (${node.table})`,
        boost: 1,
      });
    }
    for (const edge of mapping?.edges ?? []) {
      if (seen.has(edge.label.toLowerCase())) continue;
      seen.add(edge.label.toLowerCase());
      options.push({
        label: edge.label,
        type: "type",
        detail: `Relationship (${edge.table})`,
        boost: 1,
      });
    }
    options.push({
      label: "GRAPH_TABLE",
      type: "keyword",
      detail: "Graph pattern table",
    });
    return { from, options: filter(options) };
  }

  // General position: bound aliases, columns of referenced tables, and SQL keywords.
  const options: QuerySuggestion[] = [];
  const seenProps = new Set<string>();
  for (const [alias, table] of aliases) {
    options.push({
      label: alias,
      type: "variable",
      detail: table.name,
      boost: 2,
    });
  }
  for (const table of referenced) {
    for (const field of table.fields) {
      if (!/^[A-Za-z_]\w*$/.test(field.name) || seenProps.has(field.name))
        continue;
      seenProps.add(field.name);
      options.push({
        label: field.name,
        type: "property",
        detail: `${table.name} · ${field.dataType}`,
        boost: 1,
      });
    }
  }
  for (const kw of sqlKeywords) options.push({ label: kw, type: "keyword" });
  return { from, options: filter(options) };
}
