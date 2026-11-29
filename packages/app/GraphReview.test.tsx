// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GraphReview, type ReviewDraft } from "./GraphReview";
import type { Source, Table } from "./types";

const table = (name: string, columns: string[]): Table => ({
  name,
  path: `/data/${name}.lance`,
  version: 1,
  rows: 2,
  fields: columns.map((name) => ({
    name,
    dataType: "Utf8",
    nullable: false,
    children: [],
  })),
});
const source: Source = {
  sessionId: "session",
  sourceId: "source",
  name: "Example",
  path: "/data",
  diagnostic: null,
  tables: [
    table("people", ["code"]),
    table("payments", ["payer", "payee", "record_id"]),
  ],
  mapping: {
    version: 1,
    nodes: [{ table: "people", label: "Person", key: "code", display: null }],
    edges: [
      {
        table: "payments",
        label: "PAYS",
        source: "payer",
        target: "payee",
        sourceType: "Person",
        targetType: "Person",
      },
    ],
  },
  workspace: { revision: 0, mapping: null, appearance: {} },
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
});
const button = (text: string) =>
  [...container.querySelectorAll("button")].find(
    (b) => b.textContent === text,
  )!;
async function render(
  rpc: ReturnType<typeof vi.fn>,
  initial?: ReviewDraft,
  value = source,
  validated = false,
  onClose = vi.fn(),
) {
  const accepted = vi.fn();
  await act(async () =>
    root.render(
      <GraphReview
        source={value}
        rpc={rpc}
        initial={initial}
        onAccepted={accepted}
        onClose={onClose}
        validated={validated}
      />,
    ),
  );
  return accepted;
}

