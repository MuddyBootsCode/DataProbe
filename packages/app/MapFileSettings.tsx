import { useState } from "react";
import type { MapFile, Provider } from "./types";

/** Settings → Map file: the bundled world map or one local .pmtiles file, saved with app preferences. */
export function MapFileSettings({
  provider,
  file,
  onChange,
}: {
  provider: Provider;
  file: MapFile | null;
  onChange: (file: MapFile) => void;
}) {
  const [path, setPath] = useState(file?.bundled ? "" : (file?.path ?? ""));
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  async function choose(next: string | null) {
    setBusy(true);
    setStatus("");
    try {
      const saved = await provider.rpc<MapFile>({ op: "map-file", path: next });
      onChange(saved);
      setPath(saved.bundled ? "" : (saved.path ?? ""));
      setStatus(saved.available ? "Saved" : (saved.error ?? "Saved"));
    } catch (error) {
      setStatus(String(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="settings-map-file">
      <h3>Map file</h3>
      <p className="small muted settings-help">
        The Map layout draws{" "}
        <strong>
          {file
            ? file.bundled
              ? "the bundled low-detail world map"
              : file.name
            : "…"}
        </strong>
        {file && !file.available ? ` (unavailable: ${file.error})` : ""}. Choose
        a more detailed local .pmtiles file, such as a region extracted with the
        pmtiles tool (see USAGE.md). Nothing is downloaded.
      </p>
      {provider.chooseMapFile ? (
        <button
          disabled={busy}
          onClick={async () => {
            const chosen = await provider.chooseMapFile!();
            if (chosen) await choose(chosen);
          }}
        >
          Choose map file…
        </button>
      ) : (
        <form
          className="map-file-path"
          onSubmit={(event) => {
            event.preventDefault();
            if (path.trim()) void choose(path.trim());
          }}
        >
          <label className="field-label" htmlFor="map-file-path">
            Full path to a .pmtiles file
          </label>
          <input
            id="map-file-path"
            value={path}
            placeholder="/Users/me/maps/region.pmtiles"
            disabled={busy}
            onChange={(event) => {
              setPath(event.target.value);
              setStatus("");
            }}
          />
          <button type="submit" disabled={busy || !path.trim()}>
            Use this file
          </button>
        </form>
      )}
      <button disabled={busy || !!file?.bundled} onClick={() => choose(null)}>
        Use the bundled world map
      </button>
      <span role="status" className="small muted">
        {status}
      </span>
    </section>
  );
}
