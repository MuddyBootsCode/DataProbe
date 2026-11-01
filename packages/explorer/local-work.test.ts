import { expect, it } from "vitest";
import {
  csvRows,
  emptyLocalWork,
  escapeText,
  formatQuery,
  graphSvg,
  readLocalWork,
  sheetHtml,
} from "./local-work";
it("preserves query literals, quoted identifiers and comments while formatting", () => {
  const q =
    "MATCH (n:`RETURN`) WHERE n.name = 'RETURN MATCH' /* WHERE */ RETURN n // MATCH\nLIMIT 2";
  const formatted = formatQuery(q);
  expect(formatted).toContain("'RETURN MATCH'");
  expect(formatted).toContain("/* WHERE */");
  expect(formatted).toContain("`RETURN`");
  expect(formatted).toContain("\nWHERE");
  expect(formatted).toContain("// MATCH\nLIMIT");
});
it("rejects future or malformed imported work definitions", () => {
  expect(readLocalWork(emptyLocalWork()).version).toBe(1);
  expect(() => readLocalWork({ ...emptyLocalWork(), version: 2 })).toThrow();
  expect(() =>
    readLocalWork({ ...emptyLocalWork(), views: [{ id: "../../bad" }] }),
  ).toThrow();
});
it("exports untrusted text as inert content and protects CSV formula cells", () => {
  expect(escapeText('<script>"&')).toBe("&lt;script&gt;&quot;&amp;");
  expect(csvRows([{ x: "=WEBSERVICE(1)", id: "9007199254740993" }])).toContain(
    "'=WEBSERVICE(1)",
  );
  const graph: any = {
    nodes: [
      { id: "a", label: "Person", properties: { name: "<script>" }, key: "1" },
    ],
    edges: [],
  };
  expect(graphSvg(graph)).not.toContain("<script>");
  const source: any = {
    name: "example",
    sourceId: "s",
    workspace: { appearance: {} },
    tables: [],
    sampleScope: "Sample only",
  };
  const html = sheetHtml(
    {
      id: "x",
      name: "<img>",
      parameters: {},
      panels: [
        {
          id: "p",
          kind: "text",
          title: "Text",
          text: "<script>alert(1)</script>",
        },
      ],
    },
    {},
    source,
  );
  expect(html).toContain("Sample only");
  expect(html).not.toContain("<script>");
  expect(html).toContain("default-src 'none'");
});

it("does not split parameters and member references named after clauses", () => {
  expect(formatQuery("MATCH (n) RETURN n.limit LIMIT $limit")).toContain(
    "$limit",
  );
  expect(formatQuery("MATCH (n) RETURN n.match")).toContain("n.match");
});

import { readFileSync } from "node:fs";
import { editHandoff } from "./local-work";
it("exports the independent shared handoff fixture with exact keys", () => {
  const f = JSON.parse(
    readFileSync(
      new URL(
        "../../examples/contracts/hdc-local-edit-v1.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const source: any = {
    workspace: {
      etlLink: {
        follow: true,
        installationId: f.installationId,
        projectId: f.projectId,
        publicationId: f.publicationId,
      },
    },
  };
  const entity: any = {
    table: f.table,
    key: f.record.key,
    properties: f.record.properties,
  };
  expect(editHandoff(source, entity, "record")).toEqual(f);
  expect(() =>
    editHandoff({ workspace: {} } as any, entity, "record"),
  ).toThrow();
});

it("retains exact JSON parameters in portable query tabs", () => {
  const work = emptyLocalWork();
  const ids = "[9007199254740993]";
  work.tabs.push({
    id: "a1979167-3b72-4fe0-95d9-6a6ee5882471",
    name: "IDs",
    query: "MATCH (n:Person) WHERE n.id IN $ids RETURN n",
    parameters: { ids: { type: "json", value: ids } },
  });
  expect(
    readLocalWork(JSON.parse(JSON.stringify(work))).tabs[0].parameters.ids
      .value,
  ).toBe(ids);
});
