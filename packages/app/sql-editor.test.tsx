// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProbeApp } from "./ProbeApp";
import type { Provider, QueryLanguage, QueryResult, Source } from "./types";

vi.mock("./GraphCanvas", () => ({
  GraphCanvas: () => <div>Graph canvas</div>,
}));
vi.mock("./EmbeddingView", () => ({
  EmbeddingView: () => <div>Embedding view</div>,
}));
vi.mock("./QueryEditor", () => ({
  QueryEditor: ({
    value,
    language = "cypher",
    mark,
    onChange,
  }: {
    value: string;
    language?: QueryLanguage;
    mark?: {
      query: string;
      line: number;
      column: number;
      message: string;
    } | null;
    onChange: (value: string) => void;
  }) => (
    <div>
      <textarea
        aria-label={language === "sql" ? "SQL query" : "Cypher query"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {mark && mark.query === value && (
        <span data-testid="editor-mark">
          {mark.line}:{mark.column}:{mark.message}
        </span>
      )}
    </div>
  ),
}));

const source: Source = {
  sessionId: "accepted",
  sourceId: "demo-source",
  name: "demo",
  path: "/data/demo",
  diagnostic: null,
  tables: [
    {
      name: "people",
      path: "/data/demo/people.lance",
      rows: 24,
      version: 1,
      fields: [
        { name: "id", dataType: "Int64", nullable: false, children: [] },
        { name: "name", dataType: "Utf8", nullable: false, children: [] },
        {
          name: "external_id",
          dataType: "Int64",
          nullable: false,
          children: [],
        },
      ],
    },
    {
      name: "knows",
      path: "/data/demo/knows.lance",
      rows: 26,
      version: 1,
      fields: [
        { name: "edge_id", dataType: "Int64", nullable: false, children: [] },
        { name: "src", dataType: "Int64", nullable: false, children: [] },
        { name: "dst", dataType: "Int64", nullable: false, children: [] },
      ],
    },
  ],
  mapping: {
    version: 1,
    nodes: [{ label: "Person", table: "people", key: "id", display: "name" }],
    edges: [
      {
        label: "KNOWS",
        table: "knows",
        key: "edge_id",
        source: "src",
        target: "dst",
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
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const tab = (name: "Cypher" | "SQL") =>
  [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
    (b) => b.textContent?.trim() === name,
  )!;

const button = (name: string) =>
  [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim() === name,
  )!;

const setTextarea = async (el: HTMLTextAreaElement, value: string) => {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!.set!;
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
};

function mockProvider(
  onQuery: (request: Record<string, unknown>) => Promise<QueryResult>,
) {
  const rpc = vi.fn(async (request: Record<string, unknown>) => {
    switch (request.op) {
      case "settings":
        return {
          theme: "system",
          nodeLimit: 500,
          nodeDistance: 30,
          embeddingBudgetMib: 512,
        };
      case "sources":
        return {
          root: "/data",
          sources: [{ name: "demo", path: "/data/demo" }],
        };
      case "open":
        return source;
      case "review-status":
        return { validated: true, newTables: [] };
      case "sample":
        return { nodes: [], edges: [], truncated: false };
      case "query":
        return onQuery(request);
      default:
        return null;
    }
  });
  return { rpc, provider: { mode: "Chrome", rpc } as Provider };
}

async function openDemo(provider: Provider) {
  await act(async () => root.render(<ProbeApp provider={provider} />));
  await act(async () => {
    button("Explore demo").click();
  });
}

it("switches between Cypher and SQL tabs while preserving separate drafts", async () => {
  const { provider } = mockProvider(async () => ({
    requestId: "r1",
    fields: [],
    rows: [],
    graph: { nodes: [], edges: [], truncated: false },
    truncated: false,
    elapsedMs: 1,
    totalRows: 0,
  }));
  await openDemo(provider);

  const cypherBox = () =>
    container.querySelector<HTMLTextAreaElement>('[aria-label="Cypher query"]');
  const sqlBox = () =>
    container.querySelector<HTMLTextAreaElement>('[aria-label="SQL query"]');

  expect(tab("Cypher").getAttribute("aria-selected")).toBe("true");
  expect(tab("SQL").getAttribute("aria-selected")).toBe("false");
  expect(cypherBox()).not.toBeNull();
  expect(sqlBox()).toBeNull();

  await setTextarea(cypherBox()!, "MATCH (p:Person) RETURN p LIMIT 3");

  await act(async () => {
    tab("SQL").click();
  });
  expect(tab("SQL").getAttribute("aria-selected")).toBe("true");
  expect(sqlBox()!.value).toContain("SELECT *");
  expect(sqlBox()!.value).toContain("FROM people");

  await setTextarea(sqlBox()!, "SELECT id, name FROM people LIMIT 5");

  await act(async () => {
    tab("Cypher").click();
  });
  expect(cypherBox()!.value).toBe("MATCH (p:Person) RETURN p LIMIT 3");

  await act(async () => {
    tab("SQL").click();
  });
  expect(sqlBox()!.value).toBe("SELECT id, name FROM people LIMIT 5");
});

it("runs equivalent SQL queries (scalar count, join, GRAPH_TABLE) through the SQL tab", async () => {
  const queries: Array<{
    name: string;
    sql: string;
    result: QueryResult;
    expectGraph: boolean;
  }> = [
    {
      name: "scalar count (equivalent to MATCH (p:Person) RETURN count(*) AS total)",
      sql: "SELECT COUNT(*) AS total FROM people",
      result: {
        requestId: "r-count",
        fields: [
          { name: "total", dataType: "Int64", nullable: false, children: [] },
        ],
        rows: [{ total: "24" }],
        graph: { nodes: [], edges: [], truncated: false },
        truncated: false,
        elapsedMs: 3,
        totalRows: 1,
      },
      expectGraph: false,
    },
    {
      name: "SQL JOIN (equivalent to MATCH (p:Person)-[r:KNOWS]->(f) RETURN p.name, f.name LIMIT 5)",
      sql: "SELECT a.name AS person, b.name AS friend FROM people a JOIN knows k ON a.id = k.src JOIN people b ON b.id = k.dst LIMIT 5",
      result: {
        requestId: "r-join",
        fields: [
          { name: "person", dataType: "Utf8", nullable: false, children: [] },
          { name: "friend", dataType: "Utf8", nullable: false, children: [] },
        ],
        rows: [{ person: "Ada", friend: "Grace" }],
        graph: { nodes: [], edges: [], truncated: false },
        truncated: false,
        elapsedMs: 4,
        totalRows: 1,
      },
      expectGraph: false,
    },
    {
      name: "GRAPH_TABLE entity return (equivalent to MATCH (a:Person)-[r:KNOWS]->(b:Person) RETURN a, r, b LIMIT 5)",
      sql: "SELECT * FROM GRAPH_TABLE (MATCH (a:Person)-[r:KNOWS]->(b:Person) COLUMNS (a, r, b)) LIMIT 5",
      result: {
        requestId: "r-graph",
        fields: [
          { name: "a", dataType: "Node", nullable: false, children: [] },
          {
            name: "r",
            dataType: "Relationship",
            nullable: false,
            children: [],
          },
          { name: "b", dataType: "Node", nullable: false, children: [] },
        ],
        rows: [{ a: { type: "Person", properties: { name: "Ada" } } }],
        graph: {
          nodes: [
            {
              id: "p1",
              label: "Person",
              table: "people",
              key: "1",
              properties: { name: "Ada" },
              source: null,
              target: null,
            },
          ],
          edges: [],
          truncated: false,
        },
        truncated: false,
        elapsedMs: 5,
        totalRows: 1,
      },
      expectGraph: true,
    },
  ];

  let nextIndex = 0;
  const { rpc, provider } = mockProvider(
    async () => queries[nextIndex++].result,
  );
  await openDemo(provider);
  await act(async () => {
    tab("SQL").click();
  });

  for (const item of queries) {
    const sqlBox = container.querySelector<HTMLTextAreaElement>(
      '[aria-label="SQL query"]',
    )!;
    await setTextarea(sqlBox, item.sql);
    await act(async () => {
      button("Run query").click();
    });
    const lastCall = [...rpc.mock.calls]
      .reverse()
      .find(([req]) => req.op === "query")?.[0];
    expect(lastCall).toMatchObject({
      op: "query",
      language: "sql",
      query: item.sql,
    });
    if (item.expectGraph) {
      expect(container.textContent).toContain("SQL result");
    } else {
      expect(container.textContent).toContain("1 rows");
    }
  }
});

it("loads SQL history into the SQL editor and formats it as SQL from the Tools menu", async () => {
  const { provider } = mockProvider(async () => ({
    requestId: "r1",
    fields: [],
    rows: [],
    graph: { nodes: [], edges: [], truncated: false },
    truncated: false,
    elapsedMs: 1,
    totalRows: 0,
  }));
  // jsdom has no modal dialogs; opening one is all this test needs.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  await openDemo(provider);
  const sqlBox = () =>
    container.querySelector<HTMLTextAreaElement>('[aria-label="SQL query"]');
  await act(async () => {
    tab("SQL").click();
  });
  await setTextarea(sqlBox()!, "select 1 as one -- where x");
  await act(async () => {
    button("Run query").click();
  });
  await act(async () => {
    tab("Cypher").click();
  });
  await act(async () => {
    container
      .querySelector<HTMLButtonElement>('[aria-label="Query sessions"]')!
      .click();
  });
  await act(async () => {
    button("Load execution definition").click();
  });
  expect(tab("SQL").getAttribute("aria-selected")).toBe("true");
  expect(sqlBox()!.value).toBe("select 1 as one -- where x");
  await act(async () => {
    button("Format current query").click();
  });
  // Cypher rules would turn the comment's "where" into a real WHERE clause.
  expect(sqlBox()!.value).toBe("SELECT 1 AS one -- where x");
});

it("formats SQL queries and marks SQL syntax errors in the editor", async () => {
  const { provider } = mockProvider(async () => {
    throw Object.assign(
      new Error("Expected expression at Line: 1, Column: 8"),
      {
        kind: "syntax",
        line: 1,
        column: 8,
      },
    );
  });
  await openDemo(provider);
  await act(async () => {
    tab("SQL").click();
  });

  const sqlBox = container.querySelector<HTMLTextAreaElement>(
    '[aria-label="SQL query"]',
  )!;
  await setTextarea(sqlBox, "select id from people where id > 1 limit 5");
  await act(async () => {
    button("Format query").click();
  });
  expect(sqlBox.value).toBe("SELECT id\nFROM people\nWHERE id > 1\nLIMIT 5");

  await setTextarea(sqlBox, "SELECT FROM people");
  await act(async () => {
    button("Run query").click();
  });
  expect(
    container.querySelector('[data-testid="editor-mark"]')?.textContent,
  ).toBe("1:8:Expected expression at Line: 1, Column: 8");
});

it("shows Cypher/SQL Query Results headers, top-right Table View button, and system-default theme toggle", async () => {
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q === "(prefers-color-scheme: light)",
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  const { rpc, provider } = mockProvider(async (req) =>
    req.language === "sql"
      ? {
          requestId: "r-sql",
          fields: [
            { name: "total", dataType: "Int64", nullable: false, children: [] },
          ],
          rows: [{ total: "24" }],
          graph: { nodes: [], edges: [], truncated: false },
          truncated: false,
          elapsedMs: 2,
          totalRows: 1,
        }
      : {
          requestId: "r-cypher",
          fields: [
            { name: "n", dataType: "Node", nullable: false, children: [] },
          ],
          rows: [{ n: { type: "Person", properties: { name: "Ada" } } }],
          graph: {
            nodes: [
              {
                id: "p1",
                label: "Person",
                table: "people",
                key: "1",
                properties: { name: "Ada" },
                source: null,
                target: null,
              },
            ],
            edges: [],
            truncated: false,
          },
          truncated: false,
          elapsedMs: 2,
          totalRows: 1,
        },
  );
  await openDemo(provider);

  // Defaults to system light theme and offers segmented Light / Dark toggle.
  expect(button("Light").getAttribute("aria-pressed")).toBe("true");
  expect(button("Dark").getAttribute("aria-pressed")).toBe("false");
  await act(async () => {
    button("Dark").click();
  });
  expect(
    rpc.mock.calls.some(
      ([req]) =>
        req.op === "settings" &&
        (req.settings as { theme?: string } | undefined)?.theme === "dark",
    ),
  ).toBe(true);

  // Run Cypher query -> Graph view shows top-right "Table View" button -> switches to "Cypher Query Results".
  await act(async () => {
    button("Run query").click();
  });
  expect(button("Table View")).toBeDefined();
  await act(async () => {
    button("Table View").click();
  });
  expect(container.querySelector("h1")?.textContent).toBe(
    "Cypher Query Results",
  );
  expect(button("Back to graph")).toBeDefined();

  // Switch to SQL and run -> table view header updates to "SQL Query Results".
  await act(async () => {
    tab("SQL").click();
  });
  await act(async () => {
    button("Run query").click();
  });
  expect(container.querySelector("h1")?.textContent).toBe("SQL Query Results");
});

it.skip("Cypher-only anonymous undirected variable-length path expansion without SQL equivalent", () => {
  // Variable-length anonymous undirected path expressions like `MATCH p = (a)-[*1..3]-(b) RETURN p`
  // do not have a direct standard SQL equivalent outside Cypher / GRAPH_TABLE.
});
