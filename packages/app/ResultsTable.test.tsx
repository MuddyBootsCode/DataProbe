// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ResultsTable, shownTab, type ResultsTab } from "./ResultsTable";
import type { Entity, Graph, QueryResult, Source } from "./types";

const source = {
  sessionId: "s",
  sourceId: "data",
  name: "data",
  path: "/data",
  diagnostic: null,
  tables: [],
  mapping: {
    version: 1,
    nodes: [
      { label: "Person", table: "people", key: "id", display: "name" },
      { label: "Vehicle", table: "vehicles", key: "id", display: "model" },
    ],
    edges: [],
  },
  workspace: { appearance: {} },
} as unknown as Source;
const person = (id: string, name: string, born: string): Entity => ({
  id,
  label: "Person",
  table: "people",
  key: id,
  properties: { name, born },
  source: null,
  target: null,
});
const graph: Graph = {
  nodes: [
    person("1", "Ada", "9007199254740993"),
    person("2", "Bob", "9007199254740992"),
    {
      ...person("3", "", ""),
      label: "Vehicle",
      properties: { model: "Mini" },
    },
  ],
  edges: [],
  truncated: false,
};
const result: QueryResult = {
  requestId: "r",
  fields: [
    { name: "name", dataType: "Utf8", nullable: true, children: [] },
    { name: "age", dataType: "Int64", nullable: true, children: [] },
  ],
  rows: [{ name: "Ada", age: "36" }],
  rowNumbers: [7],
  matchedRows: 1,
  totalRows: 24,
  graph,
  truncated: false,
  elapsedMs: 3,
  records: { search: "ad", conditions: [], sort: null },
};

let container: HTMLDivElement, root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

async function render(
  tab: ResultsTab,
  props: Partial<Parameters<typeof ResultsTable>[0]> = {},
) {
  const handlers = {
    onPage: vi.fn(),
    onAddRule: vi.fn(),
    onTab: vi.fn(),
    onSelect: vi.fn(),
    onInspectRow: vi.fn(),
  };
  await act(async () =>
    root.render(
      <ResultsTable
        source={source}
        result={result}
        graph={graph}
        loaded={graph}
        tab={tab}
        rules={[]}
        search=""
        page={0}
        selectedRow={null}
        {...handlers}
        {...props}
      />,
    ),
  );
  return handlers;
}
const input = (label: string) =>
  container.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
