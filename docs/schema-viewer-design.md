# Schema viewer: graph and ERD views

Status: approved 2026-11-30; implemented on `feat/schema-viewer`.

## Summary

The **Schema** page gets two views of the same validated mapping, switched by a
two-button toggle:

- **Graph**: node types as nodes and relationship types as edges, like Neo4j's
  `CALL db.schema.visualization()`. This view exists today. It changes in two
  small ways: it is gated on validation, and parallel relationship types between
  the same two node types no longer draw on top of each other.
- **Tables**: an entity-relationship diagram in the style of dbdiagram.io. It
  draws every mapped table as a box of columns. Lines run from each relationship
  table's endpoint columns to the key column of the node table they reference.
  For `PERSON`, `HAS_LOCATION(src, dst)` and `LOCATION`, the diagram draws
  `HAS_LOCATION.src → PERSON.id` and `HAS_LOCATION.dst → LOCATION.id`.

Both views render only after the mapping has passed validation. Until then the
page shows why and offers the review.

All the data is already on the frontend's `Source`, so this needs **no Rust
or RPC changes**. The work is frontend only: one new component, one small
layout helper, a gate and a toggle.

## What exists today

### Mapping validation

Validation came in with #18 (data checks) and #20 (discovery and review), and
#43 refined the endpoint guesses.

1. On open, `ProbeApp` calls `review-status`. `discovery::status` hashes each
   table's pinned manifest and schema (`inventory`), derives check stamps for
   every key and endpoint (`checks`), and compares them with the
   `AcceptedReview` saved in `workspace.review`. `validated` is true only when
   the saved mapping exists and every current stamp matches the accepted
   receipt.
2. If it is not validated, `review-prepare` runs discovery and data checks in a
   worker process. A clean result with no guesses is accepted at once
   (`review-accept`). Otherwise the review dialog (`GraphReview`) opens.
3. `review-accept` re-checks the inventory, saves the mapping together with the
   `AcceptedReview` receipt, and issues a new `sessionId`. The `review-status`
   effect then runs again and reports `validated: true`.
4. Null or duplicate keys block acceptance. Null or missing endpoints are
   warnings: the user must acknowledge them (`acknowledgeWarnings`), and they
   are kept in `AcceptedReview.warnings`.
5. Bind-linked sources (`workspace.etlLink`) skip the local review. Their
   mapping comes from the Bind publication.

The frontend already gates graph work on this. `sample()` and `run()` both
refuse unless `source.workspace.etlLink || reviewStatus?.validated`, and the
core's `warm()` uses the same rule (`review_ready || etl_link`).

### Schema page

- `view === "schema"` renders `Schema` in `ProbeApp.tsx`. With a mapping it
  draws `schemaGraph(source)` (`schema-graph.ts`) on `GraphCanvas` with
  `schema` set: node types as nodes with row-count badges, and relationship
  types as edges with counts. Selecting a node or edge opens `TypeInspector`
  or `RelationshipInspector`, which already list the table's columns and types.
  Layouts (force, tree, sequence, chord) come from `layouts.ts` and are saved
  per project as `layouts.schema`.
- With no mapping, it lists the raw source tables and their fields.
- **It is not gated on validation.** A saved but stale mapping still draws,
  even after its tables changed and `review-status` reported
  `validated: false`.

### Data already on the frontend

| Need                                                                                    | Where it comes from                                  |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Node types: label, table, key, display column                                           | `source.mapping.nodes`                               |
| Relationship types: label, table, optional record key, endpoint columns, endpoint types | `source.mapping.edges`                               |
| Columns: name, Arrow type, nullable, nested children                                    | `(source.publishedTables ?? source.tables)[].fields` |
| Row counts at the pinned version                                                        | `Table.rows`, counted when the source opens          |
| Acknowledged endpoint warnings                                                          | `source.workspace.review.warnings` (`DataFinding`)   |
| Gate                                                                                    | `reviewStatus.validated`, or `workspace.etlLink`     |
| Type colours and icons                                                                  | `typeStyle(source, label)` in `appearance.ts`        |

