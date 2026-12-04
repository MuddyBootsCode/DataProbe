import type { Source } from "./types";

export interface EmbeddingColumn {
  table: string;
  column: string;
  dimension: number;
  rows: number | null;
  /** The node label when the table is a mapped node table. */
  label?: string;
}

/** Columns the embedding viewer can show: fixed-size lists of at least eight floats
 * (shorter ones are usually coordinates).
 * The core checks the type again before it reads anything. */
export function embeddingColumns(source: Source): EmbeddingColumn[] {
  return source.tables.flatMap((table) =>
    table.fields.flatMap((field) => {
      const size = Number(/^FixedSizeList\((\d+) x /.exec(field.dataType)?.[1]);
      const float = /^Float(16|32|64)$/.test(field.children[0]?.dataType ?? "");
      if (!(size >= 8 && float)) return [];
      const label = source.mapping?.nodes.find(
        (n) => n.table === table.name,
      )?.label;
      return [
        {
          table: table.name,
          column: field.name,
          dimension: size,
          rows: table.rows,
          label,
        },
      ];
    }),
  );
}

/** Eight categorical hues in fixed order, checked for colour-blind separation on each theme's canvas. */
export const groupPalette = {
  light: [
    "#2a78d6",
    "#eb6834",
    "#1baf7a",
    "#eda100",
    "#e87ba4",
    "#008300",
    "#6250d6",
    "#e34948",
  ],
  dark: [
    "#3987e5",
    "#d95926",
    "#199e70",
    "#c98500",
    "#d55181",
    "#0ca30c",
    "#9085e9",
    "#e66767",
  ],
};
