import { describe, expect, it } from "vitest";
import { friendlyError, rpcError, shownError } from "./ErrorText";

describe("friendlyError", () => {
  it("explains version mismatches and keeps the raw text", () => {
    const raw =
      "unknown field `prompt`, expected one of `id`, `name` at line 92 column 16";
    expect(friendlyError(raw)).toEqual({
      text: "This file or saved setting was written by a different DataProbe version.",
      detail: raw,
    });
    expect(
      friendlyError("Error: Unknown operation: neighbor-compile").text,
    ).toMatch(/just start web/);
    expect(
      friendlyError("Source session changed; reopen this view").text,
    ).toMatch(/reopened elsewhere/);
  });
  it("names a missing property without internal column names", () => {
    const raw =
      "Error: Query planning error: Failed to build projection: Schema error: No field named n__salary. Valid fields are n__id, n__name, n__age, n__city, n__external_id, person.id, person.name, person.age, person.city, person.external_id.";
    expect(friendlyError(raw)).toEqual({
      text: 'n has no property "salary". Its properties are: id, name, age, city, external_id.',
      detail: raw,
    });
    expect(
      friendlyError(
        "Schema error: No field named b__colour. Valid fields are a__id, b__id, b__make, vehicle.id, vehicle.make.",
      ).text,
    ).toBe('b has no property "colour". Its properties are: id, make.');
    const plain =
      "Schema error: No field named salary. Valid fields are person.id.";
    expect(friendlyError(plain)).toEqual({ text: plain });
  });
  it("names a missing property and the suggested one", () => {
    const raw =
      "Error: Query planning error: Failed to build projection: Schema error: No field named p__nope. Did you mean 'p__name'?.";
    expect(friendlyError(raw)).toEqual({
      text: 'p has no property "nope". Did you mean "name"?',
      detail: raw,
    });
    // A suggestion for another variable or a table column isn't one the user can type as-is.
    const other =
      "Schema error: No field named p__nope. Did you mean 'person.name'?.";
    expect(friendlyError(other)).toEqual({ text: other });
  });
  it("leaves other messages unchanged", () => {
    expect(friendlyError("Query timed out")).toEqual({
      text: "Query timed out",
    });
  });
});

describe("rpcError", () => {
  it("keeps an engine error's fields and shows its own text", () => {
    const error = rpcError({
      error: "Syntax error at line 1, column 17: expected ')', found 'RETURN'",
      kind: "syntax",
      line: 1,
      column: 17,
    });
    expect([error.kind, error.line, error.column]).toEqual(["syntax", 1, 17]);
    expect(shownError(error)).toEqual({
      text: "Syntax error at line 1, column 17: expected ')', found 'RETURN'",
      detail: undefined,
    });
  });
  it("shows other errors as before", () => {
    expect(String(rpcError({ error: "Source closed" }))).toBe(
      "Error: Source closed",
    );
    expect(shownError(rpcError("Desktop string"))).toBe(
      "Error: Desktop string",
    );
    expect(rpcError({}).message).toBe("Request failed");
  });
});
