import type {
  Appearance,
  Graph,
  QueryLanguage,
  QueryParameters,
  QueryResult,
  Source,
} from "./types";

export interface QueryTab {
  id: string;
  name: string;
  language?: QueryLanguage;
  query: string;
  parameters: QueryParameters;
}
export interface QueryEntry {
  id: string;
  time: string;
  language?: QueryLanguage;
  query: string;
  parameters: QueryParameters;
  sourceId: string;
  publicationId: string | null;
  scope: string;
  status: string;
  elapsedMs?: number;
  totalRows?: number;
  error?: string;
}
export interface StoredView {
  id: string;
  name: string;
  sourceId: string;
  publicationId: string | null;
  language?: QueryLanguage;
  query: string;
  parameters: QueryParameters;
  hiddenTypes: string[];
  hiddenIds?: string[];
  propertyRules?: import("./exploration").PropertyRule[];
  appearance?: Record<string, Appearance>;
  search: string;
  selectedIds: string[];
  positions: Record<string, { x: number; y: number }>;
  layout: string;
  nodeLimit: number;
}
export interface SheetPanel {
  id: string;
  title: string;
  kind: "graph" | "table" | "metric" | "chart" | "text";
  queryId?: string;
  text?: string;
}
export interface OutputSheet {
  id: string;
  name: string;
  panels: SheetPanel[];
  parameters: QueryParameters;
}
export interface LocalWork {
  version: 1;
  tabs: QueryTab[];
  history: QueryEntry[];
  views: StoredView[];
  sheets: OutputSheet[];
  activeTab?: string;
}
export const emptyLocalWork = (): LocalWork => ({
  version: 1,
  tabs: [],
  history: [],
  views: [],
  sheets: [],
});
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const text = (v: unknown, max = 16384): v is string =>
  typeof v === "string" && v.length <= max;
function parameters(v: any): boolean {
  return (
    v &&
    typeof v === "object" &&
    !Array.isArray(v) &&
    Object.entries(v).length <= 64 &&
    Object.entries(v).every(
      ([k, p]: [string, any]) =>
        /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) &&
        p &&
        ["integer", "number", "string", "boolean", "null", "json"].includes(
          p.type,
        ) &&
        text(p.value),
    )
  );
}
/** Imported definitions are untrusted even though source data stay read-only. */
export function readLocalWork(raw: unknown): LocalWork {
  if (raw == null) return emptyLocalWork();
  const v = raw as LocalWork;
  if (
    v.version !== 1 ||
    new TextEncoder().encode(JSON.stringify(v)).length > 1048576
  )
    throw new Error("Unsupported or oversized local work definition");
  for (const [key, limit] of [
    ["tabs", 20],
    ["history", 100],
    ["views", 50],
    ["sheets", 20],
  ] as const) {
    if (
      !Array.isArray(v[key]) ||
      v[key].length > limit ||
      v[key].some(
        (x: any) =>
          !x ||
          !uuid.test(x.id) ||
          ![undefined, "cypher", "sql"].includes(x.language),
      )
    )
      throw new Error("Invalid " + key + " definitions");
  }
  for (const t of v.tabs)
    if (!text(t.name, 120) || !text(t.query) || !parameters(t.parameters))
      throw new Error("Invalid query tab");
  for (const h of v.history)
    if (
      !text(h.query) ||
      !text(h.time, 80) ||
      !text(h.scope, 2000) ||
      !parameters(h.parameters) ||
      !text(h.sourceId, 1000) ||
      !["complete", "failed", "cancelled"].includes(h.status)
    )
      throw new Error("Invalid execution record");
  for (const view of v.views)
    if (
      !text(view.name, 120) ||
      !text(view.sourceId, 1000) ||
      !text(view.query) ||
      !parameters(view.parameters) ||
      !Array.isArray(view.hiddenTypes) ||
      view.hiddenTypes.some((x) => !text(x, 120)) ||
      !Array.isArray(view.selectedIds) ||
      view.selectedIds.length > 5000 ||
      !text(view.search, 500) ||
      !view.positions ||
      Object.keys(view.positions).length > 5000 ||
      Object.values(view.positions).some(
        (p) => !p || !Number.isFinite(p.x) || !Number.isFinite(p.y),
      ) ||
      !["force", "tree", "sequence", "chord", "map"].includes(view.layout) ||
      !Number.isInteger(view.nodeLimit) ||
      view.nodeLimit < 1 ||
      view.nodeLimit > 5000
    )
      throw new Error("Invalid saved view");
  for (const sheet of v.sheets)
    if (
      !text(sheet.name, 120) ||
      !parameters(sheet.parameters) ||
      !Array.isArray(sheet.panels) ||
      sheet.panels.length > 12 ||
      sheet.panels.some(
        (p) =>
          !p ||
          !uuid.test(p.id) ||
          !text(p.title, 120) ||
          !["graph", "table", "metric", "chart", "text"].includes(p.kind) ||
          (p.kind === "text" ? !text(p.text, 10000) : !text(p.queryId, 120)),
      )
    )
      throw new Error("Invalid output document");
  for (const view of v.views) {
    if (
      view.selectedIds.some((id) => !text(id, 32768)) ||
      (view.hiddenIds &&
        (!Array.isArray(view.hiddenIds) ||
          view.hiddenIds.length > 5000 ||
          view.hiddenIds.some((id) => !text(id, 32768))))
    )
      throw new Error("Invalid saved entity identities");
    if (
      view.propertyRules &&
      (!Array.isArray(view.propertyRules) ||
        view.propertyRules.length > 10 ||
        view.propertyRules.some(
          (r) =>
            !r ||
            !text(r.field, 120) ||
            !text(r.value, 1000) ||
            !["equals", "contains", "greater", "less", "null"].includes(
              r.operator,
            ),
        ))
    )
      throw new Error("Invalid saved property conditions");
    if (
      view.appearance &&
      (!view.appearance ||
        typeof view.appearance !== "object" ||
        Object.entries(view.appearance).some(
          ([label, s]) =>
            !text(label, 120) ||
            !s ||
            !text(s.icon, 120) ||
            !/^#[0-9a-f]{6}$/i.test(s.color) ||
            !Number.isFinite(s.size) ||
            s.size < 1 ||
            s.size > 100 ||
            (s.display !== null && !text(s.display, 120)),
        ))
    )
      throw new Error("Invalid saved appearance");
  }
  return structuredClone(v);
}

