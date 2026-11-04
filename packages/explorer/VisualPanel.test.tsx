import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { VisualPanel, exampleExpression } from "./VisualPanel";
import type { Source } from "./types";

it("shows nested physical fields without pre-filling a property absent from the source", () => {
  const source: Source = {
    sourceId: "research",
    sessionId: "research-session",
    name: "Research schema",
    path: "/data/research",
    diagnostic: null,
    mapping: {
      version: 1,
      nodes: [{ label: "Person", table: "people", key: "id", display: null }],
      edges: [],
    },
    tables: [
      {
        name: "people",
        path: "/data/research/people.lance",
        version: 1,
        rows: 0,
        fields: [
          {
            name: "research",
            dataType: "Struct",
            nullable: false,
            children: [
              {
                name: "publications",
                dataType: "Int64",
                nullable: false,
                children: [],
              },
            ],
          },
        ],
      },
    ],
    workspace: { revision: 0, mapping: null, appearance: {} },
  };
  const html = renderToStaticMarkup(
    <VisualPanel
      source={source}
      appliedCount={0}
      busy={false}
      onChange={() => {}}
      onApply={() => {}}
      onCancel={() => {}}
    />,
  );
  expect(html).toContain("n.research, n.research.publications");
  expect(html).not.toContain("n.age");
  expect(html).toMatch(/<textarea[^>]*><\/textarea>/);
  expect(html).toMatch(/<button disabled="">Add virtual property<\/button>/);
});

it("builds the expression example from the type's own fields", () => {
  const field = (name: string, dataType: string) => ({
    name,
    dataType,
    nullable: false,
    children: [],
  });
  expect(
    exampleExpression([field("id", "Int64"), field("age", "Int64")], "id"),
  ).toBe("CASE WHEN n.age < 30 THEN 'Under 30' ELSE '30 and over' END");
  expect(
    exampleExpression([field("id", "Int64"), field("name", "Utf8")], "id"),
  ).toBe("toUpper(n.name)");
  expect(exampleExpression([])).toBe("");
});
