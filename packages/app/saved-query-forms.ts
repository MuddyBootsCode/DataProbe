import type {
  Entity,
  NodeMapping,
  ParameterSpec,
  QueryParameters,
  SavedQuery,
} from "./types";
/** Scan parameter references without mistaking strings, quoted names or comments for input fields. */
export function parameterNames(query: string): string[] {
  const names = new Set<string>();
  let quote = "",
    comment = "";
  for (let i = 0; i < query.length; i++) {
    const c = query[i],
      n = query[i + 1];
    if (comment) {
      if (comment === "line" && c === "\n") comment = "";
      else if (comment === "block" && c === "*" && n === "/") {
        comment = "";
        i++;
      }
      continue;
    }
    if (quote) {
      if (c === "\\") {
        i++;
        continue;
      }
      if (c === quote) {
        if (n === quote) i++;
        else quote = "";
      }
      continue;
    }
    if (c === "/" && n === "/") {
      comment = "line";
      i++;
      continue;
    }
    if (c === "/" && n === "*") {
      comment = "block";
      i++;
      continue;
    }
    if ("'\"`".includes(c)) {
      quote = c;
      continue;
    }
    if (c === "$") {
      const m = query.slice(i + 1).match(/^[A-Za-z_][A-Za-z0-9_]*/);
      if (m) {
        names.add(m[0]);
        i += m[0].length;
      }
    }
  }
  return [...names];
}
export function formFields(saved: SavedQuery): Record<string, ParameterSpec> {
  return Object.fromEntries(
    parameterNames(saved.query)
      .filter((n) => !(n === "nodeKey" && saved.nodeType))
      .map((name) => [
        name,
        saved.prompt?.fields[name] || {
          title: name,
          type: saved.parameters[name]?.type || "string",
        },
      ]),
  );
}
export function checkedParameters(
  saved: SavedQuery,
  values: QueryParameters,
  node?: Entity | null,
): QueryParameters {
  const result: QueryParameters = Object.create(null);
  for (const [name, spec] of Object.entries(formFields(saved))) {
    const current = values[name] ?? saved.parameters[name];
    const value = current?.value ?? "";
    if (current?.type === "null" && spec.type !== "null" && !spec.allowNull)
      throw new Error(`${spec.title}: null is not allowed`);
    if (spec.allowNull && current?.type === "null") {
      result[name] = { type: "null", value: "" };
      continue;
    }
    if (new TextEncoder().encode(value).length > 16384)
      throw new Error(`${spec.title}: value exceeds 16 KiB`);
    if (spec.type === "string") {
      const length = Array.from(value).length;
      if (length < (spec.minLength ?? 0) || length > (spec.maxLength ?? 16384))
        throw new Error(
          `${spec.title}: use ${spec.minLength ?? 0}–${spec.maxLength ?? 16384} characters`,
        );
    } else if (spec.type === "integer") {
      if (!/^-?\d+$/.test(value))
        throw new Error(`${spec.title}: enter a whole number`);
      const n = BigInt(value);
      if (
        n < -9223372036854775808n ||
        n > 9223372036854775807n ||
        (spec.min !== undefined && n < BigInt(spec.min)) ||
        (spec.max !== undefined && n > BigInt(spec.max))
      )
        throw new Error(`${spec.title}: value is outside the allowed range`);
    } else if (spec.type === "number") {
      const n = Number(value);
      if (
        !value.trim() ||
        !Number.isFinite(n) ||
        (spec.min !== undefined && n < Number(spec.min)) ||
        (spec.max !== undefined && n > Number(spec.max))
      )
        throw new Error(
          `${spec.title}: enter a number within the allowed range`,
        );
    }
    if (spec.type === "boolean" && !["true", "false"].includes(value))
      throw new Error(`${spec.title}: choose true or false`);
    if (spec.type === "null" && value !== "")
      throw new Error(`${spec.title}: null has no text value`);
    if (spec.type === "json") {
      let parsed;
      try {
        parsed = JSON.parse(value);
      } catch {
        throw new Error(`${spec.title}: enter a JSON list or object`);
      }
      if (!parsed || typeof parsed !== "object")
        throw new Error(`${spec.title}: enter a JSON list or object`);
    }
    result[name] = { type: spec.type, value };
  }
  // The caller binds $nodeKey from the key column's type, which only it can see.
  if (needsNode(saved) && (!node || node.label !== saved.nodeType))
    throw new Error(`Run this query from a ${saved.nodeType} node`);
  return result;
}

/** A node-type query that reads `$nodeKey` runs only from a node of that type. */
export function needsNode(query: SavedQuery) {
  return !!query.nodeType && parameterNames(query.query).includes("nodeKey");
}

/** Authoring errors stay in the editor instead of becoming a failed background save. */
export function validateFormDefinition(saved: SavedQuery) {
  const names = parameterNames(saved.query).map((n) => n.toLowerCase());
  if (new Set(names).size !== names.length)
    throw new Error("Parameter names cannot differ only by case");
  for (const [name, s] of Object.entries(formFields(saved))) {
    if (s.type === "integer" || s.type === "number") {
      const read = (v: string) => {
        if (s.type === "integer") {
          if (!/^-?\d+$/.test(v))
            throw new Error(`${name}: bounds must be integers`);
          const n = BigInt(v);
          if (n < -9223372036854775808n || n > 9223372036854775807n)
            throw new Error(`${name}: integer bound exceeds 64 bits`);
          return n;
        }
        const n = Number(v);
        if (!v.trim() || !Number.isFinite(n))
          throw new Error(`${name}: bounds must be finite numbers`);
        return n;
      };
      const lo = s.min === undefined ? undefined : read(s.min),
        hi = s.max === undefined ? undefined : read(s.max);
      if (lo !== undefined && hi !== undefined && lo > hi)
        throw new Error(`${name}: minimum exceeds maximum`);
    }
    for (const n of [s.minLength, s.maxLength])
      if (n !== undefined && (!Number.isInteger(n) || n < 0 || n > 16384))
        throw new Error(`${name}: length limit must be 0–16384`);
    if (
      s.minLength !== undefined &&
      s.maxLength !== undefined &&
      s.minLength > s.maxLength
    )
      throw new Error(`${name}: minimum length exceeds maximum`);
  }
}
/** Starter for a type's first saved query: the clicked node, matched by its mapped key. */
export function nodeQueryDraft(node: NodeMapping): string {
  const name = (s: string) =>
    /^[A-Za-z_][A-Za-z0-9_]*$/.test(s) ? s : `\`${s.replaceAll("`", "``")}\``;
  return `MATCH (n:${name(node.label)}) WHERE n.${name(node.key)} = $nodeKey RETURN n`;
}