const clauses = new Set([
  "MATCH",
  "WHERE",
  "WITH",
  "RETURN",
  "ORDER",
  "LIMIT",
  "SKIP",
  "UNWIND",
  "UNION",
  "OPTIONAL",
]);
const keywords = new Set([
  ...clauses,
  "BY",
  "AS",
  "AND",
  "OR",
  "XOR",
  "NOT",
  "IN",
  "IS",
  "NULL",
  "ASC",
  "ASCENDING",
  "DESC",
  "DESCENDING",
  "DISTINCT",
  "ALL",
  "CONTAINS",
  "STARTS",
  "ENDS",
  "CASE",
  "WHEN",
  "THEN",
  "ELSE",
  "END",
]);

const sqlClauses = new Set([
  "SELECT",
  "FROM",
  "WHERE",
  "JOIN",
  "LEFT",
  "RIGHT",
  "INNER",
  "FULL",
  "CROSS",
  "GROUP",
  "HAVING",
  "ORDER",
  "LIMIT",
  "OFFSET",
  "UNION",
  "WITH",
]);
const sqlKeywords = new Set([
  ...sqlClauses,
  "OUTER",
  "ON",
  "BY",
  "AS",
  "AND",
  "OR",
  "NOT",
  "IN",
  "IS",
  "NULL",
  "ASC",
  "DESC",
  "DISTINCT",
  "ALL",
  "LIKE",
  "ILIKE",
  "BETWEEN",
  "EXISTS",
  "CASE",
  "WHEN",
  "THEN",
  "ELSE",
  "END",
  "GRAPH_TABLE",
  "COLUMNS",
]);

