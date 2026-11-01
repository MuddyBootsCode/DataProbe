import { useState } from "react";
import type { Entity, QueryParameters, SavedQuery } from "./types";
import { checkedParameters, formFields } from "./saved-query-forms";
/** The same form is used by library and canvas actions; backend constraints are checked again on Run. */
export function QueryPrompt({
  saved,
  node,
  onRun,
  onCancel,
}: {
  saved: SavedQuery;
  node?: Entity | null;
  onRun: (values: QueryParameters) => void;
  onCancel: () => void;
}) {
  const fields = formFields(saved);
  const [values, setValues] = useState<QueryParameters>(() =>
      Object.fromEntries(
        Object.entries(fields).map(([name, s]) => [
          name,
          { type: s.type, value: saved.parameters[name]?.value ?? "" },
        ]),
      ),
    ),
    [error, setError] = useState("");
  return (
    <form
      className="query-prompt"
      onSubmit={(e) => {
        e.preventDefault();
        try {
          onRun(checkedParameters(saved, values, node));
        } catch (e) {
          setError(String(e));
        }
      }}
    >
      <p className="muted">{saved.name}</p>
      {node && (
        <p>
          Selected {node.label} · {String(node.key)}
        </p>
      )}
      {Object.entries(fields).map(([name, s]) => (
        <label key={name}>
          {s.title || name}
          <small>
            ${name} · {s.type}
          </small>
          <input
            autoFocus={name === Object.keys(fields)[0]}
            required={
              s.type === "string" ? (s.minLength ?? 0) > 0 : s.type !== "null"
            }
            type={s.type === "number" ? "number" : "text"}
            inputMode={s.type === "integer" ? "numeric" : undefined}
            min={s.min}
            max={s.max}
            minLength={s.minLength}
            maxLength={s.maxLength}
            step="any"
            value={values[name]?.value || ""}
            onChange={(e) =>
              setValues({
                ...values,
                [name]: { type: s.type, value: e.target.value },
              })
            }
          />
          {(s.min !== undefined || s.max !== undefined) && (
            <small>
              Allowed: {s.min ?? "no minimum"} to {s.max ?? "no maximum"}
            </small>
          )}
        </label>
      ))}
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="primary">
          Run saved query
        </button>
      </div>
    </form>
  );
}
