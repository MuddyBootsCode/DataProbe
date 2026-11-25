import { describe, it, expect } from "vitest";
import { isCapitalised, sortByCase } from "./sidebar-lists";

describe("sortByCase", () => {
  it("puts lowercase names first, then capitalised, A–Z within each, keeping case", () => {
    const names = [
      "people",
      "KNOWS",
      "companies",
      "WORKS_AT",
      "accounts",
      "Purchased",
      "orders",
      "PLACED",
      "_meta",
    ];
    expect(
      sortByCase(names.map((name) => ({ name }))).map((t) => t.name),
    ).toEqual([
      "_meta",
      "accounts",
      "companies",
      "orders",
      "people",
      "KNOWS",
      "PLACED",
      "Purchased",
      "WORKS_AT",
    ]);
  });

  it("does not reorder the input", () => {
    const items = [{ name: "b" }, { name: "A" }, { name: "a" }];
    sortByCase(items);
    expect(items.map((t) => t.name)).toEqual(["b", "A", "a"]);
  });

  it("treats names starting with a digit or symbol as lowercase", () => {
    expect(isCapitalised("2024_sales")).toBe(false);
    expect(isCapitalised("Éclair")).toBe(true);
  });
});
