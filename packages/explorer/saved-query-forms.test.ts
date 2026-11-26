import { expect, it } from "vitest";
import {
  parameterNames,
  checkedParameters,
  nodeQueryDraft,
} from "./saved-query-forms";
it("detects real parameters and keeps exact integer bounds", () => {
  expect(
    parameterNames(
      "MATCH (a) WHERE a.name=$name RETURN '$ignored' // $alsoIgnored\n LIMIT $limit",
    ),
  ).toEqual(["name", "limit"]);
  const saved: any = {
    query: "RETURN $wide",
    parameters: {},
    prompt: {
      title: "Value",
      fields: {
        wide: { title: "Wide key", type: "integer", min: "9007199254740993" },
      },
    },
  };
  expect(() =>
    checkedParameters(saved, {
      wide: { type: "integer", value: "9007199254740992" },
    }),
  ).toThrow();
  expect(
    checkedParameters(saved, {
      wide: { type: "integer", value: "9007199254740993" },
    }).wide.value,
  ).toBe("9007199254740993");
});
it("validates Unicode length and requires context for node-bound parameters", () => {
  const s: any = {
    query: "RETURN $name",
    parameters: {},
    prompt: {
      title: "Name",
      fields: {
        name: { title: "Name", type: "string", minLength: 2, maxLength: 3 },
      },
    },
  };
  expect(
    checkedParameters(s, { name: { type: "string", value: "😊é" } }).name.value,
  ).toBe("😊é");
  expect(() =>
    checkedParameters(
      { ...s, nodeType: "Person", query: "RETURN $nodeKey" },
      {},
    ),
  ).toThrow();
});

import { validateFormDefinition } from "./saved-query-forms";
it("rejects invalid authoring bounds before save", () => {
  const s: any = {
    query: "RETURN $n",
    parameters: {},
    prompt: {
      title: "Value",
      fields: { n: { title: "N", type: "number", min: "10", max: "5" } },
    },
  };
  expect(() => validateFormDefinition(s)).toThrow("minimum");
  s.prompt.fields.n = {
    title: "N",
    type: "integer",
    max: "9223372036854775808",
  };
  expect(() => validateFormDefinition(s)).toThrow("64 bits");
});

it("retains exact JSON text and supports explicit nullable and boolean parameters", () => {
  const saved: any = {
    query: "RETURN $ids, $name, $enabled",
    parameters: {},
    prompt: {
      title: "Filter",
      fields: {
        ids: { title: "IDs", type: "json" },
        name: { title: "Name", type: "string", allowNull: true, minLength: 1 },
        enabled: { title: "Enabled", type: "boolean" },
      },
    },
  };
  const values: any = {
    ids: { type: "json", value: "[9007199254740993]" },
    name: { type: "null", value: "" },
    enabled: { type: "boolean", value: "false" },
  };
  const result = checkedParameters(saved, values);
  expect(result.ids.value).toBe("[9007199254740993]");
  expect(result.name).toEqual({ type: "null", value: "" });
  expect(result.enabled.value).toBe("false");
  expect(() =>
    checkedParameters(saved, {
      ...values,
      enabled: { type: "boolean", value: "yes" },
    }),
  ).toThrow("true or false");
  expect(() =>
    checkedParameters(saved, {
      ...values,
      ids: { type: "json", value: "true" },
    }),
  ).toThrow("list or object");
  expect(() =>
    checkedParameters(saved, {
      ...values,
      ids: { type: "json", value: "[broken]" },
    }),
  ).toThrow("JSON");
  saved.prompt.fields.name.allowNull = false;
  expect(() => checkedParameters(saved, values)).toThrow("null is not allowed");
});
it("rejects parameter names differing only by case", () => {
  expect(() =>
    validateFormDefinition({
      query: "RETURN $name, $Name",
      parameters: {},
    } as any),
  ).toThrow("case");
});
it("drafts a node query on the mapped key, quoting awkward names", () => {
  expect(
    nodeQueryDraft({
      label: "Person",
      table: "people",
      key: "id",
      display: null,
    }),
  ).toBe("MATCH (n:Person) WHERE n.id = $nodeKey RETURN n");
  expect(
    nodeQueryDraft({
      label: "Lab Group",
      table: "t",
      key: "a`b",
      display: null,
    }),
  ).toBe("MATCH (n:`Lab Group`) WHERE n.`a``b` = $nodeKey RETURN n");
});