describe("editable graph review", () => {
  it("summarizes a checked mapping without scanning again and closes without replacing the graph", async () => {
    const rpc = vi.fn();
    const onClose = vi.fn();
    const accepted = await render(rpc, undefined, source, true, onClose);
    expect(rpc).not.toHaveBeenCalled();
    expect(container.textContent).toContain(
      "1 node table · 1 relationship table",
    );
    expect(
      [
        ...container.querySelectorAll<HTMLDetailsElement>(".review-table"),
      ].every((d) => !d.open),
    ).toBe(true);
    await act(async () => button("Done").click());
    expect(onClose).toHaveBeenCalledOnce();
    expect(accepted).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });
  it("expands an unresolved new table and requires a role before opening", async () => {
    const value = {
      ...source,
      tables: [...source.tables, table("notes", ["text"])],
    };
    const rpc = vi.fn(async () => ({ mapping: source.mapping }));
    await render(rpc, undefined, value, true);
    expect(
      container.querySelector<HTMLDetailsElement>('[data-table="notes"]')!.open,
    ).toBe(true);
    expect(
      container.querySelector<HTMLDetailsElement>('[data-table="people"]')!
        .open,
    ).toBe(false);
    expect(container.textContent).toContain("1 table needs a choice");
    expect(
      container.querySelector(".review-table")!.getAttribute("data-table"),
    ).toBe("notes");
    expect(button("Open graph").disabled).toBe(true);
    const select = container.querySelector<HTMLSelectElement>(
      '[aria-label="notes role"]',
    )!;
    await act(async () => {
      select.value = "exclude";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(button("Open graph").disabled).toBe(false);
    expect(container.textContent).toContain("1 excluded");
  });
  it("asks the user to check an endpoint guess until they pick another type", async () => {
    const value = {
      ...source,
      tables: [...source.tables, table("teams", ["code"])],
      mapping: null,
    };
    const mapping = {
      ...source.mapping!,
      nodes: [
        ...source.mapping!.nodes,
        { table: "teams", label: "Team", key: "code", display: null },
      ],
    };
    await render(
      vi.fn(),
      {
        mapping,
        validationId: "token",
        findings: [],
        guesses: [
          {
            table: "payments",
            column: "payee",
            nodeType: "Person",
            candidates: ["Person", "Team"],
            reason: "smallest",
          },
        ],
      },
      value,
    );
    const payments = container.querySelector<HTMLDetailsElement>(
      '[data-table="payments"]',
    )!;
    expect(payments.open).toBe(true);
    expect(payments.textContent).toContain("Check this guess");
    expect(payments.textContent).toContain(
      "payee could point to Person, Team. DataProbe chose Person because it is the smallest table holding every sampled value.",
    );
    const select = container.querySelector<HTMLSelectElement>(
      '[aria-label="payments target type"]',
    )!;
    await act(async () => {
      select.value = "Team";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(payments.textContent).not.toContain("Check this guess");
    expect(payments.textContent).not.toContain("could point to");
  });
  it("applies pasted mapping JSON and rejects malformed text", async () => {
    await render(vi.fn(), undefined, source, true);
    const box = container.querySelector<HTMLTextAreaElement>(
      '[aria-label="Graph mapping JSON"]',
    )!;
    const paste = async (text: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          "value",
        )!.set!.call(box, text);
        box.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => button("Apply JSON").click());
    };
    expect(button("Apply JSON").disabled).toBe(true);
    await paste("{not json");
    expect(container.textContent).toContain("SyntaxError");
    expect(box.value).toBe("{not json");
    const renamed = {
      ...source.mapping!,
      nodes: [{ ...source.mapping!.nodes[0], label: "Member" }],
    };
    await paste(JSON.stringify(renamed));
    expect(container.textContent).toContain("Node · Member");
    expect(JSON.parse(box.value).nodes[0].label).toBe("Member");
    expect(button("Apply JSON").disabled).toBe(true);
  });
  it("recognizes a reverted optional record-key edit without reopening the graph", async () => {
    const rpc = vi.fn(),
      onClose = vi.fn();
    await render(rpc, undefined, source, true, onClose);
    const select = container.querySelector<HTMLSelectElement>(
      '[aria-label="payments Record identity (optional)"]',
    )!;
    await act(async () => {
      select.value = "record_id";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(button("Open graph")).toBeDefined();
    await act(async () => {
      select.value = "";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => button("Done").click());
    expect(onClose).toHaveBeenCalledOnce();
    expect(rpc).not.toHaveBeenCalled();
  });
  it("still checks imported JSON at the backend when known fields match the saved mapping", async () => {
    const rpc = vi.fn(async () => {
      throw new Error("Unsupported mapping field");
    });
    const accepted = await render(rpc, undefined, source, true);
    const file = {
      size: 100,
      text: async () =>
        JSON.stringify({ ...source.mapping, unsupported: true }),
    };
    const input = container.querySelector<HTMLInputElement>(
      '[aria-label="Import mapping JSON"]',
    )!;
    Object.defineProperty(input, "files", { value: [file] });
    await act(async () =>
      input.dispatchEvent(new Event("change", { bubbles: true })),
    );
    await act(async () => button("Open graph").click());
    expect(container.textContent).toContain("Unsupported mapping field");
    expect(rpc).toHaveBeenCalledWith("review-validate", expect.anything());
    expect(accepted).not.toHaveBeenCalled();
  });
  it("explains why excluding every table cannot open a graph", async () => {
    const rpc = vi.fn();
    await render(rpc, undefined, source, true);
    for (const table of ["people", "payments"]) {
      const select = container.querySelector<HTMLSelectElement>(
        `[aria-label="${table} role"]`,
      )!;
      await act(async () => {
        select.value = "exclude";
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
    }
    expect(button("Open graph").disabled).toBe(true);
    expect(container.textContent).toContain("Choose at least one node table");
    expect(rpc).not.toHaveBeenCalled();
  });
  it("focuses a complete new candidate while leaving established mappings collapsed", async () => {
    const value = {
      ...source,
      tables: [...source.tables, table("events", ["code"])],
    };
    const mapping = {
      ...source.mapping!,
      nodes: [
        ...source.mapping!.nodes,
        { label: "Event", table: "events", key: "code", display: null },
      ],
    };
    const rpc = vi.fn(async () => ({ mapping }));
    await render(rpc, undefined, value, true);
    expect(
      container.querySelector<HTMLDetailsElement>('[data-table="events"]')!
        .open,
    ).toBe(true);
    expect(
      container.querySelector<HTMLDetailsElement>('[data-table="payments"]')!
        .open,
    ).toBe(false);
    expect(button("Open graph").disabled).toBe(false);
    expect(
      container.querySelector('[data-table="events"] > summary')!.textContent,
    ).toContain("New table");
    expect(
      container.querySelector(".review-table")!.getAttribute("data-table"),
    ).toBe("events");
  });
  it("lets users choose a record key and validates/opens in one action", async () => {
    const rpc = vi.fn(async (op: string, _body?: Record<string, unknown>) =>
      op === "review-discover"
        ? { mapping: source.mapping }
        : op === "review-validate"
          ? { findings: [], validationId: "checked" }
          : source,
    );
    const accepted = await render(rpc);
    const select = container.querySelector<HTMLSelectElement>(
      '[aria-label="payments Record identity (optional)"]',
    )!;
    expect(select.value).toBe("");
    const row = container.querySelector<HTMLDetailsElement>(
      '[data-table="payments"]',
    )!;
    expect(row.open).toBe(false);
    await act(async () => row.querySelector("summary")!.click());
    const options = row.querySelector<HTMLDetailsElement>(".review-options")!;
    expect(options.open).toBe(false);
    await act(async () => options.querySelector("summary")!.click());
    expect(options.open).toBe(true);
    await act(async () => {
      select.value = "record_id";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => button("Open graph").click());
    const validation = rpc.mock.calls.find(([op]) => op === "review-validate")!;
    expect((validation[1] as any).mapping.edges[0].key).toBe("record_id");
    expect(rpc).toHaveBeenCalledWith("review-accept", {
      validationId: "checked",
    });
    expect(accepted).toHaveBeenCalledOnce();
  });
  it("renders findings by structured table identity and requires explicit warning acknowledgement", async () => {
    const finding = {
      kind: "missing-endpoint" as const,
      table: "payments",
      column: "payer",
      message: "An independently worded diagnostic",
      examples: ["unknown"],
    };
    const rpc = vi.fn(async () => source);
    const accepted = await render(rpc, {
      mapping: source.mapping!,
      findings: [finding],
      validationId: "warning",
    });
    expect(
      container.querySelector('[data-table="payments"]')!.textContent,
    ).toContain(finding.message);
    expect(container.textContent).toContain('"unknown"');
    expect(container.textContent!.split(finding.message).length - 1).toBe(1);
    expect(
      container
        .querySelector('[data-table="payments"] .review-warning')!
        .getAttribute("role"),
    ).toBe("status");
    expect(
      container.querySelector<HTMLDetailsElement>('[data-table="payments"]')!
        .open,
    ).toBe(true);
    expect(
      container.querySelector(".review-table")!.getAttribute("data-table"),
    ).toBe("payments");
    expect(accepted).not.toHaveBeenCalled();
    await act(async () => button("Open graph with warnings").click());
    expect(rpc).toHaveBeenCalledWith("review-accept", {
      validationId: "warning",
      acknowledgeWarnings: true,
    });
    expect(accepted).toHaveBeenCalledOnce();
  });
  it("expands the table with a blocking identity issue after validation", async () => {
    const finding = {
      kind: "duplicate-key" as const,
      table: "people",
      column: "code",
      message: "Duplicate identities",
      examples: ["alice"],
    };
    const rpc = vi.fn(async (op: string) =>
      op === "review-discover"
        ? { mapping: source.mapping }
        : { findings: [finding] },
    );
    await render(rpc);
    await act(async () => button("Open graph").click());
    expect(
      container.querySelector<HTMLDetailsElement>('[data-table="people"]')!
        .open,
    ).toBe(true);
    expect(
      container
        .querySelector('[data-table="people"] .form-error')!
        .getAttribute("role"),
    ).toBe("alert");
    expect(container.textContent).toContain("1 identity issue to resolve");
    expect(rpc.mock.calls.some(([op]) => op === "review-accept")).toBe(false);
  });
  it("invalidates a validation token when the mapping changes", async () => {
    const rpc = vi.fn(async (op: string, _body?: Record<string, unknown>) =>
      op === "review-validate"
        ? { findings: [], validationId: "new-check" }
        : source,
    );
    await render(rpc, {
      mapping: source.mapping!,
      findings: [],
      validationId: "old-check",
    });
    const select = container.querySelector<HTMLSelectElement>(
      '[aria-label="payments Record identity (optional)"]',
    )!;
    await act(async () => {
      select.value = "record_id";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(button("Open graph")).toBeDefined();
    await act(async () => button("Open graph").click());
    expect(rpc).not.toHaveBeenCalledWith("review-accept", {
      validationId: "old-check",
    });
    expect(rpc).toHaveBeenCalledWith("review-accept", {
      validationId: "new-check",
    });
  });
});
