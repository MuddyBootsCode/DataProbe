/**
 * Map layout geometry. Graph coordinates on the map are Web Mercator pixels
 * of a 512-pixel world (MapLibre's zoom 0), so a force-graph zoom of k is
 * MapLibre zoom log2(k) and the two cameras agree exactly.
 */
import type { Appearance, Value } from "./types";

export const WORLD_SIZE = 512;
/** Web Mercator cannot show the poles; points beyond this latitude sit on the edge. */
export const MAX_LATITUDE = 85.0511287798066;
/** MapLibre's own zoom range; the force-graph zoom extent is 2^zoom. */
export const MIN_MAP_ZOOM = 0;
export const MAX_MAP_ZOOM = 20;

export interface Coordinate {
  lat: number;
  lon: number;
}

/** Numbers and plain numeric strings count; anything else (null, text, objects) does not. */
function degrees(value: Value | undefined): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (
    typeof value === "string" &&
    /^\s*[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?\s*$/.test(value)
  )
    return Number(value);
  return null;
}

/** WGS84 degrees inside the valid range, or null when the record has no usable location. */
export function validCoordinate(
  lat: Value | undefined,
  lon: Value | undefined,
): Coordinate | null {
  const a = degrees(lat),
    o = degrees(lon);
  if (a === null || o === null) return null;
  if (a < -90 || a > 90 || o < -180 || o > 180) return null;
  return { lat: a, lon: o };
}

/** The coordinate a node type's chosen latitude and longitude columns give one record. */
export function entityCoordinate(
  properties: Record<string, Value>,
  style: Pick<Appearance, "latitude" | "longitude">,
): Coordinate | null {
  if (!style.latitude || !style.longitude) return null;
  return validCoordinate(
    properties[style.latitude],
    properties[style.longitude],
  );
}

/** Longitude/latitude to Web Mercator world pixels at zoom 0. */
export function project({ lat, lon }: Coordinate): { x: number; y: number } {
  const clamped = Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat));
  const sin = Math.sin((clamped * Math.PI) / 180);
  return {
    x: ((lon + 180) / 360) * WORLD_SIZE,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * WORLD_SIZE,
  };
}

/** The inverse of `project`. */
export function unproject({ x, y }: { x: number; y: number }): Coordinate {
  const n = Math.PI - (2 * Math.PI * y) / WORLD_SIZE;
  return {
    lon: (x / WORLD_SIZE) * 360 - 180,
    lat: (180 / Math.PI) * Math.atan(Math.sinh(n)),
  };
}

/**
 * The MapLibre camera that shows what the force-graph shows. force-graph's
 * onZoom reports the zoom k and, as x and y, the graph point at the canvas
 * centre (its `centerAt()`), not the d3 translate. MapLibre also puts its
 * centre at the canvas centre, so the two agree for any canvas size.
 */
export function mapCamera(view: { k: number; x: number; y: number }): {
  center: [number, number];
  zoom: number;
} {
  const center = unproject({ x: view.x, y: view.y });
  return {
    // Beyond Web Mercator's edge both cameras use the same exact inverse; only the poles themselves are infinite.
    center: [center.lon, Math.max(-89.999, Math.min(89.999, center.lat))],
    zoom: Math.log2(view.k),
  };
}

/** Zoom to show a bounding box of graph points with a margin, within the map's zoom range. */
export function fitZoom(
  bounds: { left: number; right: number; top: number; bottom: number },
  width: number,
  height: number,
  margin = 70,
  maxZoom = 12,
): number {
  const k = Math.min(
    Math.max(1, width - 2 * margin) /
      Math.max(1e-9, bounds.right - bounds.left),
    Math.max(1, height - 2 * margin) /
      Math.max(1e-9, bounds.bottom - bounds.top),
  );
  return Math.max(2 ** MIN_MAP_ZOOM, Math.min(2 ** maxZoom, k));
}

/**
 * The middle of a group's members. Longitude is averaged on the circle, so members on both
 * sides of the antimeridian meet there rather than at the prime meridian.
 */
export function centroid(points: Coordinate[]): Coordinate | null {
  if (!points.length) return null;
  const radians = Math.PI / 180;
  const x = points.reduce((sum, p) => sum + Math.cos(p.lon * radians), 0);
  const y = points.reduce((sum, p) => sum + Math.sin(p.lon * radians), 0);
  const lon =
    Math.abs(x) < 1e-12 && Math.abs(y) < 1e-12
      ? points.reduce((sum, p) => sum + p.lon, 0) / points.length
      : Math.atan2(y, x) / radians;
  return {
    lat: points.reduce((sum, p) => sum + p.lat, 0) / points.length,
    lon,
  };
}

/** Arrow numeric types; the only columns offered as latitude or longitude. */
export function numericType(dataType: string): boolean {
  return /^(U?Int|Float|Decimal)/.test(dataType);
}
