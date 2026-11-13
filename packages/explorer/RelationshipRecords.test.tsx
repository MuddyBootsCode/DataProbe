// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RelationshipRecords } from "./Explorer";
import type { Entity } from "./types";

const entity = (id: string): Entity => ({
  id,
  label: "PAYS",
  table: "payments",
  key: ["alice", "bob"],
  properties: {},
  source: "alice",
  target: "bob",
});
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
});
const page = (value: string) => ({ rows: [{ amount: value }], totalRows: 1 });

describe("underlying relationship records", () => {
  it("ignores a stale page when selection changes before the read completes", async () => {
    let resolveFirst!: (value: unknown) => void;
    const first = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    const rpc = vi.fn(async (_op: string, body?: Record<string, unknown>) =>
      body?.id === "first" ? first : page("current"),
    );
    await act(async () =>
      root.render(
        <RelationshipRecords key="first" entity={entity("first")} rpc={rpc} />,
      ),
    );
    expect(container.textContent).toContain("Loading records");
    await act(async () =>
      root.render(
        <RelationshipRecords
          key="second"
          entity={entity("second")}
          rpc={rpc}
        />,
      ),
    );
    expect(container.textContent).toContain("current");
    await act(async () => resolveFirst(page("stale")));
    expect(container.textContent).not.toContain("stale");
    expect(rpc.mock.calls.every(([op]) => op === "relationship-records")).toBe(
      true,
    );
  });
  it("pages and selects individual original records", async () => {
    const rpc = vi.fn(async (_op: string, body?: Record<string, unknown>) => ({
      rows:
        body?.offset === 100
          ? [{ amount: "last" }]
          : Array.from({ length: 100 }, (_, i) => ({ amount: `amount-${i}` })),
      totalRows: 101,
    }));
    await act(async () =>
      root.render(<RelationshipRecords entity={entity("group")} rpc={rpc} />),
    );
    const select = container.querySelector("select")!;
    await act(async () => {
      select.value = "1";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.textContent).toContain("amount-1");
    await act(async () =>
      [...container.querySelectorAll("button")]
        .find((b) => b.textContent === "Next 100")!
        .click(),
    );
    expect(rpc).toHaveBeenLastCalledWith(
      "relationship-records",
      expect.objectContaining({ id: "group", offset: 100 }),
    );
    expect(container.textContent).toContain("Record 101");
    expect(container.textContent).toContain("last");
  });
});