/** Uppercases keywords and puts one clause per line; quoted values, identifiers and comments stay byte-for-byte. */
export function formatQuery(
  value: string,
  language: QueryLanguage = "cypher",
): string {
  const isSql = language === "sql",
    activeClauses = isSql ? sqlClauses : clauses,
    activeKeywords = isSql ? sqlKeywords : keywords;
  let out = "",
    i = 0,
    quote = "",
    comment = "",
    previous = "",
    clause = "",
    depth = 0;
  const breakLine = (indent = "") => {
    out = out.replace(/[ \t]+$/, "");
    if (!out.endsWith("\n")) out += "\n";
    out += indent;
  };
  while (i < value.length) {
    const c = value[i],
      n = value[i + 1];
    if (comment) {
      out += c;
      i++;
      if (comment === "line" && c === "\n") comment = "";
      else if (comment === "block" && c === "*" && n === "/") {
        out += n;
        i++;
        comment = "";
      }
      continue;
    }
    if (quote) {
      out += c;
      i++;
      if (!isSql && c === "\\" && i < value.length) {
        out += value[i++];
        continue;
      }
      if (c === quote) {
        if (value[i] === quote) out += value[i++];
        else quote = "";
      }
      continue;
    }
    if (
      (!isSql && c === "/" && n === "/") ||
      (isSql && c === "-" && n === "-")
    ) {
      out += c + n;
      i += 2;
      comment = "line";
      continue;
    }
    if (c === "/" && n === "*") {
      out += c + n;
      i += 2;
      comment = "block";
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      quote = c;
      out += c;
      i++;
      continue;
    }
    const match = value.slice(i).match(/^[A-Za-z_][A-Za-z0-9_]*/);
    if (match) {
      const word = match[0],
        upper = word.toUpperCase(),
        // Not a keyword when it is a property, parameter, label, or map key.
        keyword =
          activeKeywords.has(upper) &&
          !/[.$:]/.test(value[i - 1] ?? "") &&
          !/^\s*:/.test(value.slice(i + word.length));
      if (
        keyword &&
        activeClauses.has(upper) &&
        depth === 0 &&
        !(upper === "MATCH" && previous === "OPTIONAL") &&
        !(upper === "WITH" && (previous === "STARTS" || previous === "ENDS")) &&
        !(
          isSql &&
          upper === "JOIN" &&
          /^(LEFT|RIGHT|INNER|FULL|CROSS|OUTER)$/.test(previous)
        )
      ) {
        if (out.trim()) breakLine();
        clause = upper;
      } else if (
        keyword &&
        clause === "WHERE" &&
        depth === 0 &&
        /^(AND|OR|XOR)$/.test(upper)
      )
        breakLine("  ");
      out += keyword ? upper : word;
      i += word.length;
      previous = upper;
    } else {
      if (c === "\n") out = out.replace(/[ \t]+$/, "");
      if (c === "(" || c === "[") depth++;
      if (c === ")" || c === "]") depth = Math.max(0, depth - 1);
      out += c;
      i++;
    }
  }
  return out.trim();
}
export function sourceScope(source: Source): string {
  return (
    source.sampleScope || "Pinned local tables; result and graph limits apply"
  );
}
export function escapeText(value: unknown): string {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
}
export function csvRows(rows: Record<string, unknown>[]): string {
  const fields = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v: unknown) => {
    let s =
      v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    // A real number is never a formula, and the quote would turn it into text.
    if (typeof v !== "number" && /^[=+@\-\t\r\n]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  return [
    fields.map(cell).join(","),
    ...rows.map((r) => fields.map((f) => cell(r[f])).join(",")),
  ].join("\r\n");
}
/** An endpoint-valid, bounded illustration uses only returned records, with no remote assets. */
export function graphSvg(
  graph: Graph,
  appearance: Record<string, Appearance> = {},
): string {
  const nodes = graph.nodes.slice(0, 100),
    ids = new Map(
      nodes.map((n, i) => [
        n.id,
        { x: 90 + (i % 7) * 165, y: 60 + Math.floor(i / 7) * 105 },
      ]),
    );
  const height = Math.max(140, 100 + Math.ceil(nodes.length / 7) * 105);
  const edges = graph.edges.filter(
    (e) => ids.has(e.source || "") && ids.has(e.target || ""),
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 ${height}" role="img" aria-label="Returned graph, at most 100 nodes"><defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="16" refY="3" orient="auto"><path d="M0,0 L0,6 L8,3 z" fill="#8D8B97"/></marker></defs>${edges
    .map((e) => {
      const a = ids.get(e.source!)!,
        b = ids.get(e.target!)!;
      return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#8D8B97" marker-end="url(#arrow)"/><text x="${(a.x + b.x) / 2}" y="${(a.y + b.y) / 2}" font-size="9" fill="#5A5864">${escapeText(e.label)}</text>`;
    })
    .join("")}${nodes
    .map((n) => {
      const p = ids.get(n.id)!,
        style = appearance[n.label],
        display = style?.display
          ? n.properties[style.display]
          : (n.properties.name ?? n.key);
      const color = /^#[0-9a-f]{6}$/i.test(style?.color || "")
        ? style.color
        : "#CD6F3E";
      return `<g><circle cx="${p.x}" cy="${p.y}" r="18" fill="${color}"/><text x="${p.x}" y="${p.y + 34}" text-anchor="middle" font-size="12">${escapeText(String(display).slice(0, 30))}</text></g>`;
    })
    .join("")}</svg>`;
}
export function tableHtml(rows: Record<string, unknown>[]): string {
  const fields = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return `<table><thead><tr>${fields.map((f) => `<th>${escapeText(f)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${fields.map((f) => `<td>${escapeText(typeof r[f] === "object" ? JSON.stringify(r[f]) : r[f])}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}
export function sheetHtml(
  sheet: OutputSheet,
  results: Record<string, QueryResult>,
  source: Source,
): string {
  const provenance = {
    source: source.name,
    sourceId: source.sourceId,
    publicationId: null,
    createdAt: new Date().toISOString(),
    scope: sourceScope(source),
    parameters: sheet.parameters,
    tables: (source.publishedTables || source.tables).map((t) => ({
      name: t.name,
      version: t.version,
      rows: t.rows,
    })),
    limits: { panelRows: 100, graphNodes: 100 },
    executions: sheet.panels
      .filter((p) => results[p.id])
      .map((p) => ({
        panelId: p.id,
        title: p.title,
        requestId: results[p.id].requestId,
        ...results[p.id].execution,
      })),
  };
  const panels = sheet.panels
    .map((p) => {
      const r = results[p.id];
      let body =
        p.kind === "text"
          ? `<p>${escapeText(p.text)}</p>`
          : !r
            ? "<p>Not executed</p>"
            : p.kind === "graph"
              ? graphSvg(r.graph, source.workspace.appearance)
              : p.kind === "metric"
                ? `<p class="metric">${escapeText(Object.values(r.rows[0] || {})[0] ?? "No value")}</p>`
                : p.kind === "chart"
                  ? `<div>${r.rows
                      .slice(0, 30)
                      .map((row) => {
                        const values = Object.values(row),
                          number = Number(values[1]);
                        return `<p>${escapeText(values[0])}: ${escapeText(values[1])}${Number.isFinite(number) && Math.abs(number) < 1e12 ? `<meter min="0" max="${Math.max(1, ...r.rows.map((x) => Number(Object.values(x)[1])).filter(Number.isFinite))}" value="${Math.max(0, number)}"></meter>` : ""}</p>`;
                      })
                      .join("")}</div>`
                  : tableHtml(r.rows);
      return `<section><h2>${escapeText(p.title)}</h2>${body}${r ? `<small>${r.rows.length} displayed of ${r.totalRows} retained rows; ${r.elapsedMs} ms${r.truncated ? "; execution output truncated" : ""}. Graph illustration limited to 100 nodes. ${escapeText(sourceScope(source))}</small>` : ""}</section>`;
    })
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><title>${escapeText(sheet.name)}</title><style>body{font:14px system-ui;color:#15141A;background:#FAF9F6;margin:32px}section{border-top:1px solid #E2DFD8;padding:18px 0;break-inside:avoid}table{border-collapse:collapse;max-width:100%;font-size:12px}td,th{border:1px solid #E2DFD8;padding:6px;overflow-wrap:anywhere}svg{max-width:100%;max-height:650px}.metric{font-size:38px;color:#A45128}pre{white-space:pre-wrap;overflow-wrap:anywhere}meter{display:block;width:60%;accent-color:#A45128}@media print{body{margin:8mm}}</style></head><body><h1>${escapeText(sheet.name)}</h1><p>${escapeText(sourceScope(source))}</p>${panels}<details open><summary>Recorded provenance</summary><pre>${escapeText(JSON.stringify(provenance, null, 2))}</pre></details></body></html>`;
}
export function downloadLocal(
  name: string,
  contents: string,
  mime: string,
): void {
  const url = URL.createObjectURL(new Blob([contents], { type: mime })),
    a = document.createElement("a");
  a.href = url;
  a.download = name.replace(/[\\/:*?"<>|]/g, "_");
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
