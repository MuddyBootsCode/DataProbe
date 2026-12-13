import { describe, expect, it } from "vitest";
import {
  centroid,
  entityCoordinate,
  fitZoom,
  mapCamera,
  MAX_LATITUDE,
  numericType,
  project,
  unproject,
  validCoordinate,
  WORLD_SIZE,
} from "./map";
import { layoutPositions } from "./layouts";
import { basemapStyle, plainAttribution } from "./map-style";
import type { Entity, Graph } from "./types";

describe("coordinate validation", () => {
  it("accepts WGS84 degrees as numbers or numeric text", () => {
    expect(validCoordinate(47.6, -122.3)).toEqual({ lat: 47.6, lon: -122.3 });
    expect(validCoordinate("45.5", " -122.6 ")).toEqual({
      lat: 45.5,
      lon: -122.6,
    });
    expect(validCoordinate(90, 180)).toEqual({ lat: 90, lon: 180 });
    expect(validCoordinate(-90, -180)).toEqual({ lat: -90, lon: -180 });
    expect(validCoordinate(0, 0)).toEqual({ lat: 0, lon: 0 });
  });
  it("rejects missing, non-numeric and out-of-range values", () => {
    for (const [lat, lon] of [
      [null, 0],
      [0, null],
      [undefined, 0],
      [90.0001, 0],
      [-91, 0],
      [0, 180.5],
      [0, -181],
      [Number.NaN, 0],
      [Number.POSITIVE_INFINITY, 0],
      ["north", 0],
      ["", 0],
      ["12abc", 0],
      [true, 0],
      [[1], 0],
      [{ value: 1 }, 0],
    ] as const)
      expect(validCoordinate(lat as never, lon as never)).toBeNull();
  });
  it("reads the type's chosen columns and needs both", () => {
    const properties = { lat: 10, lng: 20, other: 5 };
    expect(
      entityCoordinate(properties, { latitude: "lat", longitude: "lng" }),
    ).toEqual({ lat: 10, lon: 20 });
    expect(entityCoordinate(properties, { latitude: "lat" })).toBeNull();
    expect(entityCoordinate(properties, {})).toBeNull();
    expect(
      entityCoordinate(properties, { latitude: "missing", longitude: "lng" }),
    ).toBeNull();
  });
  it("offers only numeric columns", () => {
    for (const type of [
      "Float64",
      "Float32",
      "Int64",
      "UInt8",
      "Decimal128(9, 6)",
    ])
      expect(numericType(type)).toBe(true);
    for (const type of ["Utf8", "Boolean", "Date32", "List(Float64)"])
      expect(numericType(type)).toBe(false);
  });
});

describe("Web Mercator projection", () => {
  it("places known points in a 512-pixel world", () => {
    expect(project({ lat: 0, lon: 0 })).toEqual({ x: 256, y: 256 });
    expect(project({ lat: 0, lon: -180 }).x).toBe(0);
    expect(project({ lat: 0, lon: 180 }).x).toBe(WORLD_SIZE);
    expect(project({ lat: MAX_LATITUDE, lon: 0 }).y).toBeCloseTo(0, 6);
    expect(project({ lat: -MAX_LATITUDE, lon: 0 }).y).toBeCloseTo(
      WORLD_SIZE,
      6,
    );
    // Seattle: MapLibre's own MercatorCoordinate.fromLngLat gives x 0.16018, y 0.34920.
    const seattle = project({ lat: 47.6062, lon: -122.3321 });
    expect(seattle.x / WORLD_SIZE).toBeCloseTo(0.16019, 4);
    expect(seattle.y / WORLD_SIZE).toBeCloseTo(0.34921, 4);
  });
  it("clamps the poles to the edge of the map", () => {
    expect(project({ lat: 90, lon: 0 }).y).toBeCloseTo(0, 6);
    expect(project({ lat: -90, lon: 0 }).y).toBeCloseTo(WORLD_SIZE, 6);
  });
  it("round-trips through unproject", () => {
    for (const point of [
      { lat: 47.6062, lon: -122.3321 },
      { lat: -33.8688, lon: 151.2093 },
      { lat: 0, lon: 0 },
      { lat: 85, lon: 179.9 },
    ]) {
      const back = unproject(project(point));
      expect(back.lat).toBeCloseTo(point.lat, 9);
      expect(back.lon).toBeCloseTo(point.lon, 9);
    }
  });
});

