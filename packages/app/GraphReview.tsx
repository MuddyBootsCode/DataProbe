import { useEffect, useRef, useState } from "react";
import { graphConfigSnippet } from "./graph-config";
import type {
  DataFinding,
  EdgeMapping,
  Mapping,
  NodeMapping,
  Source,
  Table,
} from "./types";

export interface ReviewDraft {
  mapping: Mapping;
  findings?: DataFinding[];
  validationId?: string;
  error?: string;
  profiles?: {
    table: string;
    column: string;
    rows: number;
    distinct: number;
    nulls: number;
    keyCandidate: boolean;
  }[];
  references?: {
    table: string;
    column: string;
    nodeTable: string;
    nodeKey: string;
    matched: number;
    sampledDistinct: number;
  }[];
  /** Endpoints that several node types fit, with the one discovery chose and why. */
  guesses?: Guess[];
  complete?: boolean;
}

interface Guess {
  table: string;
  column: string;
  nodeType: string;
  candidates: string[];
  reason: "name" | "smallest" | "tie";
}
const MAPPING_BYTES = 1048576;
const guessReason = {
  name: "the table or column name mentions it",
  smallest: "it is the smallest table holding every sampled value",
  tie: "",
};

type Rpc = (op: string, body?: Record<string, unknown>) => Promise<any>;
type Role = "" | "node" | "relationship" | "exclude";
const eligible = (t: Table) =>
  t.fields.filter(
    (f) =>
      !f.children.length &&
      /^(?:U?Int(?:8|16|32|64)|(?:Large)?Utf8|Utf8View)$/.test(f.dataType),
  );
const label = (name: string) =>
  name
    .replace(/[^a-zA-Z0-9_]/g, "_")
    .replace(/^(?=\d)/, "_")
    .slice(0, 75) || "Type";
const isWarning = (f: DataFinding) =>
  f.kind === "null-endpoint" || f.kind === "missing-endpoint";
// Null and omitted optional fields describe the same mapping.
const mappingValue = (m: Mapping | null) =>
  m && [
    m.version,
    m.nodes.map((n) => [n.table, n.label, n.key, n.display ?? null]),
    m.edges.map((e) => [
      e.table,
      e.label,
      e.source,
      e.target,
      e.sourceType,
      e.targetType,
      e.key ?? null,
    ]),
  ];
const incomplete = (mapping: Mapping, table: Table, excluded: string[]) => {
  const hasColumn = (name: string) =>
    eligible(table).some((f) => f.name === name);
  const node = mapping.nodes.find((n) => n.table === table.name);
  if (node) return !node.label.trim() || !hasColumn(node.key);
  const edge = mapping.edges.find((e) => e.table === table.name);
  if (!edge) return !excluded.includes(table.name);
  return (
    !edge.label.trim() ||
    !hasColumn(edge.source) ||
    !hasColumn(edge.target) ||
    !mapping.nodes.some(
      (n) => n.label.toLowerCase() === edge.sourceType.toLowerCase() && n.key,
    ) ||
    !mapping.nodes.some(
      (n) => n.label.toLowerCase() === edge.targetType.toLowerCase() && n.key,
    )
  );
};

