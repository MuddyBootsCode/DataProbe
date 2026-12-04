import { describe, expect, it } from "vitest";
import { embeddingColumns } from "./embeddings";
import type { Field, Source } from "./types";

const field = (name: string, dataType: string, child?: string): Field => ({
  name,
  dataType,
  nullable: true,
  children: child
    ? [{ name: "item", dataType: child, nullable: true, children: [] }]
    : [],
});

describe("embeddingColumns", () => {
  it("finds fixed-size float lists, with the node label of mapped tables", () => {
    const source = {
      tables: [
        {
          name: "people",
          path: "",
          version: 1,
          rows: 3,
          fields: [
            field("id", "Int64"),
            field("embedding", "FixedSizeList(768 x Float32)", "Float32"),
            field("tags", "List(Utf8)", "Utf8"),
            field("codes", "FixedSizeList(4 x Int32)", "Int32"),
            field("location", "FixedSizeList(2 x Float64)", "Float64"),
          ],
        },
        {
          name: "vectors",
          path: "",
          version: 1,
          rows: null,
          fields: [field("hv", "FixedSizeList(10000 x Float16)", "Float16")],
        },
      ],
      mapping: {
        nodes: [{ label: "Person", table: "people", key: "id" }],
        edges: [],
      },
    } as unknown as Source;
    expect(embeddingColumns(source)).toEqual([
      {
        table: "people",
        column: "embedding",
        dimension: 768,
        rows: 3,
        label: "Person",
      },
      {
        table: "vectors",
        column: "hv",
        dimension: 10000,
        rows: null,
        label: undefined,
      },
    ]);
  });
});
