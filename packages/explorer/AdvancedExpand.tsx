import { useEffect, useMemo, useRef, useState } from "react";
import type {
  CompiledExpansion,
  Entity,
  ExpansionEdge,
  ExpansionFilter,
  ExpansionNode,
  ExpansionPattern,
  Field,
  Graph,
  QueryParameter,
  QueryResult,
  Source,
} from "./types";
import { GraphCanvas } from "./GraphCanvas";
import { valueEntries, valuePath } from "./value-presentation";
import { removeBranch } from "./advanced-expand-model";

export interface ExpandStart {
  kind: "node" | "relationship";
  label: string;
  entityId?: string;
}

export interface AdvancedExpandProps {
  source: Source;
  theme: "light" | "dark";
  nodeLimit: number;
  nodeDistance?: number;
  start?: ExpandStart;
  onClose: () => void;
  onCompile: (pattern: ExpansionPattern) => Promise<CompiledExpansion>;
  onPreview: (compiled: CompiledExpansion) => Promise<QueryResult>;
  onAdd: (graph: Graph) => void;
  onLoadQuery: (compiled: CompiledExpansion) => void;
  onSaveQuery?: (compiled: CompiledExpansion) => void;
}

function initialPattern(
  source: Source,
  start: ExpandStart | undefined,
  limit: number,
): ExpansionPattern {
  const mapping = source.mapping;
  if (
    start?.kind === "node" &&
    mapping?.nodes.some((node) => node.label === start.label)
  )
    return {
      nodes: [{ id: "n0", label: start.label, entityId: start.entityId }],
      edges: [],
      filters: [],
      limit,
    };
  const relation =
    start?.kind === "relationship"
      ? mapping?.edges.find((edge) => edge.label === start.label)
      : undefined;
  if (relation)
    return {
      nodes: [
        { id: "n0", label: relation.sourceType },
        { id: "n1", label: relation.targetType },
      ],
      edges: [
        {
          id: "e0",
          from: "n0",
          to: "n1",
          label: relation.label,
          direction: "out",
          entityId: start?.entityId,
        },
      ],
      filters: [],
      limit,
    };
  return { nodes: [], edges: [], filters: [], limit };
}

function fieldType(field: Field): QueryParameter["type"] | null {
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(field.name)) return null;
  const type = field.dataType.toLowerCase();
  if (/^(u?int)(8|16|32|64)/.test(type)) return "integer";
  if (type.startsWith("float")) return "number";
  if (type.includes("bool")) return "boolean";
  if (type.includes("utf8") || type.includes("string")) return "string";
  return null;
}

function fieldsFor(
  source: Source,
  selected: ExpansionNode | ExpansionEdge | undefined,
): Field[] {
  if (!selected) return [];
  const mapping = source.mapping;
  const table =
    "from" in selected
      ? mapping?.edges.find((edge) => edge.label === selected.label)?.table
      : mapping?.nodes.find((node) => node.label === selected.label)?.table;
  return source.tables.find((item) => item.name === table)?.fields ?? [];
}

function patternGraph(pattern: ExpansionPattern): Graph {
  return {
    nodes: pattern.nodes.map((node) => ({
      id: node.id,
      label: node.label,
      table: "",
      key: node.id,
      properties: {},
      source: null,
      target: null,
    })),
    edges: pattern.edges.map((edge) => ({
      id: edge.id,
      label: edge.label,
      table: "",
      key: edge.id,
      properties: {},
      source: edge.from,
      target: edge.to,
    })),
    truncated: false,
  };
}

function operatorLabel(operator: ExpansionFilter["operator"]): string {
  return {
    eq: "=",
    ne: "≠",
    gt: ">",
    gte: "≥",
    lt: "<",
    lte: "≤",
    isNull: "is null",
    isNotNull: "is not null",
  }[operator];
}