## Design

### Data: frontend only

Add a pure function next to `schemaGraph` in `schema-graph.ts`:

```ts
schemaTables(source): {
  tables: {
    name; role: "node" | "relationship"; label; rows: number | null;
    columns: { name; dataType; nullable;
               key?: true;                                  // node key or record key
               references?: { table; column; label } }[];   // endpoint column → node key
  }[];
  links: { from: [table, column]; to: [table, column];
           warnings: DataFinding[] }[];                     // acknowledged findings for this endpoint
}
```

It derives everything from `source.mapping`, the tables and
`workspace.review.warnings`. It runs no queries and needs no core command:
validation has already done the expensive scans, and its receipt is on the
source.

Why not a core command: the core would return the same mapping and fields the
frontend already has. That would add an RPC to both hosts and a wire contract
for no new information.

### Entry point and toggle

- The entry point stays **Schema** in the sidebar. No new nav item.
- A segmented control, **Graph | Tables**, sits in the Schema toolbar next to
  **Edit mapping**. It is two `aria-pressed` buttons, like the existing toolbar
  buttons.
- The choice is a per-viewer convenience saved in `localStorage`
  (`dataprobe:schema-view`, with every read and write wrapped in `try/catch`).
  It defaults to Graph.
- Selection is shared. Clicking a table header in Tables, or a node or edge in
  Graph, sets the same `Selection` (`type` or `relationship`), so the existing
  inspectors work unchanged and the selection carries across the toggle.
- The "Inspect a type…" picker in the context bar works in both views.

### Graph view: keep it, with two fixes

- Reuse `Schema`, `schemaGraph` and `GraphCanvas` as they are, with the existing
  layouts and saved positions.
- **Fix:** today `linkCurvature` gives every non-loop schema edge `0.12`, so two
  relationship types between the same pair of node types (for example
  `PERSON-LIVES_IN→LOCATION` and `PERSON-WORKS_IN→LOCATION`) draw on top of
  each other, labels included. In schema mode, spread parallel edges by their
  index within the pair. This is a few lines in `GraphCanvas`.
- **Detail kept as is:** labels and counts on the canvas, properties in the
  inspector. Neo4j's schema view shows labels and types only. Property lists on
  the canvas would crowd it, and the Tables view now covers that need.
