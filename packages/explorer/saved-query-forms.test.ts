import { expect, it } from "vitest";
import { parameterNames, checkedParameters } from "./saved-query-forms";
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
