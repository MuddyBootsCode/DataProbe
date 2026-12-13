import type { Appearance, Source } from "./types";
import { palette, typeStyle } from "./appearance";
export interface GraphStyle {
  version: number;
  id: string;
  name: string;
  palette: string[];
  appearance: Record<string, Appearance>;
}
/** Map coordinates name this source's columns, so a preset neither carries nor replaces them. */
function withoutCoordinates({
  latitude: _latitude,
  longitude: _longitude,
  ...style
}: Appearance): Appearance {
  return style;
}
/** Capture only graph presentation, without paths, queries, records, credentials or map columns. */
export function captureGraphStyle(source: Source, name: string): GraphStyle {
  const appearance = Object.fromEntries(
    (source.mapping?.nodes || []).map((n) => [
      n.label,
      withoutCoordinates(typeStyle(source, n.label)),
    ]),
  );
  const colors = [...new Set(Object.values(appearance).map((a) => a.color))];
  return {
    version: 1,
    id: crypto.randomUUID(),
    name: name.trim(),
    palette: colors.length ? colors.slice(0, 32) : [...palette],
    appearance,
  };
}
/** Match saved types by label; use the preset palette for other types, retain valid local display fields and keep local map columns. */
export function applyGraphStyle(
  source: Source,
  style: GraphStyle,
): Record<string, Appearance> {
  return Object.fromEntries(
    (source.mapping?.nodes || []).map((n, index) => {
      const current = typeStyle(source, n.label),
        saved = style.appearance[n.label];
      const next: Appearance = saved
        ? { ...withoutCoordinates(saved) }
        : { ...current, color: style.palette[index % style.palette.length] };
      if (current.latitude && current.longitude) {
        next.latitude = current.latitude;
        next.longitude = current.longitude;
      }
      const fields =
        source.tables.find((t) => t.name === n.table)?.fields || [];
      if (next.display && !fields.some((f) => f.name === next.display))
        next.display = n.display;
      return [n.label, next];
    }),
  );
}