describe("camera sync", () => {
  it("turns force-graph's reported centre and zoom into the MapLibre camera", () => {
    // force-graph's onZoom gives the graph point at the canvas centre as x and y.
    const camera = mapCamera({ k: 1, x: 256, y: 256 });
    expect(camera.zoom).toBe(0);
    expect(camera.center[0]).toBeCloseTo(0, 9);
    expect(camera.center[1]).toBeCloseTo(0, 9);
  });
  it("puts the same point under the same pixel at any zoom", () => {
    const seattle = { lat: 47.6062, lon: -122.3321 };
    const p = project(seattle);
    for (const k of [1, 3.7, 1024, 2 ** 15]) {
      // Seattle drawn (-300, -250) px from the canvas centre, as force-graph would.
      const centre = { x: p.x + 300 / k, y: p.y + 250 / k };
      const camera = mapCamera({ k, ...centre });
      expect(camera.zoom).toBeCloseTo(Math.log2(k), 12);
      const mapCentre = project({
        lon: camera.center[0],
        lat: camera.center[1],
      });
      expect((p.x - mapCentre.x) * k).toBeCloseTo(-300, 6);
      expect((p.y - mapCentre.y) * k).toBeCloseTo(-250, 6);
    }
  });
  it("fits points within the map zoom range", () => {
    const one = project({ lat: 47.6, lon: -122.3 });
    expect(
      fitZoom(
        { left: one.x, right: one.x, top: one.y, bottom: one.y },
        800,
        600,
      ),
    ).toBe(2 ** 12);
    expect(
      fitZoom(
        { left: 0, right: WORLD_SIZE, top: 0, bottom: WORLD_SIZE },
        800,
        600,
      ),
    ).toBe(1);
    const k = fitZoom({ left: 0, right: 10, top: 0, bottom: 5 }, 800, 600);
    expect(k).toBeCloseTo(66, 6);
  });
});

describe("map layout", () => {
  const node = (id: string, properties: Entity["properties"]): Entity => ({
    id,
    label: "Person",
    table: "people",
    key: id,
    properties,
    source: null,
    target: null,
  });
  it("positions only nodes with valid coordinates", () => {
    const graph: Graph = {
      nodes: [
        node("a", { lat: 0, lon: 0 }),
        node("b", { lat: null, lon: 10 }),
        node("c", { lat: 100, lon: 10 }),
      ],
      edges: [],
      truncated: false,
    };
    const positions = layoutPositions(graph, "map", (n) =>
      validCoordinate(n.properties.lat, n.properties.lon),
    );
    expect(positions).toEqual({ a: { x: 256, y: 256 } });
  });
});

describe("basemap style", () => {
  it("keeps only the layers the file has", () => {
    const style = basemapStyle("pmtiles://k", "dark", ["earth", "water"]);
    expect(style.layers.map((l) => l.id)).toEqual([
      "background",
      "earth",
      "water",
    ]);
    const omt = basemapStyle("pmtiles://k", "light", ["water", "boundary"]);
    expect(omt.layers.map((l) => l.id)).toEqual([
      "background",
      "water",
      "boundary",
    ]);
    // Without earth polygons the land is the background.
    expect(omt.layers[0].paint).toEqual({ "background-color": "#EFEDE6" });
  });
  it("draws only a background without a file", () => {
    const style = basemapStyle(null, "dark");
    expect(Object.keys(style.sources)).toEqual([]);
    expect(style.layers.map((l) => l.id)).toEqual(["background"]);
  });
  it("names no remote resource", () => {
    const style = basemapStyle("pmtiles://probe-map/bundled/1/2", "light");
    expect(style.glyphs).toBeUndefined();
    expect(style.sprite).toBeUndefined();
    expect(JSON.stringify(style)).not.toMatch(/https?:/);
  });
  it("shows attribution as plain text", () => {
    expect(
      plainAttribution(
        '<a href="https://openstreetmap.org/copyright">&copy; OpenStreetMap</a> contributors',
      ),
    ).toBe("© OpenStreetMap contributors");
    expect(plainAttribution(null)).toBe("");
  });
});

describe("group centroid", () => {
  it("averages coordinates and meets across the antimeridian", () => {
    expect(centroid([])).toBeNull();
    const plain = centroid([
      { lat: 10, lon: 20 },
      { lat: 20, lon: 40 },
    ])!;
    expect(plain.lat).toBeCloseTo(15);
    expect(plain.lon).toBeCloseTo(30);
    const wrapped = centroid([
      { lat: 10, lon: 179 },
      { lat: 10, lon: -179 },
    ])!;
    expect(Math.abs(wrapped.lon)).toBeCloseTo(180);
    expect(wrapped.lat).toBeCloseTo(10);
  });
});
