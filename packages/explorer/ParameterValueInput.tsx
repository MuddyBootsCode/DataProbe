import type { QueryParameter } from "./types";
/** Keep exact values as text across authoring, run dialogs and editor bindings. */
export function ParameterValueInput({
  parameter,
  onChange,
  label,
  autoFocus = false,
  disabled = false,
  required = false,
  min,
  max,
}: {
  parameter: QueryParameter;
  onChange: (value: string) => void;
  label: string;
  autoFocus?: boolean;
  disabled?: boolean;
  required?: boolean;
  min?: string;
  max?: string;
}) {
  const shared = {
    "aria-label": label,
    autoFocus,
    disabled: disabled || parameter.type === "null",
    required,
    value: parameter.value,
    onChange: (
      e: React.ChangeEvent<
        HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      >,
    ) => onChange(e.target.value),
  };
  if (parameter.type === "boolean")
    return (
      <select {...shared}>
        <option value="">Choose true or false</option>
        <option value="true">true</option>
        <option value="false">false</option>
      </select>
    );
  if (parameter.type === "json")
    return (
      <textarea
        {...shared}
        rows={3}
        placeholder={'[1, 2, 3] or {"name": "Ada"}'}
      />
    );
  return (
    <input
      {...shared}
      value={parameter.type === "null" ? "null" : parameter.value}
      type={parameter.type === "number" ? "number" : "text"}
      inputMode={parameter.type === "integer" ? "numeric" : undefined}
      min={min}
      max={max}
      step="any"
    />
  );
}
