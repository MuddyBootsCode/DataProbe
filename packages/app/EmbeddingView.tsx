// The embedding viewer: one table's vectors placed on their first three principal components, in 2D or
// 3D, coloured by a column. Selecting a point lists its nearest rows by cosine of the full vectors.
// The core holds the projection in memory only (docs/embedding-viewer.md); modelled on Flow's viewer.
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import ForceGraph2D from "react-force-graph-2d";
import { ErrorText, shownError, type ShownError } from "./ErrorText";
import { embeddingColumns, groupPalette } from "./embeddings";
import type { Entity, Source } from "./types";

const ForceGraph3D = lazy(() => import("react-force-graph-3d")); // three.js is large; load it only for 3D

type PointData = {
  i: number[];
  name: string[];
  x: number[];
  y: number[];
  z: number[];
};
type Summary = {
  table: string;
  column: string;
  dimension: number;
  stored: string;
  label: string | null;
  total: number;
  loaded: number;
  skipped: number;
  sampled: boolean;
  budgetMib: number;
  explained: number[];
  colourable: string[];
  colourBy: string | null;
  points: PointData;
};
type Point = {
  i: number;
  row: number;
  name: string;
  id: string | null;
  rank: number | null;
  x: number;
  y: number;
  z: number;
};
type Row = {
  point: Point;
  vector: {
    dimension: number;
    stored: string;
    norm: number;
    positive: number;
    first: number[];
  };
  nearest: (Point & { similarity: number })[];
};
type Groups = {
  column: string;
  values: string[];
  counts: number[];
  /** How many distinct values the column has; the legend lists at most twelve. */
  distinct: number;
  ranks: number[];
};

const EXTENT = 100; // drawn coordinates are scaled so the farthest point sits this far out
const LABEL_ZOOM = 2.5; // in 2D, every point is named once zoomed in this far; the selection always is
const number = (n: number) => n.toLocaleString();