async function type(element: HTMLInputElement, text: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    setter.call(element, text);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const press = (element: HTMLElement) =>
  act(async () => {
    element.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });
const click = (element: Element) =>
  act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

describe("query results table", () => {
  it("picks the tab it can show", () => {
    const empty = { ...graph, nodes: [] };
    expect(shownTab("records", null, graph)).toBe("nodes");
    expect(shownTab("nodes", result, empty)).toBe("records");
    expect(shownTab("edges", result, graph)).toBe("edges");
  });

  it("sends Records search, sort and column filters to the page op", async () => {
    vi.useFakeTimers();
    const { onPage } = await render("records");
    expect(container.textContent).toContain("1 of 24 rows retained");
    expect(input("Inspect row 7")).not.toBeNull();

    await type(input("Search retained rows"), "ada");
    expect(onPage).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(300));
    expect(onPage).toHaveBeenLastCalledWith(0, {
      search: "ada",
      conditions: [],
      sort: null,
    });

    // Each later action carries everything asked for so far.
    await click(input("Sort by age"));
    expect(onPage).toHaveBeenLastCalledWith(0, {
      search: "ada",
      conditions: [],
      sort: { field: "age", descending: false },
    });

    const filter = input("Filter age");
    await type(filter, ">30");
    await press(filter);
    expect(onPage).toHaveBeenLastCalledWith(0, {
      search: "ada",
      conditions: [{ field: "age", operator: "greater", value: "30" }],
      sort: { field: "age", descending: false },
    });
    expect(onPage).toHaveBeenCalledTimes(3);
  });

  it("keeps a filter applied while an earlier page read is pending", async () => {
    // onPage never updates the result, as while a response is still in flight.
    const { onPage } = await render("records");
    const filter = input("Filter age");
    await type(filter, ">30");
    await act(async () =>
      filter.dispatchEvent(new FocusEvent("focusout", { bubbles: true })),
    );
    await click(input("Sort by name"));
    expect(onPage).toHaveBeenLastCalledWith(0, {
      search: "ad",
      conditions: [{ field: "age", operator: "greater", value: "30" }],
      sort: { field: "name", descending: false },
    });
  });

  it("waits for a changed filter's first page before paging", async () => {
    const large = { ...result, matchedRows: 240, totalRows: 240 };
    const { onPage } = await render("records", { result: large });
    const next = () =>
      [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "Next",
      )!;
    expect(next().disabled).toBe(false);
    const filter = input("Filter age");
    await type(filter, ">30");
    await press(filter);
    expect(next().disabled).toBe(true);
    const sent = onPage.mock.lastCall![1];
    await render("records", {
      result: { ...large, records: sent, matchedRows: 120 },
    });
    expect(next().disabled).toBe(false);
  });

  it("shows a filter whose page arrives after the table was remounted", async () => {
    const { onPage } = await render("records");
    const filter = input("Filter age");
    await type(filter, ">30");
    await press(filter);
    const sent = onPage.mock.lastCall![1];
    // Switching tabs unmounts Records before the page arrives.
    await render("nodes");
    await render("records");
    expect(input("Filter age").value).toBe("");
    await render("records", { result: { ...result, records: sent } });
    expect(input("Filter age").value).toBe(">30");
  });

  it("restores the accepted query when a page read fails", async () => {
    const failed = vi.fn(async () => false);
    await render("records", {
      result: { ...result, matchedRows: 240, totalRows: 240 },
      onPage: failed,
    });
    const filter = input("Filter age");
    await type(filter, ">30");
    await press(filter);
    expect(failed).toHaveBeenCalledTimes(1);
    expect(input("Filter age").value).toBe("");
    const next = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "Next",
    )!;
    expect(next.disabled).toBe(false);
  });

  it("drops the previous search when a new query result arrives", async () => {
    await render("records");
    expect(input("Search retained rows").value).toBe("ad");
    await render("records", {
      result: { ...result, requestId: "next", records: undefined },
    });
    expect(input("Search retained rows").value).toBe("");
    expect(container.textContent).toContain("24 rows retained");
  });

  it("shows one type's properties as sortable columns and adds shared conditions", async () => {
    const { onAddRule } = await render("nodes");
    expect(container.textContent).toContain("Properties");
    const picker = container.querySelector<HTMLSelectElement>(
      '[aria-label="Node type"]',
    )!;
    await act(async () => {
      picker.value = "Person";
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.textContent).not.toContain("Mini");
    expect(input("Filter born")).not.toBeNull();

    const names = () =>
      [...container.querySelectorAll("tbody tr td:first-child")].map(
        (cell) => cell.textContent,
      );
    await click(input("Sort by born"));
    expect(names()).toEqual(["Bob", "Ada"]);
    await click(input("Sort by born"));
    expect(names()).toEqual(["Ada", "Bob"]);

    const filter = input("Filter born");
    await type(filter, "<9007199254740993");
    await press(filter);
    expect(onAddRule).toHaveBeenCalledWith({
      field: "born",
      operator: "less",
      value: "9007199254740993",
    });
    // The condition now lives in the Filters menu: the box empties, and leaving it adds nothing.
    expect(filter.value).toBe("");
    await act(async () =>
      filter.dispatchEvent(new FocusEvent("focusout", { bubbles: true })),
    );
    expect(onAddRule).toHaveBeenCalledTimes(1);
  });

  it("shows all types again when the picked type leaves the loaded graph", async () => {
    await render("nodes");
    const picker = () =>
      container.querySelector<HTMLSelectElement>('[aria-label="Node type"]')!;
    await act(async () => {
      picker().value = "Person";
      picker().dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(input("Filter born")).not.toBeNull();
    // Undo view restores a graph with no Person nodes.
    const vehicles = { ...graph, nodes: graph.nodes.slice(2) };
    await render("nodes", { graph: vehicles, loaded: vehicles });
    expect(picker().value).toBe("");
    expect(container.textContent).toContain("Mini");
  });

  it("counts filtered entities against the loaded graph", async () => {
    await render("nodes", {
      graph: { ...graph, nodes: graph.nodes.slice(0, 1) },
    });
    expect(container.textContent).toContain("Nodes · 1 of 3");
  });
});
