import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { PMTiles, Protocol, type Source as TileSource } from "pmtiles";
// MapLibre finds its worker beside its own module, which a bundle moves; this keeps it same-origin.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import type { MapFile } from "./types";
import { basemapStyle, OSM_ATTRIBUTION, plainAttribution } from "./map-style";
import { MAX_MAP_ZOOM, MIN_MAP_ZOOM } from "./map";

/** One pmtiles:// protocol serves every map; archives are keyed by file identity. */
const protocol = new Protocol({ metadata: true });
let registered = false;
function registerProtocol() {
  if (registered) return;
  maplibregl.setWorkerUrl(workerUrl);
  maplibregl.addProtocol("pmtiles", protocol.tile);
  registered = true;
}

type ReadRange = (
  offset: number,
  length: number,
  revision: string,
) => Promise<ArrayBuffer>;

/**
 * Reads the host's one basemap file. Every read names the file revision this map opened,
 * so a host that has since switched or replaced the file refuses rather than mixing archives.
 */
class HostSource implements TileSource {
  constructor(
    private key: string,
    private revision: string,
    private read: ReadRange,
  ) {}
  getKey() {
    return this.key;
  }
  async getBytes(offset: number, length: number) {
    return { data: await this.read(offset, length, this.revision) };
  }
}

/** `<size>-<modified>`, the revision the hosts compute from the file's metadata. */
export function mapFileRevision(file: MapFile): string {
  return `${file.size ?? 0}-${file.modified ?? 0}`;
}

export function mapFileKey(file: MapFile): string {
  return `probe-map/${encodeURIComponent(file.path ?? "bundled")}/${mapFileRevision(file)}`;
}

/**
 * A passive MapLibre map under the graph canvas. The graph owns every pointer
 * gesture; `onReady` hands back the map so the canvas can move its camera.
 */
export function MapBasemap({
  file,
  theme,
  readRange,
  onReady,
}: {
  file: MapFile | null;
  theme: "light" | "dark";
  readRange?: ReadRange;
  onReady: (map: maplibregl.Map | null) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const [attribution, setAttribution] = useState("");
  const [problem, setProblem] = useState("");
  // Without WebGL the graph still works on a plain background.
  const [failure, setFailure] = useState("");
  const usable = !!(file?.available && readRange);
  const key = file && usable ? mapFileKey(file) : null;
  useEffect(() => {
    let instance: maplibregl.Map;
    try {
      registerProtocol();
      instance = new maplibregl.Map({
        container: container.current!,
        style: basemapStyle(null, theme),
        interactive: false,
        attributionControl: false,
        renderWorldCopies: false,
        minZoom: MIN_MAP_ZOOM,
        maxZoom: MAX_MAP_ZOOM,
        fadeDuration: 0,
        // The graph canvas decides the camera; MapLibre must not move it back inside its own bounds.
        transformConstrain: (center, zoom) => ({ center, zoom }),
      });
    } catch (error) {
      setFailure(`The map cannot be drawn here: ${String(error)}`);
      onReady(null);
      return;
    }
    // A tile the host refuses, such as one from a file that changed, is reported, not thrown.
    instance.on("error", (event) =>
      setProblem(`The map file could not be read: ${String(event.error)}`),
    );
    map.current = instance;
    onReady(instance);
    return () => {
      onReady(null);
      map.current = null;
      instance.remove();
    };
  }, []);
  useEffect(() => {
    const instance = map.current;
    if (!instance) return;
    setProblem(file?.error ?? "");
    if (!key || !readRange) {
      setAttribution("");
      instance.setStyle(basemapStyle(null, theme));
      return;
    }
    let current = true;
    const archive = new PMTiles(
      new HostSource(key, mapFileRevision(file!), readRange),
    );
    protocol.add(archive);
    archive
      .getMetadata()
      .then((metadata) => {
        if (!current) return;
        const meta = (metadata ?? {}) as {
          attribution?: unknown;
          vector_layers?: { id?: string }[];
        };
        const layers = Array.isArray(meta.vector_layers)
          ? meta.vector_layers
              .map((layer) => layer?.id)
              .filter((id): id is string => typeof id === "string")
          : undefined;
        setAttribution(plainAttribution(meta.attribution) || OSM_ATTRIBUTION);
        instance.setStyle(basemapStyle(`pmtiles://${key}`, theme, layers));
      })
      .catch((error) => {
        if (!current) return;
        setProblem(`The map file could not be read: ${String(error)}`);
        instance.setStyle(basemapStyle(null, theme));
      });
    return () => {
      current = false;
    };
  }, [key, theme, readRange, file?.error]);
  return (
    <>
      {/* MapLibre styles its own container, so the placement lives on a wrapper. */}
      <div className="map-basemap" aria-hidden="true">
        <div ref={container} />
      </div>
      <div className="map-attribution" role="note">
        {failure ||
          problem ||
          (file?.available
            ? attribution
            : file
              ? `No map file: ${file.name}`
              : "")}
      </div>
    </>
  );
}
