import type { StyleSpecification } from "maplibre-gl";

/**
 * A label-free basemap style. Text labels would need glyph files and icons a
 * sprite sheet; neither is bundled, and nothing may be fetched.
 *
 * Layers name both the Protomaps basemap schema (earth, water, landcover,
 * roads, boundaries) and the OpenMapTiles schema (water, landcover,
 * transportation, boundary), so a chosen file from either family draws.
 * Only layers whose source layer the file lists in its metadata are kept.
 *
 * Protomaps files draw land as `earth` polygons over open water, so the
 * background is water; OpenMapTiles files only draw water, so it is land.
 */
export function basemapStyle(
  tiles: string | null,
  theme: "light" | "dark",
  sourceLayers?: string[],
): StyleSpecification {
  const earthLayer = !sourceLayers || sourceLayers.includes("earth");
  const c =
    theme === "light"
      ? {
          land: "#EFEDE6",
          water: "#C9D6DE",
          green: "#E2E6D6",
          road: "#FFFFFF",
          boundary: "#A8A5B0",
        }
      : {
          land: "#17161C",
          water: "#0B1620",
          green: "#18201A",
          road: "#2A2932",
          boundary: "#4A4855",
        };
  const style: StyleSpecification = {
    version: 8,
    sources: {},
    layers: [
      {
        id: "background",
        type: "background",
        paint: { "background-color": tiles && earthLayer ? c.water : c.land },
      },
    ],
  };
  if (!tiles) return style;
  style.sources.basemap = { type: "vector", url: tiles };
  const vector = { source: "basemap" } as const;
  const layers: StyleSpecification["layers"] = [
    {
      id: "earth",
      type: "fill",
      ...vector,
      "source-layer": "earth",
      paint: { "fill-color": c.land },
    },
    {
      id: "landcover",
      type: "fill",
      ...vector,
      "source-layer": "landcover",
      paint: { "fill-color": c.green, "fill-opacity": 0.6 },
    },
    {
      id: "water",
      type: "fill",
      ...vector,
      "source-layer": "water",
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: { "fill-color": c.water },
    },
    {
      id: "roads",
      type: "line",
      ...vector,
      "source-layer": "roads",
      filter: [
        "in",
        ["get", "kind"],
        ["literal", ["highway", "major_road", "medium_road"]],
      ],
      paint: {
        "line-color": c.road,
        "line-width": ["interpolate", ["linear"], ["zoom"], 4, 0.4, 12, 2],
      },
    },
    {
      id: "transportation",
      type: "line",
      ...vector,
      "source-layer": "transportation",
      filter: [
        "in",
        ["get", "class"],
        ["literal", ["motorway", "trunk", "primary", "secondary"]],
      ],
      paint: {
        "line-color": c.road,
        "line-width": ["interpolate", ["linear"], ["zoom"], 4, 0.4, 12, 2],
      },
    },
    {
      id: "boundaries",
      type: "line",
      ...vector,
      "source-layer": "boundaries",
      paint: {
        "line-color": c.boundary,
        "line-width": ["match", ["get", "kind"], "country", 1, 0.5],
        "line-dasharray": [3, 2],
      },
    },
    {
      id: "boundary",
      type: "line",
      ...vector,
      "source-layer": "boundary",
      filter: ["<=", ["to-number", ["get", "admin_level"]], 4],
      paint: {
        "line-color": c.boundary,
        "line-width": 0.8,
        "line-dasharray": [3, 2],
      },
    },
  ];
  style.layers.push(
    ...layers.filter(
      (layer) =>
        !sourceLayers ||
        !("source-layer" in layer) ||
        sourceLayers.includes(layer["source-layer"] as string),
    ),
  );
  return style;
}

/** Map attribution is shown as plain text: a link would navigate the app's own window away. */
export function plainAttribution(html: unknown): string {
  if (typeof html !== "string") return "";
  const text = html
    .replace(/<[^>]*>/g, " ")
    .replace(/&copy;/gi, "©")
    .replace(/&amp;/gi, "&")
    .replace(/&[a-z]+;|&#\d+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.slice(0, 300);
}

export const OSM_ATTRIBUTION = "© OpenStreetMap contributors";
