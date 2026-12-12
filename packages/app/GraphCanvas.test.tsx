// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GraphCanvas } from "./GraphCanvas";
import type { Entity, Graph, Source } from "./types";

// Keep the real canvas controller and action menu; replace only canvas rendering.
vi.mock("react-force-graph-2d", () => ({
  default: ({
    graphData,
    onNodeRightClick,
    onNodeDragEnd,
  }: {
    graphData: Graph;
    onNodeRightClick: (node: Entity, event: MouseEvent) => void;
    onNodeDragEnd: (node: Entity & { x?: number; y?: number }) => void;
  }) => (
    <>
      <button
        onClick={() =>
          onNodeRightClick(graphData.nodes[0], new MouseEvent("contextmenu"))
        }
      >
        Open node menu
      </button>
      <button
        onClick={() =>
          onNodeDragEnd(Object.assign(graphData.nodes[0], { x: 120, y: 90 }))
        }
      >
        Drag node
      </button>
    </>
  ),
}));
const source: Source = {
  sessionId: "test",
  sourceId: "test",
  name: "test",
  path: "/test",
  diagnostic: null,
  tables: [],
  mapping: null,
  workspace: { revision: 0, mapping: null, appearance: {} },
};
const graph: Graph = {
  nodes: ["a", "b", "c"].map((id) => ({
    id,
    label: "Person",
    table: "people",
    key: id,
    properties: {},
    source: null,
    target: null,
  })),
  edges: [],
  truncated: false,
};
let container: HTMLDivElement, root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear();
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private callback: ResizeObserverCallback) {}
      observe() {
        this.callback(
          [{ contentRect: { width: 800, height: 600 } } as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        );
      }
      disconnect() {}
    },
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
async function openMenu(ids: string[]) {
  const findPath = vi.fn();
  await act(async () =>
    root.render(
      <GraphCanvas
        graph={graph}
        source={source}
        selected={null}
        selectedIds={ids}
        onSelect={() => {}}
        theme="dark"
        onFindPath={findPath}
      />,
    ),
  );
  await act(async () =>
    container.querySelector<HTMLButtonElement>("button")!.click(),
  );
  return findPath;
}
it("keeps Find path available alongside actions on two selected nodes", async () => {
  const findPath = await openMenu(["a", "b"]);
  expect(
    container.querySelector('[role="menu"][aria-label="Selection of 2"]'),
  ).not.toBeNull();
  expect(
    container.querySelector('[aria-label="Expand all · 2"]'),
  ).not.toBeNull();
  const path = container.querySelector(
    '[role="menuitem"][aria-label="Find path"]',
  );
  expect(path).not.toBeNull();
  expect(path!.getAttribute("aria-disabled")).toBe("false");
  await act(async () =>
    path!.dispatchEvent(new MouseEvent("click", { bubbles: true })),
  );
  expect(findPath).toHaveBeenCalledWith(["a", "b"]);
  expect(container.querySelector('[role="menu"]')).toBeNull();
});
it.each([{ ids: ["a"] }, { ids: ["a", "b", "c"] }])(
  "disables Find path for selection $ids",
  async ({ ids }) => {
    const findPath = await openMenu(ids);
    const path = container.querySelector(
      '[role="menuitem"][aria-label^="Find path:"]',
    );
    expect(path).not.toBeNull();
    expect(path!.getAttribute("aria-disabled")).toBe("true");
    await act(async () =>
      path!.dispatchEvent(new MouseEvent("click", { bubbles: true })),
    );
    expect(findPath).not.toHaveBeenCalled();
  },
);

it("drags into a new positions map so Undo keeps the old pins", async () => {
  const before = { b: { x: 1, y: 2 } };
  const onPositionsChange = vi.fn();
  await act(async () =>
    root.render(
      <GraphCanvas
        graph={graph}
        source={source}
        selected={null}
        selectedIds={[]}
        onSelect={() => {}}
        theme="dark"
        restoredPositions={before}
        onPositionsChange={onPositionsChange}
      />,
    ),
  );
  await act(async () =>
    [...container.querySelectorAll("button")]
      .find((b) => b.textContent === "Drag node")!
      .click(),
  );
  expect(before).toEqual({ b: { x: 1, y: 2 } });
  expect(onPositionsChange).toHaveBeenCalledWith({
    a: { x: 120, y: 90 },
    b: { x: 1, y: 2 },
  });
});
