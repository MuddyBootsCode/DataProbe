import { describe, expect, it } from "vitest";
import { friendlyError } from "./ErrorText";

describe("friendlyError", () => {
  it("explains version mismatches and keeps the raw text", () => {
    const raw =
      "unknown field `prompt`, expected one of `id`, `name` at line 92 column 16";
    expect(friendlyError(raw)).toEqual({
      text: "This file or saved setting was written by a different Probe version.",
      detail: raw,
    });
    expect(
      friendlyError("Error: Unknown operation: neighbor-compile").text,
    ).toMatch(/just start web/);
    expect(
      friendlyError("Source session changed; reopen this view").text,
    ).toMatch(/reopened elsewhere/);
  });
  it("leaves other messages unchanged", () => {
    expect(friendlyError("Query timed out")).toEqual({
      text: "Query timed out",
    });
  });
});
