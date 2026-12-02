// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SchemaTables, tablePositions, visibleColumns } from "./SchemaTables";
import { schemaTables } from "./schema-graph";
import type { Field, Source } from "./types";

const int = (name: string, nullable = false): Field => ({
  name,
  dataType: "Int64",
  nullable,
  children: [],
});
const table = (name: string, fields: Field[]) => ({
  name,
  path: `/data/${name}.lance`,
  version: 1,
  rows: 3,
  fields,
});
const source: Source = {
  sessionId: "s",
  sourceId: "data",
  name: "data",
  path: "/data",
  diagnostic: null,
  tables: [
    table("PERSON", [int("id"), { ...int("name"), dataType: "Utf8" }]),
    table("HAS_LOCATION", [int("src"), int("dst"), int("since", true)]),
    table("LOCATION", [int("id")]),
    table("notes", [int("id")]),
  ],
  mapping: {
    version: 1,
    nodes: [
      { label: "Person", table: "PERSON", key: "id", display: null },
      { label: "Location", table: "LOCATION", key: "id", display: null },
    ],
    edges: [
      {
        label: "HAS_LOCATION",
        table: "HAS_LOCATION",
        source: "src",
        target: "dst",
        sourceType: "person",
        targetType: "Location",
      },
    ],
  },
  workspace: {
    revision: 0,
    mapping: null,
    appearance: {},
    review: {
      inventory: {},
      checks: {},
      excluded: ["notes"],
      warnings: [
        {
          kind: "missing-endpoint",
          table: "HAS_LOCATION",
          column: "dst",
          nodeType: "Location",
          message: "HAS_LOCATION.dst: 1 of 3 values are not in LOCATION.id",
          examples: [9],
        },
      ],
    },
  },
};

it("connects each endpoint column to its node type's key", () => {
  const { tables, links } = schemaTables(source);
  expect(tables.map((t) => t.name)).toEqual([
    "PERSON",
    "HAS_LOCATION",
    "LOCATION",
  ]);
  expect(
    links.map((l) => [l.end, l.from.column, l.to.table, l.warnings.length]),
  ).toEqual([
    ["source", "src", "PERSON", 0],
    ["target", "dst", "LOCATION", 1],
  ]);
  const edge = tables[1];
  expect(edge.detail).toBe("Person → Location · grouped by endpoints");
  expect(edge.columns.some((c) => c.key)).toBe(false);
  expect(tables[0].columns[0]).toMatchObject({ name: "id", key: true });
  expect(
    schemaTables(source, true).tables.find((t) => t.name === "notes"),
  ).toMatchObject({ role: "unmapped", columns: [{ key: false }] });
});

it("lays relationship tables out between their endpoints", () => {
  const { tables, links } = schemaTables(source, true);
  const p = tablePositions(
    tables.map((t) => ({ name: t.name, role: t.role, height: 100 })),
    links,
  );
  expect(p.PERSON.x).toBeLessThan(p.HAS_LOCATION.x);
  expect(p.HAS_LOCATION.x).toBeLessThan(p.LOCATION.x);
  expect(p.notes.y).toBeGreaterThan(p.PERSON.y);
});

it("collapses wide tables but keeps key and endpoint columns", () => {
  const wide = {
    name: "wide",
    role: "relationship" as const,
    rows: 1,
    columns: Array.from({ length: 20 }, (_, i) => ({
      name: `c${i}`,
      dataType: "Int64",
      nullable: false,
      nested: false,
      key: false,
      references: i === 19 ? { table: "PERSON", column: "id" } : undefined,
    })),
  };
  const { rows, hidden } = visibleColumns(wide, false);
  expect(rows).toHaveLength(12);
  expect(rows.at(-1)?.name).toBe("c19");
  expect(hidden).toBe(8);
  expect(visibleColumns(wide, true).hidden).toBe(0);
});

let container: HTMLDivElement, root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it("draws links, selects by keyboard and saves dragged positions", async () => {
  const onSelect = vi.fn();
  await act(async () =>
    root.render(
      <SchemaTables
        source={source}
        scope="test"
        unmapped={false}
        selected={null}
        onSelect={onSelect}
      />,
    ),
  );
  const links = [...container.querySelectorAll("[data-link]")];
  expect(links.map((l) => l.getAttribute("data-link"))).toEqual([
    "HAS_LOCATION.src->PERSON.id",
    "HAS_LOCATION.dst->LOCATION.id",
  ]);
  expect(links[1].classList.contains("warned")).toBe(true);
  // Arrowheads land where the relationship arrives: PERSON (x 0) → HAS_LOCATION (x 380) → LOCATION (x 760).
  const ends = links.map((l) => [
    l.querySelector("circle")!.getAttribute("cx"),
    l.querySelector(".erd-link-head")!.getAttribute("d")!.split(" ")[0],
  ]);
  expect(ends).toEqual([
    ["250", "M380"],
    ["630", "M760"],
  ]);
  expect(links[0].querySelector("title")!.textContent).toBe(
    "PERSON.id → HAS_LOCATION.src",
  );
  expect(container.querySelector('[data-table="notes"]')).toBeNull();

  const header = container.querySelector(
    '[aria-label="Inspect HAS_LOCATION (HAS_LOCATION)"]',
  )!;
  await act(async () =>
    header.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    ),
  );
  expect(onSelect).toHaveBeenCalledWith("relationship", "HAS_LOCATION");

  const person = container.querySelector('[data-table="PERSON"]')!;
  await act(async () => {
    person.dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true, clientX: 0, clientY: 0 }),
    );
    window.dispatchEvent(
      new MouseEvent("pointermove", { clientX: 50, clientY: 20 }),
    );
    window.dispatchEvent(new MouseEvent("pointerup"));
  });
  expect(
    JSON.parse(localStorage.getItem("schema-tables:test")!).positions,
  ).toEqual({ PERSON: { x: 50, y: 20 } });
  expect(onSelect).toHaveBeenCalledTimes(1);

  const render = async (value: Source) => {
    await act(async () => root.unmount());
    root = createRoot(container);
    await act(async () =>
      root.render(
        <SchemaTables
          source={value}
          scope="test"
          unmapped={false}
          selected={null}
          onSelect={onSelect}
        />,
      ),
    );
    return container
      .querySelector('[data-table="PERSON"]')!
      .getAttribute("transform");
  };
  expect(await render(source)).toBe("translate(50 20)");
  // A changed mapping starts again from the automatic layout.
  const renamed = structuredClone(source);
  renamed.mapping!.nodes[0].label = "Human";
  expect(await render(renamed)).toBe("translate(0 0)");
});
