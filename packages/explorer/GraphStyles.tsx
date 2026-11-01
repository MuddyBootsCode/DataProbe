import { useEffect, useState } from "react";
import type { Appearance, Provider, Source } from "./types";
import {
  applyGraphStyle,
  captureGraphStyle,
  type GraphStyle,
} from "./graph-styles";
/** Named graph styles live in the shared workspace; applying one saves normal per-source appearance. */
export function GraphStyles({
  provider,
  source,
  onApply,
}: {
  provider: Provider;
  source: Source | null;
  onApply: (appearance: Record<string, Appearance>) => Promise<void>;
}) {
  const [styles, setStyles] = useState<GraphStyle[]>([]),
    [selected, setSelected] = useState("hdc-labs"),
    [name, setName] = useState(""),
    [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    provider
      .rpc<GraphStyle[]>({ op: "graph-styles" })
      .then((v) => {
        if (active) setStyles(v);
      })
      .catch((e) => {
        if (active) setStatus(String(e));
      });
    return () => {
      active = false;
    };
  }, [provider]);
  const style = styles.find((s) => s.id === selected);
  async function act(save: boolean) {
    if (!source || !style) return;
    setBusy(true);
    setStatus("");
    try {
      if (save) {
        const value = await provider.rpc<GraphStyle>({
          op: "graph-style-save",
          style: captureGraphStyle(source, name),
        });
        setStyles((v) => [...v, value]);
        setSelected(value.id);
        setName("");
        setStatus(`Saved style “${value.name}”.`);
      } else {
        await onApply(applyGraphStyle(source, style));
        setStatus(`Applied “${style.name}” to this source/project.`);
      }
    } catch (e) {
      setStatus(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="graph-styles" aria-label="Graph styles">
      <h3>Graph styles</h3>
      <p>
        HDC Labs is the built-in default: warm orange and neutral node colors.
        Styles save colors, icons, sizes and label templates. Light/Dark mode is
        separate.
      </p>
      <label htmlFor="graph-style">Named style</label>
      <select
        id="graph-style"
        value={selected}
        disabled={busy}
        onChange={(e) => {
          setSelected(e.target.value);
          setStatus("");
        }}
      >
        {styles.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
            {s.id === "hdc-labs" ? " · built in" : ""}
          </option>
        ))}
      </select>
      <div
        className="style-swatches"
        aria-label={style ? `${style.name} color palette` : "Color palette"}
      >
        {style?.palette.map((color, i) => (
          <span
            key={i}
            title={color}
            aria-label={color}
            style={{ background: color }}
          />
        ))}
      </div>
      <button
        type="button"
        disabled={busy || !source?.mapping || !style}
        onClick={() => void act(false)}
      >
        Apply graph style
      </button>
      <label htmlFor="graph-style-name">Save current appearance as</label>
      <input
        id="graph-style-name"
        value={name}
        maxLength={80}
        placeholder="My graph style"
        disabled={busy}
        onChange={(e) => setName(e.target.value)}
      />
      <button
        type="button"
        disabled={busy || !source?.mapping || !style || !name.trim()}
        onClick={() => void act(true)}
      >
        Save named style
      </button>
      {!source?.mapping && (
        <p>Open a mapped source to apply or save a style.</p>
      )}
      <p className="small muted">
        Saved styles are shared by projects using this workspace. Matching node
        types reuse saved appearance; other types use the palette. Save a new
        name for a revised copy. HDC Labs stays available.
      </p>
      {status && <p role="status">{status}</p>}
    </section>
  );
}
