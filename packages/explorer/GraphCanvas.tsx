import { useEffect, useMemo, useRef, useState } from "react";
import ForceGraph from "react-force-graph-2d";
import type {
  ForceGraphMethods,
  NodeObject,
  LinkObject,
} from "react-force-graph-2d";
import type { Entity, Graph, Source } from "./types";
import { entityName, iconFor, typeStyle } from "./appearance";
import { forceCollide } from "d3-force-3d";
import { graphData, linkMidpoint } from "./graph-data";
import { layouts, layoutPositions, graphScope } from "./layouts";
import type { Layout } from "./layouts";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faLayerGroup } from "@fortawesome/free-solid-svg-icons";

type Node = NodeObject & Entity;
type Link = LinkObject<Node> & {
  entity: Entity;
  __controlPoints?: number[] | null;
};

/** Counts stay legible in screen pixels while anchored to graph coordinates. */
function countBadge(
  ctx: CanvasRenderingContext2D,
  count: number | undefined,
  x: number,
  y: number,
  scale: number,
) {
  if (count === undefined) return;
  const text = count.toLocaleString();
  ctx.save();
  ctx.font = `600 ${10 / scale}px system-ui`;
  const radius = Math.max(
    8 / scale,
    ctx.measureText(text).width / 2 + 3 / scale,
  );
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = "#080808";
  ctx.fill();
  ctx.fillStyle = "#f5f1e8";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y);
  ctx.restore();
}
/** Graph canvas with direction arrows, fit and persistent drag positions. */
export function GraphCanvas({
  graph,
  source,
  selected,
  onSelect,
  schema = false,
  theme,
  nodeDistance = 30,
  savedLayout,
  onLayoutChange,
  selectedIds = [],
  onMultiSelect,
  restoredPositions,
  onPositionsChange,
}: {
  graph: Graph;
  source: Source;
  selected: string | null;
  onSelect: (entity: Entity) => void;
  schema?: boolean;
  theme: "light" | "dark";
  nodeDistance?: number;
  savedLayout?: Layout;
  onLayoutChange?: (layout: Layout) => void;
  selectedIds?: string[];
  onMultiSelect?: (ids: string[]) => void;
  restoredPositions?: Record<string, { x: number; y: number }>;
  onPositionsChange?: (
    positions: Record<string, { x: number; y: number }>,
  ) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const api = useRef<ForceGraphMethods<Node, Link> | undefined>(undefined);
  const dragged = useRef(false);
  const initiallyFitted = useRef(false);
  const lastFit = useRef(0);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const positions = useRef<
    Record<string, Record<string, { x: number; y: number }>>
  >({});
  const scope = graphScope(source, schema);
  const [localLayout, setLayout] = useState<Layout>(() => {
    try {
      const saved = localStorage.getItem(
        `graph-layout-mode:${scope}`,
      ) as Layout;
      return layouts.includes(saved) ? saved : "force";
    } catch {
      return "force";
    }
  });
  const layout = savedLayout ?? localLayout;
  const positionScope = `${scope}:${layout}`;
  useEffect(() => {
    if (!restoredPositions) return;
    localStorage.setItem(
      `graph-layout:${positionScope}`,
      JSON.stringify(restoredPositions),
    );
    positions.current[positionScope] = restoredPositions;
    for (const node of data.nodes) {
      const p = restoredPositions[node.id];
      if (!p) {
        node.fx = undefined;
        node.fy = undefined;
      }
      if (p) {
        node.x = p.x;
        node.y = p.y;
        node.fx = p.x;
        node.fy = p.y;
      }
    }
    api.current?.d3ReheatSimulation();
  }, [restoredPositions, positionScope]);

  if (!positions.current[positionScope]) {
    try {
      positions.current[positionScope] = JSON.parse(
        localStorage.getItem(`graph-layout:${positionScope}`) ?? "{}",
      );
    } catch {
      positions.current[positionScope] = {};
    }
  }
  const priorData = useRef<{
    scope: string;
    nodes: Array<NodeObject & Entity>;
  } | null>(null);
  const data = useMemo(() => {
    const previous: Record<string, { x: number; y: number }> = {};
    if (priorData.current?.scope === positionScope) {
      for (const node of priorData.current.nodes) {
        if (node.x !== undefined && node.y !== undefined)
          previous[node.id] = { x: node.x, y: node.y };
      }
    }
    const next = graphData(
      graph,
      layout === "force"
        ? (positions.current[positionScope] ?? {})
        : layoutPositions(graph, layout),
      previous,
    );
    priorData.current = { scope: positionScope, nodes: next.nodes };
    return next;
  }, [graph, positionScope, layout]);
  const nodeLabels = useMemo(
    () => [...new Set(graph.nodes.map((node) => node.label))].sort(),
    [graph],
  );
  const sizeSignature = nodeLabels
    .map((label) => `${label}:${typeStyle(source, label).size}`)
    .join("|");
  const styleRef = useRef(source);
  styleRef.current = source;
  const paths = useRef(new Map<string, Path2D>());
  const labelCells = useRef(new Set<string>());
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const colors =
    theme === "light"
      ? {
          background: "#f7f9fc",
          text: "#41516a",
          selected: "#142c50",
          link: "#9aa9bd",
          linkText: "#526680",
        }
      : {
          background: "#101319",
          text: "#b8c4d6",
          selected: "#ffffff",
          link: "#425266",
          linkText: "#8493a8",
        };
  useEffect(() => {
    dragged.current = false;
    const observer = new ResizeObserver(([entry]) =>
      setSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      }),
    );
    if (container.current) observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    initiallyFitted.current = false;
    const frame = requestAnimationFrame(() => api.current?.zoomToFit(0, 70));
    return () => cancelAnimationFrame(frame);
  }, [data, size.width, size.height, reduced]);
  useEffect(() => {
    if (layout !== "force") return;
    api.current?.d3Force(
      "collide",
      forceCollide<Node>(
        (node) => typeStyle(styleRef.current, node.label).size + 8,
      ),
    );
    const link = api.current?.d3Force("link");
    if (link && "distance" in link)
      (link as typeof link & { distance: (value: number) => void }).distance(
        nodeDistance,
      );
    api.current?.d3ReheatSimulation();
  }, [data, layout, nodeDistance, sizeSignature]);
  return (
    <div className="graph-canvas" ref={container}>
      {size.width > 0 && size.height > 0 && (
        <ForceGraph<Node, Link>
          ref={api}
          width={size.width}
          height={size.height}
          graphData={data}
          backgroundColor={colors.background}
          nodeId="id"
          nodeLabel={(n) =>
            schema
              ? n.schemaCount === undefined
                ? n.label
                : `${n.label}: ${n.schemaCount.toLocaleString()} nodes`
              : entityName(n, source)
          }
          nodeVal={(n) => typeStyle(source, n.label).size ** 2}
          linkLabel={(l) =>
            schema
              ? l.entity.schemaCount === undefined
                ? l.entity.label
                : `${l.entity.label}: ${l.entity.schemaCount.toLocaleString()} relationships`
              : l.entity.label
          }
          linkColor={(l) =>
            selected === l.entity.id ? colors.selected : colors.link
          }
          linkWidth={(l) => (selected === l.entity.id ? 2.5 : 1.2)}
          linkDirectionalArrowLength={5}
          linkDirectionalArrowRelPos={0.85}
          linkCurvature={(l) =>
            l.entity.source === l.entity.target
              ? schema
                ? 1.5
                : 0.5
              : layout === "chord"
                ? 0.35
                : 0.12
          }
          warmupTicks={layout !== "force" ? 0 : reduced ? 80 : 40}
          cooldownTicks={layout !== "force" ? 0 : reduced ? 0 : 100}
          onRenderFramePre={() => labelCells.current.clear()}
          onEngineTick={() => {
            if (
              !dragged.current &&
              !initiallyFitted.current &&
              performance.now() - lastFit.current > 50
            ) {
              api.current?.zoomToFit(0, 70);
              lastFit.current = performance.now();
            }
          }}
          onEngineStop={() => {
            if (!dragged.current) api.current?.zoomToFit(0, 70);
            initiallyFitted.current = true;
          }}
          onNodeDrag={() => {
            dragged.current = true;
          }}
          onNodeClick={(n, event) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey)
              onMultiSelect?.(
                selectedIds.includes(n.id)
                  ? selectedIds.filter((id) => id !== n.id)
                  : [...selectedIds, n.id],
              );
            else {
              onMultiSelect?.([n.id]);
              onSelect(n);
            }
          }}
          onLinkClick={(l, event) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey)
              onMultiSelect?.(
                selectedIds.includes(l.entity.id)
                  ? selectedIds.filter((id) => id !== l.entity.id)
                  : [...selectedIds, l.entity.id],
              );
            else {
              onMultiSelect?.([l.entity.id]);
              onSelect(l.entity);
            }
          }}
          onNodeDragEnd={(n) => {
            if (n.x !== undefined && n.y !== undefined) {
              n.fx = n.x;
              n.fy = n.y;
              positions.current[positionScope] ??= {};
              positions.current[positionScope][n.id] = { x: n.x, y: n.y };
              onPositionsChange?.({ ...positions.current[positionScope] });
              try {
                localStorage.setItem(
                  `graph-layout:${positionScope}`,
                  JSON.stringify(positions.current[positionScope]),
                );
              } catch {
                /* Layout is optional when browser storage is unavailable. */
              }
            }
          }}
          nodeCanvasObject={(n, ctx, scale) => {
            const style = typeStyle(styleRef.current, n.label);
            const x = n.x ?? 0,
              y = n.y ?? 0,
              r = style.size;
            ctx.save();
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fillStyle = style.color;
            ctx.fill();
            if (selected === n.id) {
              ctx.strokeStyle = colors.selected;
              ctx.lineWidth = 2 / scale;
              ctx.stroke();
              ctx.beginPath();
              ctx.arc(x, y, r + 5 / scale, 0, Math.PI * 2);
              ctx.strokeStyle = style.color;
              ctx.stroke();
            }
            const icon = iconFor(style.icon);
            const [w, h, , , path] = icon.icon;
            const key = icon.iconName;
            if (!paths.current.has(key))
              paths.current.set(
                key,
                new Path2D(Array.isArray(path) ? path.join(" ") : path),
              );
            const factor = (r * 1.13) / Math.max(w, h);
            ctx.translate(x - (w * factor) / 2, y - (h * factor) / 2);
            ctx.scale(factor, factor);
            ctx.fillStyle = "#101319";
            ctx.fill(paths.current.get(key)!);
            ctx.restore();
            if (scale > 0.55 || selected === n.id) {
              ctx.save();
              ctx.font = `${Math.max(3, 11 / scale)}px Inter, system-ui`;
              ctx.textAlign = "center";
              ctx.fillStyle = selected === n.id ? colors.selected : colors.text;
              const label = schema ? n.label : entityName(n, source);
              const visible =
                label.length > 28 ? label.slice(0, 27) + "…" : label;
              const labelY = y + r + 13 / scale;
              const cell = 24 / scale;
              const halfWidth = ctx.measureText(visible).width / 2 + 3 / scale;
              const cells: string[] = [];
              if (!schema) {
                for (
                  let cx = Math.floor((x - halfWidth) / cell);
                  cx <= Math.floor((x + halfWidth) / cell);
                  cx++
                )
                  for (
                    let cy = Math.floor((labelY - 11 / scale) / cell);
                    cy <= Math.floor((labelY + 3 / scale) / cell);
                    cy++
                  )
                    cells.push(`${cx}:${cy}`);
              }
              if (
                schema ||
                selected === n.id ||
                cells.every((key) => !labelCells.current.has(key))
              ) {
                ctx.fillText(visible, x, labelY);
                cells.forEach((key) => labelCells.current.add(key));
              }
              ctx.restore();
            }
            if (schema)
              countBadge(ctx, n.schemaCount, x + r * 0.72, y - r * 0.72, scale);
          }}
          nodePointerAreaPaint={(n, color, ctx) => {
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(
              n.x ?? 0,
              n.y ?? 0,
              typeStyle(source, n.label).size + 3,
              0,
              2 * Math.PI,
            );
            ctx.fill();
          }}
          linkCanvasObjectMode={() => "after"}
          linkCanvasObject={(l, ctx, scale) => {
            if (!schema && scale < 0.85) return;
            const a = l.source as Node,
              b = l.target as Node;
            if (a.x === undefined || b.x === undefined) return;
            const midpoint = linkMidpoint(
              { x: a.x, y: a.y ?? 0 },
              { x: b.x, y: b.y ?? 0 },
              l.__controlPoints,
            );
            ctx.save();
            ctx.font = `${9 / scale}px system-ui`;
            ctx.fillStyle = colors.linkText;
            ctx.textAlign = "center";
            ctx.fillText(
              l.entity.label,
              midpoint.x,
              midpoint.y - (schema ? 14 : 5) / scale,
            );
            ctx.restore();
            if (schema)
              countBadge(
                ctx,
                l.entity.schemaCount,
                midpoint.x,
                midpoint.y,
                scale,
              );
          }}
        />
      )}
      <div className="canvas-controls">
        {!schema && (
          <button
            title="Release pinned positions"
            onClick={() => {
              for (const n of data.nodes) {
                n.fx = undefined;
                n.fy = undefined;
              }
              positions.current[positionScope] = {};
              onPositionsChange?.({});
              localStorage.removeItem(`graph-layout:${positionScope}`);
              api.current?.d3ReheatSimulation();
            }}
          >
            Release pins
          </button>
        )}
        <details className="layout-picker">
          <summary title="Graph layout" aria-label="Graph layout">
            <FontAwesomeIcon icon={faLayerGroup} />
          </summary>
          <div>
            <span className="sidebar-label">LAYOUT</span>
            {layouts.map((option) => (
              <button
                key={option}
                aria-label={`${option[0].toUpperCase() + option.slice(1)} layout`}
                aria-pressed={layout === option}
                onClick={(event) => {
                  setLayout(option);
                  onLayoutChange?.(option);
                  try {
                    localStorage.setItem(`graph-layout-mode:${scope}`, option);
                  } catch {}
                  event.currentTarget
                    .closest("details")
                    ?.removeAttribute("open");
                }}
              >
                <strong>{option[0].toUpperCase() + option.slice(1)}</strong>
                <small>
                  {option === "force"
                    ? "Follow natural connections"
                    : option === "tree"
                      ? "Arrange a spanning forest"
                      : option === "sequence"
                        ? "Arrange in result order"
                        : "Arrange around a circle"}
                </small>
              </button>
            ))}
          </div>
        </details>
        <button
          title="Fit graph"
          aria-label="Fit graph"
          onClick={() => api.current?.zoomToFit(reduced ? 0 : 300, 70)}
        >
          ⌖
        </button>
        <button
          title="Zoom in"
          aria-label="Zoom in"
          onClick={() =>
            api.current?.zoom((api.current.zoom() ?? 1) * 1.3, 200)
          }
        >
          +
        </button>
        <button
          title="Zoom out"
          aria-label="Zoom out"
          onClick={() =>
            api.current?.zoom((api.current.zoom() ?? 1) / 1.3, 200)
          }
        >
          −
        </button>
      </div>
    </div>
  );
}