/** A draft never changes the active graph until validation and acceptance succeed. */
export function GraphReview({
  source,
  rpc,
  onAccepted,
  onClose,
  initial,
  validated = false,
}: {
  source: Source;
  rpc: Rpc;
  onAccepted: (s: Source) => void;
  onClose: () => void;
  initial?: ReviewDraft | null;
  validated?: boolean;
}) {
  const [mapping, setMapping] = useState<Mapping>(
    source.mapping ?? { version: 1, nodes: [], edges: [] },
  );
  const [excluded, setExcluded] = useState<string[]>(
    source.workspace.review?.excluded ?? [],
  );
  const [evidence, setEvidence] = useState<ReviewDraft | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [findings, setFindings] = useState<DataFinding[]>([]);
  const [validationId, setValidationId] = useState<string | null>(null);
  const [imported, setImported] = useState(false);
  // Unapplied text typed or pasted into the mapping JSON box; null shows the current mapping.
  const [pasted, setPasted] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [priority, setPriority] = useState<string[]>([]);
  const content = useRef<HTMLDivElement>(null);
  const active = useRef<string | null>(null);
  const mounted = useRef(true);
  async function operation(op: string, body: Record<string, unknown> = {}) {
    const requestId = crypto.randomUUID();
    active.current = requestId;
    try {
      return await rpc(op, { ...body, requestId });
    } finally {
      if (active.current === requestId) active.current = null;
    }
  }
  useEffect(() => {
    mounted.current = true;
    const known = source.workspace.review?.inventory ?? {};
    const newTables = source.tables.filter(
      (t) =>
        !known[t.name] &&
        !source.workspace.review?.excluded.includes(t.name) &&
        !source.mapping?.nodes.some((n) => n.table === t.name) &&
        !source.mapping?.edges.some((e) => e.table === t.name),
    );
    const draft =
      initial ??
      (validated && !newTables.length && source.mapping
        ? { mapping: source.mapping }
        : null);
    setBusy(draft ? "" : "Finding table connections…");
    (draft ? Promise.resolve(draft) : operation("review-discover"))
      .then((value) => {
        if (!mounted.current) return;
        setEvidence(value);
        setFindings(value.findings ?? source.workspace.review?.warnings ?? []);
        setValidationId(value.validationId ?? null);
        setError(value.error ?? "");
        const excluded = source.workspace.review?.excluded ?? [];
        setMapping({
          ...value.mapping,
          nodes: value.mapping.nodes.filter(
            (n: NodeMapping) => !excluded.includes(n.table),
          ),
          edges: value.mapping.edges.filter(
            (e: EdgeMapping) => !excluded.includes(e.table),
          ),
        });
        const findings =
          value.findings ?? source.workspace.review?.warnings ?? [];
        const attention = source.tables
          .filter(
            (t) =>
              newTables.some((n) => n.name === t.name) ||
              incomplete(value.mapping, t, excluded) ||
              findings.some((f: DataFinding) => f.table === t.name) ||
              value.guesses?.some((g: Guess) => g.table === t.name),
          )
          .map((t) => t.name);
        setExpanded(attention);
        setPriority(attention);
      })
      .catch((e) => {
        if (mounted.current) setError(String(e));
      })
      .finally(() => {
        if (mounted.current) setBusy("");
      });
    return () => {
      mounted.current = false;
      if (active.current) void rpc("cancel", { requestId: active.current });
    };
  }, [source.sessionId]);
  const change = (next: Mapping) => {
    setMapping(next);
    setExcluded((old) =>
      old.filter(
        (name) =>
          !next.nodes.some((n) => n.table === name) &&
          !next.edges.some((e) => e.table === name),
      ),
    );
    setValidationId(null);
    setFindings([]);
    setError("");
  };
  /** Checks pasted or uploaded mapping JSON and applies it; returns whether it applied. */
  function importMapping(text: string) {
    try {
      if (new Blob([text]).size > MAPPING_BYTES)
        throw Error("Mapping exceeds 1 MiB");
      const draft = JSON.parse(text);
      const textFields = (v: any, keys: string[]) =>
        v && keys.every((k) => typeof v[k] === "string");
      if (
        draft?.version !== 1 ||
        !Array.isArray(draft.nodes) ||
        !Array.isArray(draft.edges) ||
        !draft.nodes.every((n: any) =>
          textFields(n, ["table", "label", "key"]),
        ) ||
        !draft.edges.every(
          (e: any) =>
            textFields(e, [
              "table",
              "label",
              "source",
              "target",
              "sourceType",
              "targetType",
            ]) &&
            (e.key == null || typeof e.key === "string"),
        )
      )
        throw Error(
          "Choose a version-1 graph mapping with node and relationship arrays",
        );
      change(draft);
      setImported(true);
      return true;
    } catch (e) {
      setError(String(e));
      return false;
    }
  }
  const role = (table: string): Role =>
    mapping.nodes.some((n) => n.table === table)
      ? "node"
      : mapping.edges.some((e) => e.table === table)
        ? "relationship"
        : excluded.includes(table)
          ? "exclude"
          : "";
  function setRole(table: Table, role: Role) {
    const next = {
      ...mapping,
      nodes: mapping.nodes.filter((n) => n.table !== table.name),
      edges: mapping.edges.filter((e) => e.table !== table.name),
    };
    if (role === "node")
      next.nodes.push({
        table: table.name,
        label: label(table.name),
        key: "",
        display: null,
      });
    if (role === "relationship")
      next.edges.push({
        table: table.name,
        label: label(table.name),
        source: "",
        target: "",
        sourceType: "",
        targetType: "",
      });
    setExcluded((old) => [
      ...old.filter((t) => t !== table.name),
      ...(role === "exclude" ? [table.name] : []),
    ]);
    change(next);
  }
  const unresolved = source.tables.filter((t) =>
    incomplete(mapping, t, excluded),
  );
  const missing = unresolved.length > 0;
  const unchanged =
    validated &&
    !imported &&
    !missing &&
    JSON.stringify(mappingValue(mapping)) ===
      JSON.stringify(mappingValue(source.mapping)) &&
    source.tables.every(
      (t) =>
        excluded.includes(t.name) ===
        (source.workspace.review?.excluded ?? []).includes(t.name),
    );
  const errors = findings.filter((f) => !isWarning(f));
  const warnings = findings.filter(isWarning);
  const excludedCount = source.tables.filter(
    (t) => role(t.name) === "exclude",
  ).length;
  const reviewTables = [
    ...source.tables.filter((t) => priority.includes(t.name)),
    ...source.tables.filter((t) => !priority.includes(t.name)),
  ];
  const columnSelect = (
    table: Table,
    value: string,
    name: string,
    update: (v: string) => void,
    display = false,
  ) => (
    <label>
      {name}
      <select
        aria-label={`${table.name} ${name}`}
        value={value}
        disabled={!!busy}
        onChange={(e) => update(e.target.value)}
      >
        <option value="">
          {display
            ? "None"
            : name === "Record identity (optional)"
              ? "Group by source and destination"
              : "Choose a column"}
        </option>
        {(display ? table.fields : eligible(table)).map((f) => (
          <option key={f.name} value={f.name}>
            {f.name} · {f.dataType}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="graph-review">
      <div className="review-content" ref={content}>
        <div className="review-overview">
          <strong>
            {unresolved.length
              ? `${unresolved.length} ${unresolved.length === 1 ? "table needs" : "tables need"} a choice`
              : "Your graph at a glance"}
          </strong>
          <p>
            {mapping.nodes.length} node{" "}
            {mapping.nodes.length === 1 ? "table" : "tables"} ·{" "}
            {mapping.edges.length} relationship{" "}
            {mapping.edges.length === 1 ? "table" : "tables"}
            {excludedCount > 0 ? ` · ${excludedCount} excluded` : ""}
          </p>
        </div>
        <p>
          Expand a table to change its role or connections. Relationship IDs are
          optional.
        </p>
        {evidence?.complete === false && (
          <p className="review-warning" role="status">
            Discovery stopped early. Check the remaining table choices before
            opening.
          </p>
        )}
        {!!findings.length && (
          <div
            className={errors.length ? "review-problem" : "review-warning"}
            role={errors.length ? "alert" : "status"}
          >
            <strong>
              {errors.length
                ? `${errors.length} identity ${errors.length === 1 ? "issue" : "issues"} to resolve`
                : `${warnings.length} connection ${warnings.length === 1 ? "warning" : "warnings"}`}
            </strong>
            <p>
              {errors.length
                ? "Choose a unique, non-empty identity for each record. Details are shown with the affected tables."
                : "Some records have no matching source or destination node. Fix their mappings or open the valid connections with a warning."}
            </p>
          </div>
        )}
        {busy && (
          <p role="status">
            {busy}{" "}
            <button
              onClick={() =>
                active.current &&
                void rpc("cancel", { requestId: active.current })
              }
            >
              Cancel operation
            </button>
          </p>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {[...mapping.nodes, ...mapping.edges]
          .filter((m) => !source.tables.some((t) => t.name === m.table))
          .map((m) => (
            <p role="alert" className="form-error" key={m.table}>
              Mapped table {m.table} is missing.{" "}
              <button
                disabled={!!busy}
                onClick={() =>
                  change({
                    ...mapping,
                    nodes: mapping.nodes.filter((n) => n.table !== m.table),
                    edges: mapping.edges.filter((e) => e.table !== m.table),
                  })
                }
              >
                Remove this mapping
              </button>
            </p>
          ))}
        {source.diagnostic && (
          <p role="alert" className="form-error">
            {source.diagnostic}
          </p>
        )}
        {reviewTables.map((table) => {
          const node = mapping.nodes.find((n) => n.table === table.name);
          const edge = mapping.edges.find((e) => e.table === table.name);
          const updateNode = (patch: Partial<NodeMapping>) =>
            change({
              ...mapping,
              nodes: mapping.nodes.map((n) =>
                n === node ? { ...n, ...patch } : n,
              ),
              edges: mapping.edges.map((e) => ({
                ...e,
                sourceType:
                  patch.label && e.sourceType === node?.label
                    ? patch.label
                    : e.sourceType,
                targetType:
                  patch.label && e.targetType === node?.label
                    ? patch.label
                    : e.targetType,
              })),
            });
          const updateEdge = (patch: Partial<EdgeMapping>) =>
            change({
              ...mapping,
              edges: mapping.edges.map((e) =>
                e === edge ? { ...e, ...patch } : e,
              ),
            });
          const profiles =
            evidence?.profiles?.filter((p) => p.table === table.name) ?? [];
          const references =
            evidence?.references?.filter((p) => p.table === table.name) ?? [];
          const tableFindings = findings.filter((f) => f.table === table.name);
          const needsChoice = incomplete(mapping, table, excluded);
          // A guess stays open until the user picks a different node type for that endpoint.
          const openGuesses = (evidence?.guesses ?? []).filter(
            (g) =>
              edge &&
              g.table === table.name &&
              ((g.column === edge.source && g.nodeType === edge.sourceType) ||
                (g.column === edge.target && g.nodeType === edge.targetType)),
          );
          const newTable =
            !source.workspace.review?.inventory[table.name] &&
            !source.mapping?.nodes.some((n) => n.table === table.name) &&
            !source.mapping?.edges.some((e) => e.table === table.name) &&
            !excluded.includes(table.name);
          const status = needsChoice
            ? "Choose mapping"
            : tableFindings.some((f) => !isWarning(f))
              ? "Needs attention"
              : tableFindings.length
                ? "Warning"
                : openGuesses.length
                  ? "Check this guess"
                  : newTable
                    ? "New table"
                    : role(table.name) === "exclude"
                      ? "Excluded"
                      : "Mapped";
          return (
            <details
              className="review-table"
              key={table.name}
              data-table={table.name}
              open={expanded.includes(table.name)}
              onToggle={(e) => {
                const open = e.currentTarget.open;
                setExpanded((old) =>
                  open
                    ? old.includes(table.name)
                      ? old
                      : [...old, table.name]
                    : old.filter((n) => n !== table.name),
                );
              }}
            >
              <summary>
                <span className="review-heading">
                  <strong>{table.name}</strong>
                  <span
                    className={`review-state${needsChoice || tableFindings.some((f) => !isWarning(f)) ? " review-state-error" : tableFindings.length || openGuesses.length ? " review-state-warning" : ""}`}
                  >
                    {status}
                  </span>
                </span>
                <span className="review-description">
                  {node
                    ? `Node · ${node.label || "Choose a label"} · identity: ${node.key || "Choose a column"}`
                    : edge
                      ? `Relationship · ${edge.label || "Choose a type"} · ${edge.sourceType || "?"} → ${edge.targetType || "?"} (${edge.source || "?"} → ${edge.target || "?"})`
                      : role(table.name) === "exclude"
                        ? "Available as a table; excluded from the graph"
                        : "Choose nodes, relationships, or exclude from graph"}
                </span>
                <span className="small muted">
                  {table.rows?.toLocaleString() ?? "Unknown"} records · version{" "}
                  {table.version}
                </span>
              </summary>
              <div className="review-table-editor">
                <div className="review-fields">
                  <label>
                    Use table as
                    <select
                      aria-label={`${table.name} role`}
                      disabled={!!busy}
                      value={role(table.name)}
                      onChange={(e) => setRole(table, e.target.value as Role)}
                    >
                      <option value="">Choose a role</option>
                      <option value="node">Nodes</option>
                      <option value="relationship">Relationships</option>
                      <option value="exclude">Exclude from graph</option>
                    </select>
                  </label>
                  {(node || edge) && (
                    <label>
                      {node ? "Node label" : "Relationship type"}
                      <input
                        aria-label={`${table.name} label`}
                        disabled={!!busy}
                        value={(node || edge)!.label}
                        onChange={(e) =>
                          node
                            ? updateNode({ label: e.target.value })
                            : updateEdge({ label: e.target.value })
                        }
                      />
                    </label>
                  )}
                  {node &&
                    columnSelect(table, node.key, "Node identity", (key) =>
                      updateNode({ key }),
                    )}
                  {edge && (
                    <>
                      {(["source", "target"] as const).map((end) => (
                        <div className="review-endpoint" key={end}>
                          {columnSelect(
                            table,
                            edge[end],
                            end === "source"
                              ? "Source column"
                              : "Destination column",
                            (value) => updateEdge({ [end]: value }),
                          )}
                          <label>
                            {end === "source"
                              ? "Source node type"
                              : "Destination node type"}
                            <select
                              aria-label={`${table.name} ${end} type`}
                              disabled={!!busy}
                              value={edge[`${end}Type`]}
                              onChange={(e) =>
                                updateEdge({ [`${end}Type`]: e.target.value })
                              }
                            >
                              <option value="">Choose a node type</option>
                              {mapping.nodes.map((n) => (
                                <option value={n.label} key={n.table}>
                                  {n.label} · {n.table}.{n.key || "?"}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>
                      ))}
                    </>
                  )}
                </div>
                {node && (
                  <details className="review-options">
                    <summary>
                      Display name · {node.display || "Use identity"}
                    </summary>
                    <div className="review-fields">
                      {columnSelect(
                        table,
                        node.display ?? "",
                        "Display name",
                        (display) => updateNode({ display: display || null }),
                        true,
                      )}
                    </div>
                  </details>
                )}
                {edge && (
                  <details className="review-options">
                    <summary>
                      Individual records ·{" "}
                      {edge.key ? `Key: ${edge.key}` : "Grouped connections"}
                    </summary>
                    <p className="small muted">
                      Without a record key, rows with the same source,
                      destination and type share one connection. Inspect that
                      connection to see every original record. Choose a key to
                      keep each record and its properties separate.
                    </p>
                    <div className="review-fields">
                      {columnSelect(
                        table,
                        edge.key ?? "",
                        "Record identity (optional)",
                        (key) => updateEdge({ key: key || null }),
                      )}
                    </div>
                  </details>
                )}
                {!!profiles.length && (
                  <details>
                    <summary>Why this mapping?</summary>
                    <p className="small muted">
                      Suggestions use up to 1,024 rows per table. DataProbe
                      checks complete selected columns before opening.
                    </p>
                    <ul>
                      {profiles.map((p) => (
                        <li key={p.column}>
                          {p.column}: {p.distinct} distinct values, {p.nulls}{" "}
                          nulls in {p.rows} sampled rows
                          {p.keyCandidate ? " · candidate identity" : ""}
                        </li>
                      ))}
                    </ul>
                    {references.map((r) => (
                      <p
                        className="small"
                        key={`${r.column}:${r.nodeTable}:${r.nodeKey}`}
                      >
                        {r.column} → {r.nodeTable}.{r.nodeKey}: {r.matched}/
                        {r.sampledDistinct} sampled distinct values match. Full
                        validation is required.
                      </p>
                    ))}
                  </details>
                )}
                {openGuesses.map((g) => (
                  <p
                    role="status"
                    className="review-warning"
                    key={`guess-${g.column}`}
                  >
                    {g.column} could point to {g.candidates.join(", ")}.{" "}
                    {g.nodeType
                      ? `DataProbe chose ${g.nodeType} because ${guessReason[g.reason]}. Change the node type if that's wrong.`
                      : "Choose the node type it points to."}
                  </p>
                ))}
                {tableFindings.map((f, i) => (
                  <p
                    role={isWarning(f) ? "status" : "alert"}
                    className={isWarning(f) ? "review-warning" : "form-error"}
                    key={i}
                  >
                    {f.message}
                    {!!f.examples.length && (
                      <> · Example values: {JSON.stringify(f.examples)}</>
                    )}
                  </p>
                ))}
              </div>
            </details>
          );
        })}
        {validationId && !findings.length && (
          <p role="status">Validation passed. The mapping is ready to open.</p>
        )}
        {(missing || !mapping.nodes.length) && (
          <p className="muted">
            {!mapping.nodes.length
              ? "Choose at least one node table to open a graph."
              : "Complete the highlighted table choices before opening."}
          </p>
        )}
        <details className="review-advanced">
          <summary>Advanced</summary>
          <details>
            <summary>Import or export mapping JSON</summary>
            <p className="small muted">
              DataProbe's workspace owns this mapping. Descriptor files beside
              the data are not watched. Paste mapping JSON below and choose
              Apply JSON, or upload a file.
            </p>
            <textarea
              aria-label="Graph mapping JSON"
              value={pasted ?? JSON.stringify(mapping, null, 2)}
              disabled={!!busy}
              onChange={(e) => setPasted(e.target.value)}
            />
            <div className="dialog-actions">
              <button
                disabled={!!busy || pasted == null}
                onClick={() => {
                  if (importMapping(pasted!)) setPasted(null);
                }}
              >
                Apply JSON
              </button>
              <input
                aria-label="Import mapping JSON"
                type="file"
                accept=".json"
                disabled={!!busy}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  if (f.size > MAPPING_BYTES) setError("Mapping exceeds 1 MiB");
                  else if (importMapping(await f.text())) setPasted(null);
                }}
              />
            </div>
          </details>
          <details>
            <summary>Use this graph in lance-csr</summary>
            <pre className="mapping-snippet">{graphConfigSnippet(mapping)}</pre>
          </details>
        </details>
      </div>
      <div className="review-footer">
        <p className="small muted">
          Saved in DataProbe. Your data files stay unchanged.
        </p>
        <div className="dialog-actions">
          {!unchanged && (
            <button disabled={!!busy} onClick={onClose}>
              Cancel
            </button>
          )}
          <button
            className="primary"
            disabled={!!busy || missing || !mapping.nodes.length}
            onClick={async () => {
              if (unchanged) {
                onClose();
                return;
              }
              setError("");
              setBusy(
                validationId
                  ? "Opening graph…"
                  : "Validating node identities and relationship endpoints…",
              );
              try {
                if (validationId) {
                  onAccepted(
                    await rpc("review-accept", {
                      validationId,
                      acknowledgeWarnings: findings.length > 0,
                    }),
                  );
                  return;
                }
                const value = await operation("review-validate", { mapping });
                if (mounted.current) {
                  setFindings(value.findings);
                  setPriority(value.findings.map((f: DataFinding) => f.table));
                  if (value.findings.length && content.current)
                    content.current.scrollTop = 0;
                  setExpanded((old) => [
                    ...new Set([
                      ...old,
                      ...value.findings.map((f: DataFinding) => f.table),
                    ]),
                  ]);
                  setValidationId(value.validationId ?? null);
                  if (value.validationId && !value.findings.length) {
                    onAccepted(
                      await rpc("review-accept", {
                        validationId: value.validationId,
                      }),
                    );
                  }
                }
              } catch (e) {
                if (mounted.current) setError(String(e));
              } finally {
                if (mounted.current) setBusy("");
              }
            }}
          >
            {unchanged
              ? "Done"
              : validationId && findings.length
                ? "Open graph with warnings"
                : "Open graph"}
          </button>
        </div>
      </div>
    </div>
  );
}