/** Schema-driven path builder. Only Preview runs a database query. */
export function AdvancedExpand({
  source,
  theme,
  nodeLimit,
  nodeDistance = 30,
  start,
  onClose,
  onCompile,
  onPreview,
  onAdd,
  onLoadQuery,
  onSaveQuery,
}: AdvancedExpandProps) {
  const dialog = useRef<HTMLElement>(null);
  const mapping = source.mapping;
  const [pattern, setPattern] = useState<ExpansionPattern>(() =>
    initialPattern(source, start, Math.min(50, nodeLimit)),
  );
  const [selected, setSelected] = useState<string | null>(() =>
    start?.kind === "relationship" ? "e0" : start ? "n0" : null,
  );
  const [type, setType] = useState(mapping?.nodes[0]?.label ?? "");
  const [search, setSearch] = useState("");
  const [compiled, setCompiled] = useState<CompiledExpansion | null>(null);
  const [preview, setPreview] = useState<QueryResult | null>(null);
  const [previewSelection, setPreviewSelection] = useState<Entity | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const editGeneration = useRef(0);
  const active = useRef(true);
  const busy = useRef(false);
  const graph = useMemo(() => patternGraph(pattern), [pattern]);
  const selectedNode = pattern.nodes.find((node) => node.id === selected);
  const selectedEdge = pattern.edges.find((edge) => edge.id === selected);
  const selectedItem = selectedNode ?? selectedEdge;
  const fields = fieldsFor(source, selectedItem);
  const available = selectedNode
    ? (mapping?.edges ?? [])
        .flatMap((edge) => {
          const choices: Array<{
            edge: typeof edge;
            direction: ExpansionEdge["direction"];
            target: string;
          }> = [];
          if (edge.sourceType === selectedNode.label)
            choices.push({ edge, direction: "out", target: edge.targetType });
          if (
            edge.targetType === selectedNode.label &&
            edge.sourceType !== edge.targetType
          )
            choices.push({ edge, direction: "in", target: edge.sourceType });
          return choices;
        })
        .filter((item) =>
          `${item.edge.label} ${item.target}`
            .toLowerCase()
            .includes(search.toLowerCase()),
        )
    : [];
  const unsupported = fields.filter((field) => fieldType(field) === null);
  const editableFields = fields.filter((field) => fieldType(field) !== null);
  const filters = pattern.filters.filter(
    (filter) => filter.targetId === selected,
  );
  const invalidFilter = pattern.filters.some(
    (filter) =>
      !["isNull", "isNotNull"].includes(filter.operator) &&
      (filter.value === undefined ||
        (filter.value.type !== "string" && !filter.value.value.trim())),
  );
  useEffect(() => {
    active.current = true;
    dialog.current?.focus();
    return () => {
      active.current = false;
    };
  }, []);

  function changePattern(next: ExpansionPattern) {
    editGeneration.current++;
    setPattern(next);
    setCompiled(null);
    setPreview(null);
    setPreviewSelection(null);
    setError("");
  }

  function addRelation(edge: (typeof available)[number]) {
    const nodeId = `n${crypto.randomUUID().replaceAll("-", "")}`;
    const edgeId = `e${crypto.randomUUID().replaceAll("-", "")}`;
    changePattern({
      ...pattern,
      nodes: [...pattern.nodes, { id: nodeId, label: edge.target }],
      edges: [
        ...pattern.edges,
        {
          id: edgeId,
          from: selectedNode!.id,
          to: nodeId,
          label: edge.edge.label,
          direction: edge.direction,
        },
      ],
    });
    setSelected(nodeId);
    setSearch("");
  }

  function addFilter() {
    const field = editableFields[0];
    if (!field || !selected) return;
    const type = fieldType(field)!;
    changePattern({
      ...pattern,
      filters: [
        ...pattern.filters,
        {
          targetId: selected,
          property: field.name,
          operator: "eq",
          value: { type, value: type === "boolean" ? "true" : "" },
        },
      ],
    });
  }

  function updateFilter(index: number, next: ExpansionFilter) {
    const targetIndexes = pattern.filters
      .map((filter, i) => (filter.targetId === selected ? i : -1))
      .filter((i) => i >= 0);
    const realIndex = targetIndexes[index];
    changePattern({
      ...pattern,
      filters: pattern.filters.map((filter, i) =>
        i === realIndex ? next : filter,
      ),
    });
  }

  async function generate(withPreview: boolean) {
    if (busy.current || pattern.nodes.length === 0 || invalidFilter) return;
    busy.current = true;
    const generation = editGeneration.current;
    setWorking(true);
    setError("");
    try {
      const next = await onCompile(pattern);
      if (!active.current || editGeneration.current !== generation) return;
      setCompiled(next);
      if (withPreview) {
        const result = await onPreview(next);
        if (!active.current || editGeneration.current !== generation) return;
        setPreview(result);
      }
    } catch (cause) {
      if (active.current && editGeneration.current === generation)
        setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      busy.current = false;
      if (active.current) setWorking(false);
    }
  }

  return (
    <div
      className="advanced-expand-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        className="advanced-expand"
        role="dialog"
        aria-modal="true"
        aria-label="Advanced Expand"
        ref={dialog}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
          if (event.key !== "Tab") return;
          const controls = [
            ...(dialog.current?.querySelectorAll<HTMLElement>(
              "button:not(:disabled), input:not(:disabled), select:not(:disabled), summary",
            ) ?? []),
          ];
          const first = controls[0],
            last = controls.at(-1);
          if (document.activeElement === dialog.current) {
            event.preventDefault();
            (event.shiftKey ? last : first)?.focus();
          } else if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }}
      >
        <header className="advanced-expand-header">
          <div>
            <h2>Advanced Expand</h2>
            <p>Build a path from the loaded schema.</p>
          </div>
          <button
            type="button"
            aria-label="Close Advanced Expand"
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <div className="advanced-expand-body">
          <aside className="advanced-expand-builder">
            {pattern.nodes.length === 0 ? (
              <label>
                Start with a node type
                <select
                  value={type}
                  onChange={(event) => setType(event.target.value)}
                >
                  {(mapping?.nodes ?? []).map((node) => (
                    <option key={node.label}>{node.label}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!type}
                  onClick={() => {
                    changePattern({
                      ...pattern,
                      nodes: [{ id: "n0", label: type }],
                    });
                    setSelected("n0");
                  }}
                >
                  Start pattern
                </button>
              </label>
            ) : (
              <>
                <div className="advanced-expand-section-title">
                  Path builder
                </div>
                <div className="advanced-expand-pattern-list">
                  {pattern.nodes.map((node, i) => (
                    <button
                      type="button"
                      key={node.id}
                      className={selected === node.id ? "selected" : ""}
                      onClick={() => setSelected(node.id)}
                    >
                      {i === 0 ? "Start · " : "Node · "}
                      {node.label}
                      {node.entityId ? " · selected record" : ""}
                    </button>
                  ))}
                  {pattern.edges.map((edge) => (
                    <button
                      type="button"
                      key={edge.id}
                      className={selected === edge.id ? "selected" : ""}
                      onClick={() => setSelected(edge.id)}
                    >
                      ↳ {edge.label} · {edge.direction}
                      {edge.entityId ? " · selected record" : ""}
                    </button>
                  ))}
                </div>
                {selectedNode && (
                  <>
                    <label>
                      Find connected classes
                      <input
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder="Search types or relationships"
                      />
                    </label>
                    <div className="advanced-expand-choices">
                      {available.map((item) => (
                        <button
                          type="button"
                          key={`${item.edge.label}:${item.direction}`}
                          onClick={() => addRelation(item)}
                        >
                          <strong>{item.edge.label}</strong>
                          <span>
                            {item.direction} → {item.target}
                          </span>
                        </button>
                      ))}
                      {available.length === 0 && (
                        <p>No mapped relationships from this type.</p>
                      )}
                    </div>
                  </>
                )}
                {selectedEdge && (
                  <>
                    <label>
                      Direction
                      <select
                        value={selectedEdge.direction}
                        onChange={(event) =>
                          changePattern({
                            ...pattern,
                            edges: pattern.edges.map((edge) =>
                              edge.id === selectedEdge.id
                                ? {
                                    ...edge,
                                    direction: event.target
                                      .value as ExpansionEdge["direction"],
                                  }
                                : edge,
                            ),
                          })
                        }
                      >
                        {pattern.nodes.find(
                          (node) => node.id === selectedEdge.from,
                        )?.label ===
                        pattern.nodes.find(
                          (node) => node.id === selectedEdge.to,
                        )?.label ? (
                          <>
                            <option value="out">Outgoing</option>
                            <option value="in">Incoming</option>
                            <option value="any">Any direction</option>
                          </>
                        ) : (
                          <option value={selectedEdge.direction}>
                            {selectedEdge.direction === "out"
                              ? "Outgoing"
                              : "Incoming"}
                          </option>
                        )}
                      </select>
                    </label>
                    {!selectedEdge.entityId && (
                      <button
                        type="button"
                        onClick={() => {
                          changePattern(removeBranch(pattern, selectedEdge.id));
                          setSelected(selectedEdge.from);
                        }}
                      >
                        Remove branch
                      </button>
                    )}
                  </>
                )}
              </>
            )}
          </aside>
          <div className="advanced-expand-center">
            <div className="advanced-expand-canvas-label">
              {preview ? "Graph preview" : "Pattern canvas"}
            </div>
            <div className="advanced-expand-canvas">
              {preview ? (
                preview.graph.nodes.length > 0 ? (
                  <GraphCanvas
                    graph={preview.graph}
                    source={source}
                    theme={theme}
                    selected={previewSelection?.id ?? null}
                    onSelect={setPreviewSelection}
                    nodeDistance={nodeDistance}
                  />
                ) : (
                  <p className="advanced-expand-empty">
                    No graph entities matched. Adjust the pattern or filters.
                  </p>
                )
              ) : graph.nodes.length > 0 ? (
                <GraphCanvas
                  graph={graph}
                  source={source}
                  theme={theme}
                  schema
                  selected={selected}
                  onSelect={(entity) => setSelected(entity.id)}
                  nodeDistance={nodeDistance}
                />
              ) : (
                <p className="advanced-expand-empty">
                  Choose a starting node class.
                </p>
              )}
            </div>
            {preview && (
              <div className="advanced-expand-preview-info">
                <strong>
                  {preview.totalRows.toLocaleString()} results ·{" "}
                  {preview.graph.nodes.length} nodes ·{" "}
                  {preview.graph.edges.length} relationships
                </strong>
                {preview.truncated || preview.graph.truncated ? (
                  <span>Partial preview at current limit</span>
                ) : null}
                {previewSelection && (
                  <div className="advanced-expand-preview-details">
                    <strong>{previewSelection.label}</strong>
                    <dl>
                      {valueEntries(
                        previewSelection.properties,
                        20,
                      ).entries.map((entry) => (
                        <div key={valuePath(entry.path)}>
                          <dt>{valuePath(entry.path)}</dt>
                          <dd>
                            {entry.value === null
                              ? "null"
                              : Array.isArray(entry.value)
                                ? entry.value.map(String).join(", ")
                                : String(entry.value)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                )}
              </div>
            )}
          </div>
          <aside className="advanced-expand-filters">
            <div className="advanced-expand-section-title">
              {selectedItem ? `Filters · ${selectedItem.label}` : "Filters"}
            </div>
            {!selectedItem ? (
              <p>Select an item in the pattern.</p>
            ) : (
              <>
                {filters.map((filter, index) => {
                  const field = editableFields.find(
                    (item) => item.name === filter.property,
                  );
                  const type = field ? fieldType(field)! : "string";
                  const options: ExpansionFilter["operator"][] =
                    type === "integer" || type === "number"
                      ? [
                          "eq",
                          "ne",
                          "gt",
                          "gte",
                          "lt",
                          "lte",
                          "isNull",
                          "isNotNull",
                        ]
                      : ["eq", "ne", "isNull", "isNotNull"];
                  return (
                    <div
                      className="advanced-expand-filter"
                      key={`${filter.targetId}:${index}`}
                    >
                      <select
                        aria-label="Property"
                        value={filter.property}
                        onChange={(event) => {
                          const nextField = editableFields.find(
                            (item) => item.name === event.target.value,
                          )!;
                          const nextType = fieldType(nextField)!;
                          updateFilter(index, {
                            ...filter,
                            property: nextField.name,
                            operator: "eq",
                            value: {
                              type: nextType,
                              value: nextType === "boolean" ? "true" : "",
                            },
                          });
                        }}
                      >
                        {editableFields.map((item) => (
                          <option key={item.name} value={item.name}>
                            {item.name} · {item.dataType}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="Operator"
                        value={filter.operator}
                        onChange={(event) => {
                          const operator = event.target
                            .value as ExpansionFilter["operator"];
                          updateFilter(index, {
                            ...filter,
                            operator,
                            value:
                              operator === "isNull" || operator === "isNotNull"
                                ? undefined
                                : (filter.value ?? {
                                    type,
                                    value: type === "boolean" ? "true" : "",
                                  }),
                          });
                        }}
                      >
                        {options.map((operator) => (
                          <option key={operator} value={operator}>
                            {operatorLabel(operator)}
                          </option>
                        ))}
                      </select>
                      {!["isNull", "isNotNull"].includes(filter.operator) &&
                        (type === "boolean" ? (
                          <select
                            aria-label="Value"
                            value={filter.value?.value ?? "true"}
                            onChange={(event) =>
                              updateFilter(index, {
                                ...filter,
                                value: { type, value: event.target.value },
                              })
                            }
                          >
                            <option value="true">true</option>
                            <option value="false">false</option>
                          </select>
                        ) : (
                          <input
                            aria-label="Value"
                            type={type === "number" ? "number" : "text"}
                            value={filter.value?.value ?? ""}
                            onChange={(event) =>
                              updateFilter(index, {
                                ...filter,
                                value: { type, value: event.target.value },
                              })
                            }
                            placeholder={
                              type === "integer"
                                ? "Whole number"
                                : type === "number"
                                  ? "Number"
                                  : "Text"
                            }
                          />
                        ))}
                      <button
                        type="button"
                        aria-label="Remove filter"
                        onClick={() =>
                          changePattern({
                            ...pattern,
                            filters: pattern.filters.filter(
                              (item) => item !== filter,
                            ),
                          })
                        }
                      >
                        ×
                      </button>
                    </div>
                  );
                })}
                {filters.length > 0 && (
                  <small>All conditions must match.</small>
                )}
                <button
                  type="button"
                  disabled={editableFields.length === 0}
                  onClick={addFilter}
                >
                  + Add filter
                </button>
                {unsupported.length > 0 && (
                  <small>
                    Properties with unsupported types or names remain available
                    in the inspector, but cannot be filtered here.
                  </small>
                )}
              </>
            )}
          </aside>
        </div>
        <footer className="advanced-expand-footer">
          <label>
            Result limit{" "}
            <input
              type="number"
              min={1}
              max={5000}
              value={pattern.limit}
              onChange={(event) =>
                changePattern({
                  ...pattern,
                  limit: Math.max(
                    1,
                    Math.min(5000, Number(event.target.value) || 1),
                  ),
                })
              }
            />
          </label>
          {error && (
            <span className="advanced-expand-error" role="alert">
              {error}
            </span>
          )}
          {invalidFilter && (
            <span className="advanced-expand-error">
              Complete filter values before previewing.
            </span>
          )}
          <button
            type="button"
            disabled={working || !pattern.nodes.length || invalidFilter}
            onClick={() => void generate(false)}
          >
            Generate Cypher
          </button>
          <button
            type="button"
            disabled={working || !pattern.nodes.length || invalidFilter}
            onClick={() => void generate(true)}
          >
            {working ? "Working…" : "Generate preview"}
          </button>
          {compiled && (
            <details className="advanced-expand-cypher">
              <summary>Generated Cypher</summary>
              <pre>{compiled.query}</pre>
              <pre>{JSON.stringify(compiled.parameters, null, 2)}</pre>
              <button
                type="button"
                onClick={() => {
                  onLoadQuery(compiled);
                  onClose();
                }}
              >
                Load in editor
              </button>
              {onSaveQuery && (
                <button
                  type="button"
                  onClick={() => {
                    onSaveQuery(compiled);
                    onClose();
                  }}
                >
                  Save query…
                </button>
              )}
            </details>
          )}
          <button
            type="button"
            disabled={!preview || !preview.graph.nodes.length}
            onClick={() => {
              onAdd(preview!.graph);
              onClose();
            }}
          >
            Add results to graph
          </button>
        </footer>
      </section>
    </div>
  );
}