- **Added to `RelationshipInspector`:** the acknowledged endpoint warnings for
  that relationship, one line per finding (for example "`knows.dst`: 12 of
  4,000 values are not in `people.id`"). The graph view otherwise hides that
  some relationships are partial.

### Tables view (ERD)

A new `SchemaTables.tsx` component renders SVG, not `GraphCanvas`.

Why SVG and not the canvas:

- ERD lines must end on a specific column row, not at a node's centre, and the
  tables are fixed-size rectangles, not circles in a force simulation.
  `GraphCanvas` is about 1,150 lines built around force layout, grouping,
  expansion and the action ring. A third mode would add branches to most of it.
- SVG text is crisp at any zoom, inherits the theme's CSS tokens, and can be
  read by screen readers. Table and column names become real text.
- jsdom can test SVG. Component tests can assert the tables, the badges and
  that `HAS_LOCATION.src` connects to `PERSON.id`, as `GraphReview.test.tsx`
  does for the review. A canvas cannot be tested this way.

What it reuses: `schemaTables` for the data, `typeStyle` for header colours and
icons, the shared `Selection` and inspectors, and the level assignment from
`layoutPositions("tree")`.

**Layout.** Extract the breadth-first level pass in `layouts.ts` into an
exported `levels(graph)`. `layoutPositions` keeps using it, so the existing tree
layout does not change. The ERD builds a table graph that follows relationship
direction: source node table → relationship table → target node table. Levels
then become columns from left to right, and each column stacks its tables by
their real heights with a fixed gap. For `PERSON → HAS_LOCATION → LOCATION`,
that gives three columns in reading order, and relationship tables naturally
sit between their endpoints. The layout is deterministic, with no simulation.

```
┌ PERSON · 1,204 ─┐      ┌ HAS_LOCATION · 3,880 ┐      ┌ LOCATION · 310 ┐
│ ⚿ id      Int64 │●───▶│ → src         Int64  │      │ ⚿ id    Int64  │
│   name    Utf8  │      │ → dst         Int64  │●───▶│   name  Utf8   │
│   born   Int32? │      │   since     Date32?  │      └────────────────┘
└─────────────────┘      └──────────────────────┘
  ⚿ key   → endpoint   ●───▶ relationship direction   ? nullable
```

**Interaction.** Pan by dragging the background, zoom with the wheel or
pinch, and **Fit** on open and from a button. Clicking a table selects its type.
Hovering a line highlights it and both columns it joins. Dragging a table's
header moves it, and the position is saved (see Decisions).

**What each table shows, and why:**

| Detail                                                       | Shown?                                                                     | Why                                                                                                                                                                                  |
| ------------------------------------------------------------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Table name, and the graph label when it differs              | Yes                                                                        | The ERD is about tables, but users query by label.                                                                                                                                   |
| Role (node or relationship) as the header icon and colour    | Yes                                                                        | Node tables use their type's colour and icon from `typeStyle`, matching the graph view. Relationship tables use a neutral header with the arrow icon, as in `RelationshipInspector`. |
| `sourceType → targetType` under a relationship table's name  | Yes                                                                        | It reads like the graph edge, and it is the user's own mapping.                                                                                                                      |
| Row count                                                    | Yes, when `Table.rows` is known                                            | It is already counted at the pinned version, so it costs nothing. Bind publications may lack it; then it is omitted, not shown as 0.                                                 |
| Columns: name, short Arrow type, `?` when nullable           | Yes                                                                        | Type mismatches between an endpoint and a key are the usual mapping mistake.                                                                                                         |
| Key badge on the node key and on a relationship's record key | Yes                                                                        | Validation guarantees these are non-null and unique, because null or duplicate keys block acceptance. So the badge is true.                                                          |
| "Grouped by endpoints" note on keyless relationship tables   | Yes                                                                        | It matches the inspector's wording from #20, and explains why no key badge appears.                                                                                                  |
| Reference badge on endpoint columns                          | Yes                                                                        | These are the columns the lines start from.                                                                                                                                          |
| Nested struct or list columns                                | One row, type only                                                         | Children cannot be keys or endpoints. The inspector still shows them in full.                                                                                                        |
| More than 12 columns                                         | Key and endpoint rows always shown, the rest collapsed behind "+N columns" | Wide tables would push everything else off screen, while the lines only need keys and endpoints. Expanding is a click on the row.                                                    |
| Unmapped (excluded) tables                                   | Only with **Show unmapped tables**                                         | They have no checked keys or roles, so they are greyed and have no lines or badges. Off by default, because the diagram is the validated mapping.                                    |
| Distinct counts, cardinality statistics, sample values       | No                                                                         | They need column scans. Validation already scanned what matters and recorded only the outcome.                                                                                       |

**Line ends.** Each line is a plain directed arrow: a dot where it leaves and
an arrowhead where it arrives, following the relationship. It runs from the
source node's key to the relationship's source column, and from the
relationship's target column to the target node's key, so reading along the
arrows gives `PERSON → HAS_LOCATION → LOCATION`, like the graph edge. There are
no cardinality marks. Every line joins a relationship endpoint column to a node
key, and validation guarantees that key is unique and non-null, so every line is
many-to-one. Crow's-foot marks would be the same on every line and would compete
with the arrows. If an acknowledged warning says some endpoint values are null
or missing from the key column, the line is dashed in the warning colour and its
tooltip gives the finding's message. The diagram then does not claim a
reference that the data only partly satisfies.

### Validation gate and empty states

Introduce one helper and use it in `sample()`, `run()` and the Schema page, so
the three cannot drift apart:

```ts
const graphReady =
  !!source?.mapping &&
  (!!source.workspace.etlLink || reviewStatus?.validated === true);
```

| State                                                                    | Schema page shows                                                                                                                                                                               |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No mapping                                                               | The raw source-table list, as today. It is the only useful view before a mapping exists, and it does not claim any relationships.                                                               |
| Mapping, `review-status` still pending                                   | "Checking the mapping…" with the existing busy styling. No toggle.                                                                                                                              |
| Mapping, not validated (stale receipt, changed tables, review cancelled) | "The schema views need a validated mapping. The tables or mapping changed since it was last checked." The **Review mapping** button opens the existing review dialog. No toggle and no diagram. |
| Review in progress (dialog open)                                         | Same as not validated, behind the dialog.                                                                                                                                                       |
| `review-status` or `review-prepare` failed                               | The error, through the existing `ShownError`, plus **Review mapping**.                                                                                                                          |
| Validated with acknowledged warnings                                     | Both views, with warnings marked as described above.                                                                                                                                            |
| Validated, or Bind-linked                                                | Both views.                                                                                                                                                                                     |
| Mapping with zero relationship types                                     | Both views: just boxes or circles. The context bar says "0 relationship types".                                                                                                                 |

Bind-linked sources count as validated, as they do for `sample()` and `run()`
today. Their mapping is checked at publication and cannot be edited locally.

### Tests

- `schema-graph.test.ts`: `schemaTables` on the PERSON / HAS_LOCATION /
  LOCATION fixture gives the right key and reference columns and two links. A
  keyless relationship has no key badge. A warning attaches to the right link.
- `layouts.test.ts`: `levels` puts the relationship table between its
  endpoints. The existing tree positions are unchanged.
- `SchemaTables.test.tsx`: it renders table names and columns, draws a link
  element for each endpoint, and selecting a header calls `onSelect` with the
  right label.
- A gate test, beside `graph-opening.test.tsx`: unvalidated shows the empty
  state and no toggle, and validated shows the toggle.

### Files touched

- `packages/app/schema-graph.ts`: add `schemaTables`.
- `packages/app/layouts.ts`: export `levels`, and use it in `layoutPositions`.
- `packages/app/SchemaTables.tsx` (new): the SVG ERD.
- `packages/app/ProbeApp.tsx`: the `graphReady` helper, the gate in `Schema`,
  the toggle, and warnings in `RelationshipInspector`.
- `packages/app/GraphCanvas.tsx`: parallel-edge curvature in schema mode.
- `packages/app/style.css`: ERD styles that use the existing tokens.
- `USAGE.md`: a short "Schema views" section.

There are no changes to `crates/` or `apps/`.

## Decisions (review, 2026-11-30)

1. **Gating:** yes. A stale mapping shows the "needs a validated mapping"
   state, not its old schema.
2. **Toggle labels:** "Graph | Tables".
3. **View choice:** saved per viewer in `localStorage`.
4. **Dragging:** ERD tables are draggable. Positions are saved per viewer in
   `localStorage`, keyed like the graph canvas's pins (project, source and table
   versions). A changed mapping starts again from the automatic layout, and
   **Reset table positions** clears them.
5. **Unmapped tables:** a **Show unmapped tables** option in the Tables view
   draws them greyed, with no lines and no key or endpoint badges. It is off by
   default.
6. **Wide tables:** collapse beyond 12 columns, keeping key and endpoint rows.
7. **Bind-linked projects** still need checking against a live Bind
   publication, which was not available here.

## Not checked

The Neo4j/yFiles and dbdiagram.io reference pages were not re-read for this
draft; the design follows their well-known conventions. The Tables and Graph
views were checked in the web host on the demo data; Bind-linked projects were not.
