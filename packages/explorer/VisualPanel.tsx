import { useEffect, useState } from "react";
import type { Source } from "./types";
import { emptyVisual, type VisualSettings } from "./graph-interactions";
/** Visual groups and scalar projections are local interpretation metadata, separate from graph mappings. */
export function VisualPanel({
  source,
  onChange,
  onApply,
  busy,
  onCancel,
  error,
  appliedCount,
}: {
  source: Source;
  error?: string;
  appliedCount: number;
  onChange: (v: VisualSettings) => void;
  onApply: () => void;
  busy: boolean;
  onCancel: () => void;
}) {
  const visual = source.workspace.visual || emptyVisual();
  const [label, setLabel] = useState(source.mapping?.nodes[0]?.label || ""),
    [property, setProperty] = useState(""),
    [value, setValue] = useState(""),
    [name, setName] = useState("age_bin"),
    [expression, setExpression] = useState(
      "CASE WHEN n.age < 30 THEN 'Under 30' ELSE '30 and over' END",
    );
  const table = source.tables.find(
    (t) =>
      t.name === source.mapping?.nodes.find((n) => n.label === label)?.table,
  );
  return (
    <div className="visual-panel">
      {error && <p role="alert">{error}</p>}
      {appliedCount > 0 && (
        <p role="status">
          Calculated virtual values for {appliedCount} loaded nodes.
        </p>
      )}
      <p>
        Groups operate on loaded records. Visual properties are read-only Cypher
        projections for loaded nodes; neither feature edits Lance data or the
        published schema.
      </p>
      <label>
        Node type
        <select
          value={label}
          onChange={(e) => {
            setLabel(e.target.value);
            setProperty("");
          }}
        >
          {source.mapping?.nodes.map((n) => (
            <option key={n.label}>{n.label}</option>
          ))}
        </select>
      </label>
      <h3>Group matching nodes</h3>
      <div className="tool-actions">
        <label>
          Property
          <select
            value={property}
            onChange={(e) => setProperty(e.target.value)}
          >
            <option value="">Choose property</option>
            {table?.fields
              .filter((f) => !f.children.length)
              .map((f) => (
                <option key={f.name}>{f.name}</option>
              ))}
            {visual.properties
              .filter((p) => p.label === label)
              .map((p) => (
                <option key={p.name}>{p.name}</option>
              ))}
          </select>
        </label>
        <label>
          Matching value
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Toyota"
          />
        </label>
        <button
          disabled={busy || !property || visual.groups.length >= 10}
          onClick={() =>
            onChange({
              ...visual,
              groups: [
                ...visual.groups,
                { id: crypto.randomUUID(), label, property, value },
              ],
            })
          }
        >
          Add visual group
        </button>
      </div>
      {visual.groups.map((g) => (
        <div className="local-definition" key={g.id}>
          <strong>
            {g.label}.{g.property} = {g.value}
          </strong>
          <button
            disabled={busy}
            onClick={() =>
              onChange({
                ...visual,
                groups: visual.groups.filter((x) => x.id !== g.id),
              })
            }
          >
            Remove group
          </button>
        </div>
      ))}
      <p>
        Double-click a group to show its members. Double-click empty group fill
        or click the stage to collapse it. Counts describe loaded members only.
        First matching group takes precedence.
      </p>
      <h3>Virtual properties</h3>
      <label>
        Property name
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Cypher expression
        <textarea
          rows={4}
          value={expression}
          onChange={(e) => setExpression(e.target.value)}
        />
      </label>
      <p>
        Example:{" "}
        <code>
          CASE WHEN n.age &lt; 30 THEN 'Under 30' ELSE '30 and over' END
        </code>
        . Use physical fields of <code>n</code>; use{" "}
        <code>toUpper(n.name)</code> for a virtual text value. Display labels
        support field templates in Appearance. Expressions do not reference
        other virtual properties.
      </p>
      <button
        disabled={
          busy ||
          !label ||
          !name ||
          !expression ||
          visual.properties.length >= 10
        }
        onClick={() => {
          if (
            !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ||
            name.startsWith("__hdc_")
          )
            return;
          onChange({
            ...visual,
            properties: [
              ...visual.properties,
              { id: crypto.randomUUID(), label, name, expression },
            ],
          });
        }}
      >
        Add virtual property
      </button>
      {visual.properties.map((p) => (
        <div className="local-definition" key={p.id}>
          <strong>
            {p.label}.{p.name}
          </strong>
          <code>{p.expression}</code>
          <button
            disabled={busy}
            onClick={() =>
              onChange({
                ...visual,
                properties: visual.properties.filter((x) => x.id !== p.id),
              })
            }
          >
            Remove property
          </button>
        </div>
      ))}
      <button disabled={busy} onClick={onApply}>
        Refresh visual properties on loaded nodes
      </button>
      {busy && <button onClick={onCancel}>Cancel visual calculation</button>}
      <p>
        Evaluation uses the real isolated query engine and its existing limits.
        Refresh after a new sample/query. Results are transient, appear in
        inspection and can be grouped; definitions save with a named project.
      </p>
    </div>
  );
}

export function DisplayLabels({
  style,
  onChange,
}: {
  style: import("./types").Appearance;
  onChange: (s: import("./types").Appearance) => void;
}) {
  const [display, setDisplay] = useState(style.displayTemplate || ""),
    [subtitle, setSubtitle] = useState(style.subtitleTemplate || "");
  useEffect(() => {
    setDisplay(style.displayTemplate || "");
    setSubtitle(style.subtitleTemplate || "");
  }, [style.displayTemplate, style.subtitleTemplate]);
  return (
    <>
      <label className="field-label">
        Display label template
        <textarea
          rows={3}
          maxLength={2000}
          placeholder="{name} · {id}"
          value={display}
          onChange={(e) => setDisplay(e.target.value)}
        />
      </label>
      <label className="field-label">
        Sub-display label template
        <textarea
          rows={2}
          maxLength={2000}
          placeholder="{city|upper}"
          value={subtitle}
          onChange={(e) => setSubtitle(e.target.value)}
        />
      </label>
      <button
        onClick={() =>
          onChange({
            ...style,
            displayTemplate: display || null,
            subtitleTemplate: subtitle || null,
          })
        }
      >
        Save label templates
      </button>
      <p className="small muted">
        {
          "Combine {name} {id}, spaces and literal text. Filters: {name|upper}, {name|lower}, {name|trim}. Templates can also reference evaluated virtual properties."
        }
      </p>
    </>
  );
}