export function EmbeddingView({
  source,
  theme,
  rpc,
  onProperties,
  onShowInGraph,
  onOpenDemo,
}: {
  source: Source;
  theme: "light" | "dark";
  rpc: <T>(op: string, body?: Record<string, unknown>) => Promise<T>;
  onProperties: (entity: Entity) => void;
  onShowInGraph: (entity: Entity) => void;
  /** Opens the research demo, whose people have embeddings; absent when it isn't available. */
  onOpenDemo?: () => void;
}) {
  const columns = useMemo(() => embeddingColumns(source), [source]);
  const [choice, setChoice] = useState(0);
  const chosen = columns[choice] ?? columns[0];
  const [data, setData] = useState<Summary>();
  const [error, setError] = useState<ShownError>();
  const [opening, setOpening] = useState<string>();
  const [mode, setMode] = useState<"2d" | "3d">("2d");
  const [colourBy, setColourBy] = useState<string>("");
  const [groups, setGroups] = useState<Groups>();
  const [k, setK] = useState(10);
  const [selected, setSelected] = useState<number>();
  const [row, setRow] = useState<Row>();
  const [rowError, setRowError] = useState<ShownError>();
  const box = useRef<HTMLDivElement>(null);
  const view = useRef<any>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [tokens, setTokens] = useState({
    accent: "#f2b088",
    line: "#272730",
    muted: "#9c9ba8",
    text: "#f1f0ec",
    canvas: "#0a0a0d",
  });
  const target = chosen && { table: chosen.table, column: chosen.column };

  useEffect(() => {
    if (!chosen) return;
    const requestId = crypto.randomUUID();
    let current = true;
    setData(undefined);
    setGroups(undefined);
    setSelected(undefined);
    setError(undefined);
    setOpening(requestId);
    rpc<Summary>("embedding-open", { ...target, requestId })
      .then(
        (summary) => {
          if (!current) return;
          setData(summary);
          setColourBy(summary.colourBy ?? "");
        },
        (e) => current && setError(shownError(e)),
      )
      .finally(() => current && setOpening(undefined));
    return () => {
      current = false;
      void rpc("cancel", { requestId }).catch(() => {});
    };
  }, [source.sessionId, chosen?.table, chosen?.column]);

  useEffect(() => {
    if (!data || !colourBy) return setGroups(undefined);
    let current = true;
    rpc<Groups>("embedding-groups", {
      ...target,
      colourBy,
    }).then(
      (g) => current && setGroups(g),
      (e) => current && setError(shownError(e)),
    );
    return () => {
      current = false;
    };
  }, [data, colourBy]);

  useEffect(() => {
    if (selected === undefined || !data) return setRow(undefined);
    let current = true;
    setRowError(undefined);
    rpc<Row>("embedding-nearest", { ...target, i: selected, k }).then(
      (r) => current && setRow(r),
      (e) => current && setRowError(shownError(e)),
    );
    return () => {
      current = false;
    };
  }, [data, selected, k, groups?.column]);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const css = getComputedStyle(element);
    const token = (name: string) => css.getPropertyValue(name).trim();
    setTokens({
      accent: token("--accent"),
      line: token("--line"),
      muted: token("--muted"),
      text: token("--text"),
      canvas: token("--canvas"),
    });
    const observer = new ResizeObserver(() =>
      setSize({ width: element.clientWidth, height: element.clientHeight }),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [theme, data]);

  const near = useMemo(
    () => new Set((row?.nearest ?? []).map((n) => n.i)),
    [row],
  );
  const palette = groupPalette[theme];
  const graph = useMemo(() => {
    if (!data) return { nodes: [], links: [] };
    const p = data.points;
    const far = [p.x, p.y, p.z]
      .flat()
      .reduce((m, v) => Math.max(m, Math.abs(v)), 1e-9); // no spread: 75k arguments
    const scale = EXTENT / far;
    const node = (
      i: number,
      name: string,
      x: number,
      y: number,
      z: number,
      rank: number | null,
    ) => ({
      id: i,
      name,
      rank,
      fx: x * scale,
      fy: -y * scale,
      fz: z * scale,
      x: x * scale,
      y: -y * scale,
      z: z * scale,
    });
    const nodes = p.i.map((i, at) =>
      node(i, p.name[at], p.x[at], p.y[at], p.z[at], groups?.ranks[at] ?? null),
    );
    // The selection and its neighbours are drawn even when the even stride skipped them.
    const drawn = new Set(p.i);
    for (const q of row ? [row.point, ...row.nearest] : []) {
      if (!drawn.has(q.i)) nodes.push(node(q.i, q.name, q.x, q.y, q.z, q.rank));
    }
    return { nodes, links: [] as object[] };
  }, [data, groups, row]);

  if (!columns.length)
    return (
      <div className="empty-state">
        <h2>No embeddings in this dataset yet</h2>
        <p>
          This view plots vector columns, such as hypervectors that encode your
          records, and finds each row's nearest neighbours. Add a column of
          fixed-size float lists with at least eight values, for example{" "}
          <code>FixedSizeList(10000 x Float32)</code>, to any table. Then choose{" "}
          <strong>Refresh source</strong> on the Schema page.
        </p>
        {onOpenDemo && (
          <>
            <p>
              To see one first, the research demo has an embedding for each
              person; choose Embeddings once it opens.
            </p>
            <div className="empty-actions">
              <button onClick={onOpenDemo}>Open the research demo</button>
            </div>
          </>
        )}
      </div>
    );

  const colour = (n: { id?: string | number; rank?: number | null }) => {
    if (selected !== undefined && n.id === selected) return tokens.accent;
    if (selected !== undefined && !near.has(n.id as number)) return tokens.line; // the rest recede
    if (!colourBy) return palette[0];
    // Every value gets a colour; past the palette's length they repeat.
    // TODO: past 8 values, vary each hue's tone (lighter/darker steps) per cycle instead of repeating it exactly.
    return n.rank != null ? palette[n.rank % palette.length] : tokens.muted;
  };
  const fit = () => view.current?.zoomToFit(400, 30);
  const shared = {
    ref: view,
    graphData: graph,
    width: size.width,
    height: size.height,
    nodeLabel: "name",
    nodeColor: colour,
    nodeVal: (n: { id?: string | number }) =>
      n.id === selected ? 12 : near.has(n.id as number) ? 4 : 1,
    nodeRelSize: 2,
    enableNodeDrag: false,
    cooldownTicks: 1,
    // The 3D camera is not ready when its engine first stops, so fit on the next frame.
    onEngineStop: () => requestAnimationFrame(fit),
    onNodeClick: (n: { id?: string | number }) => setSelected(n.id as number),
    onBackgroundClick: () => setSelected(undefined),
  };
  const entity = (p: Point): Entity | null =>
    p.id && data?.label
      ? {
          id: p.id,
          label: data.label,
          table: data.table,
          key: JSON.parse(p.id)[2],
          properties: {},
          source: null,
          target: null,
        }
      : null;
  const explained = data
    ? (data.explained.reduce((a, b) => a + b, 0) * 100).toFixed(1)
    : "";
  const selectedEntity = row && entity(row.point);

  return (
    <div className="embeddings">
      <div className="embedding-plot">
        <div className="embedding-controls">
          <label>
            Column{" "}
            <select
              value={choice}
              disabled={columns.length === 1}
              onChange={(e) => setChoice(Number(e.target.value))}
            >
              {columns.map((c, at) => (
                <option key={at} value={at}>
                  {c.table}.{c.column} · {c.dimension}-d
                </option>
              ))}
            </select>
          </label>
          <button type="button" onClick={fit} disabled={!data}>
            Fit
          </button>
          <button
            type="button"
            onClick={() => setMode(mode === "2d" ? "3d" : "2d")}
            aria-label={`Show in ${mode === "2d" ? "3D" : "2D"}`}
          >
            {mode === "2d" ? "3D" : "2D"}
          </button>
          {data && (
            <label>
              Colour by{" "}
              <select
                value={colourBy}
                onChange={(e) => setColourBy(e.target.value)}
              >
                <option value="">None</option>
                {data.colourable.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <p className="small muted embedding-status" role="status">
          {data && (
            <>
              {number(data.loaded)} {data.label ? `${data.label} ` : ""}rows ·{" "}
              {number(data.dimension)} dimensions · first three components
              explain {explained}% of the variance
              {data.sampled &&
                ` · an even sample of ${number(data.loaded)} of ${number(data.total)} rows fits in ${number(data.budgetMib)} MiB (Settings › Embedding memory)`}
              {data.points.i.length < data.loaded &&
                ` · drawing ${number(data.points.i.length)}; neighbours are searched among all loaded rows`}
              {data.skipped > 0 &&
                ` · ${number(data.skipped)} rows without a complete vector skipped`}
            </>
          )}
        </p>
        {groups && (
          <ul
            className="embedding-legend"
            aria-label={`Colours by ${groups.column}`}
          >
            {groups.values.map((value, at) => (
              <li key={value}>
                <i style={{ background: palette[at % palette.length] }} />
                {value}{" "}
                <span className="muted">{number(groups.counts[at])}</span>
              </li>
            ))}
            {groups.distinct > groups.values.length && (
              <li className="muted">
                + {number(groups.distinct - groups.values.length)} more values
              </li>
            )}
          </ul>
        )}
        <div
          ref={box}
          className="embedding-canvas"
          role="img"
          aria-label={`${chosen.table}.${chosen.column}: ${data?.points.i.length ?? 0} points on their first three principal components`}
        >
          {error ? (
            <div className="embedding-message" role="alert">
              <ErrorText message={error} />
            </div>
          ) : opening ? (
            <div className="embedding-message" role="status">
              Reading and projecting {chosen.table}.{chosen.column}…{" "}
              <button
                type="button"
                onClick={() => void rpc("cancel", { requestId: opening })}
              >
                Cancel
              </button>
            </div>
          ) : data && size.width > 0 ? (
            mode === "2d" ? (
              <ForceGraph2D
                {...shared}
                backgroundColor={tokens.canvas}
                nodeCanvasObjectMode={() => "after"}
                nodeCanvasObject={(n: any, context, scale) => {
                  const named = n.id === selected || near.has(n.id);
                  if (!named && scale < LABEL_ZOOM) return;
                  context.font = `${(named ? 12 : 10) / scale}px system-ui, sans-serif`;
                  context.textAlign = "center";
                  context.textBaseline = "top";
                  context.fillStyle = named ? tokens.text : tokens.muted;
                  context.fillText(n.name, n.x, n.y + 4 / scale);
                }}
              />
            ) : (
              <Suspense
                fallback={
                  <div className="embedding-message" role="status">
                    Loading 3D…
                  </div>
                }
              >
                <ForceGraph3D {...shared} backgroundColor={tokens.canvas} />
              </Suspense>
            )
          ) : null}
        </div>
        <p className="small muted">
          {mode === "2d"
            ? "Drag to pan, scroll to zoom; names appear as you zoom in. "
            : "Drag to turn, scroll to zoom. "}
          Hover a point for its name; click it for its nearest neighbours; click
          the background to clear.
        </p>
      </div>
      <aside className="embedding-inspector" aria-label="Selected row">
        {selected === undefined || !data ? (
          <>
            <h2>
              {chosen.table}.{chosen.column}
            </h2>
            {data && (
              <p className="muted">
                {number(data.dimension)} dimensions stored as {data.stored}.
                Similarity is the cosine of the full vectors, never of the
                projection.
              </p>
            )}
            <p className="muted">
              Click a point to see its nearest neighbours.
            </p>
          </>
        ) : rowError ? (
          <ErrorText message={rowError} />
        ) : !row ? (
          <p className="muted" role="status">
            Searching…
          </p>
        ) : (
          <>
            <h2>{row.point.name}</h2>
            {selectedEntity && (
              <div className="embedding-actions">
                <button
                  type="button"
                  onClick={() => onProperties(selectedEntity)}
                >
                  Properties
                </button>
                <button
                  type="button"
                  onClick={() => onShowInGraph(selectedEntity)}
                >
                  Show in graph
                </button>
              </div>
            )}
            <dl className="embedding-vector">
              <dt>Row</dt>
              <dd>{number(row.point.row)}</dd>
              <dt>Length</dt>
              <dd>{row.vector.norm.toFixed(3)}</dd>
              <dt>Positive share</dt>
              <dd>{row.vector.positive.toFixed(3)}</dd>
              <dt>Projected</dt>
              <dd>
                {[row.point.x, row.point.y, row.point.z]
                  .map((c) => c.toFixed(3))
                  .join(", ")}
              </dd>
              <dt>First values</dt>
              <dd className="embedding-values">
                {row.vector.first.map((v) => v.toFixed(3)).join(" ")}
              </dd>
            </dl>
            <div className="embedding-nearest-head">
              <h3>Nearest by cosine</h3>
              <label>
                K{" "}
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={k}
                  onChange={(e) =>
                    setK(
                      Math.min(100, Math.max(1, Number(e.target.value) || 1)),
                    )
                  }
                />
              </label>
            </div>
            <ol className="embedding-nearest">
              {row.nearest.map((n) => (
                <li key={n.i}>
                  <button
                    type="button"
                    className="link"
                    onClick={() => setSelected(n.i)}
                  >
                    {n.name}
                  </button>
                  <span className="num">{n.similarity.toFixed(3)}</span>
                </li>
              ))}
            </ol>
          </>
        )}
      </aside>
    </div>
  );
}
