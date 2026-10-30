# Tauri and Chrome graph explorer development plan

Updated: October 30, 2026. Status: v0.1 implementation, project portability, and the visual Query Builder revision are on the implementation feature branch, with qualification limits below. Delivery owner: David Hughes. David authorized implementation on October 28; broader review by Ryan and Prashanth remains available through the internal tracking issue. Milestones below describe the development sequence, not delivery-date commitments.

Build one React graph exploration interface that runs inside Tauri and in Chrome. Both hosts use the same Rust application service and `lance-csr` engine. Users open a supported Lance source, understand its schema, explore a bounded graph, run read-only Cypher, and inspect results. Node-type appearance is configured in the schema view and reused throughout the explorer.

Font Awesome Free is confirmed.

## Implemented scope and remaining qualification

The shared React explorer runs through both a native Tauri provider and a real Rust HTTP provider in Chrome. Source metadata, mapping validation, bounded connected samples, Cypher graph/table results, selected-entity properties, exact keys, atomic appearance persistence and source isolation are implemented. Schema inspection is itself a graph using the same canvas. Both canvases expose Force, Tree, Sequence and Chord layouts beside fit/zoom controls. Table exploration has an explicit Back to graph action. The searchable icon catalog contains all 1,422 icons in the pinned Font Awesome Free Solid package, initially revealing 24 choices. Source selection opens the schema automatically, with black/off-white live-count badges on types and relations. A left-panel Settings cog persists light/dark mode and a graph node limit of 1–5,000 (default 500) across both local hosts. Table rows show meaningful path summaries or nested-value previews with one row-details action; nested property values are readable without disclosure trees.

Anonymous one-hop relationship patterns now resolve configured endpoint types and preserve typed node/path identities. The current engine pin is `49db9f7fcfffb959bd54825123672ab1e791382f`; the original inspected references below remain the planning baseline. App regressions cover both anonymous returns, same-type endpoints, directed matches and aggregate counts. Engine validation passed 663 Rust tests, strict Clippy and 316 affected Python tests, including the stored IC14 fixture, with a temporary Rust-1.94-compatible validation lock. The app retains its own pinned, compatible dependency lock. Validation against that exact Git pin passes 14 frontend tests, five real Lance integration tests, strict workspace Clippy, and HTTP smoke checks for both anonymous forms, cancellation/recovery and unchanged source checksums. The rebuilt native bundle worker returns 131 rows / 36 nodes for both forms and 66 relationships for the named-path form. Both hosts were restarted. Chrome and native Tauri UI execution both show the expected graphs without crashing. After the Mac was unlocked, both anonymous queries were run directly in the desktop editor: 131 rows / 36 nodes for the node return, and 131 rows / 36 nodes / 66 relationships for the named-path return; the rendered native graph was visually verified. Full external LDBC benchmark datasets were not rerun.

Named local projects now support Create, Rename, Open and Delete from the left panel. Each project owns its source path, mapping, appearance, light/dark theme, node limit, query text, and schema/Explore layout choices. Writes use atomic replacement, stable file locks and workspace revisions; source-based preferences remain compatible and independent projects may reference the same database. Pending edits drain before switching, failed writes remain retryable, and deleted projects cannot be recreated by a stale editor. Opening revalidates source containment and current table metadata. Restored project queries wait for explicit execution; databases are never copied/deleted by project management, and dragged positions remain per host/version, isolated by project.

Project validation on October 29 passes 15 frontend tests and six real Lance integration tests, production/native builds, strict workspace Clippy and the expanded HTTP smoke suite. The latter exercises project CRUD, preferences, reopening and actual query-worker node limits while checking unchanged database checksums. Browser UI checks cover Create/Rename/Open, deletion confirmation/cancellation, and appearance/layout saves. A project created in Chrome was opened in the rebuilt Tauri bundle with its pink Person nodes, tree schema layout, light theme and 123-node limit; a query edited/run in Tauri reopened in Chrome. Test configuration was isolated from the user's normal settings and removed after verification. Both normal hosts were restarted; the native app was left on Projects with the demo source selected, ready to create a project.

The October 29 extension adds versioned full-project JSON import/export, per-project Saved queries, a project-wide Force-layout node distance, schema-based Cypher completion, and a schema-guided Query Builder with typed bound filters and isolated previews. First entry into Explore runs the anonymous `MATCH path = (a)-[]-(b) RETURN path LIMIT 50` query when there is no restored or edited query. The force simulation now responds to graph topology, node size and distance rather than every autosaved workspace object. Existing project files acquire default values for new fields when opened. Frontend tests increased to 22 and real Lance integration tests to eight; HTTP smoke exercises project portability, exact integer bindings, default anonymous queries, expansion, preview isolation and unchanged source checksums. The rebuilt native bundle opened an existing project, exported its JSON, then imported that file as a new project with an isolated settings directory. Chrome checks covered the default query, Saved queries, Query Builder preview and graph merge, table return navigation, and stable graph positions through query autosave. Browser JSON file selection could not be automated because the Chrome extension lacks local-file access; backend and native import/export checks passed.

The adopted discovery contract is a version-1 `graph-explorer.json` descriptor or a validated application workspace mapping. It identifies graph semantics; it does not claim an existing persisted CSR. Query sessions use bounded Arrow snapshots and the pinned `lance-csr` join engine. Stable node/edge keys, table versions, parser-based projection provenance and typed path records resolve the identity/result questions without an upstream engine refactor.

The initial source guard is 10,000 mapped rows / 64 MiB of source Arrow buffers, with one graph role per table. Queries run in disposable processes, with one active query, cancellation, a 10-second deadline and bounded retained/paged output. These controls isolate failures but do not establish a hard RSS quota. Multiple UNWIND clauses are explicitly rejected after a stress probe exposed an upstream panic in that shape. See the README for all supported layouts, limits and operations.

Validation on October 28 used macOS 26.6.2 arm64, Chrome 156.0.8078.48, Rust 1.94.0 and Node 23.9.0. The initial implementation passed six frontend contract tests and three real Lance integration tests. The settings/count-badge update passes eight frontend tests and four real Lance integration tests, including display-cap/curve-placement regressions, persistent settings, 1/500/5,000-node limits, and counts after deletion. The HTTP smoke suite covers credentials/origin/path scope, graph inspection, entity/scalar results, paging caps, read-only queries, real worker cancellation, error recovery and unchanged source checksums. Strict workspace Clippy checks pass. The native app bundle builds and opens; native Cypher returned the expected 24-node/26-edge KNOWS graph from the generated demo. That single demo query reported 55 ms and is descriptive only. The subsequent row-display update passes 14 frontend tests and production/native builds. Visual checks cover real path rows, exact nested values and property previews in Chrome and Tauri, including native keyboard row selection. Both hosts were restarted after the update.

Visual checks in Chrome and the native app cover schema/data graphs, tree/sequence layouts, contextual property types, query results and returning from tables. Saving a catalog icon and node radius in Tauri and reopening the source in Chrome restored the same settings. The updated desktop bundle and browser service were restarted. Visual checks cover both themes, source selection opening Schema, readable self-loop count badges, a five-node sample, and preferences restored across hosts/restarts; dark mode and the default 500-node limit were restored after testing. The demo and unrelated-layout tests use actual Lance tables; the [fixture manifest](../fixtures/manifest.json) records regeneration and input provenance.

Clean-source startup also passed at code revision `f662f76`: a separate source archive used empty npm and Cargo caches, a new build directory, fresh data and a separate workspace directory. `just start web` downloaded locked dependencies, compiled the Rust service (4 minutes 10 seconds on this host), generated its own Lance demo and served the UI on a separate loopback port. Repeat startup recognized the existing process. The complete HTTP/query smoke suite then passed from that copy, including source checksums and cancellation; its temporary runtime was stopped. The regular `just start` desktop command also reached its readiness signal. Native table-based keyboard selection opened the node inspector with nested fields, nulls and the exact `9007199254740993` value.

The October 29 visual revision adds a left-to-right path-building interaction. A fixed pattern canvas now shows each hop, branch, relationship direction, type icon and selected element. Selecting any node offers only mapped connections; longer paths scroll to keep the newest node visible. Pattern and Graph preview remain separately accessible. Preview staging can add the selected node/relationship or all results, keeps the dialog open, reports additions and limits, and suppresses the first-Explore default query so it cannot overwrite the staged graph. A real Lance multi-hop regression and browser/native UI checks cover 26 preview rows, 28 nodes, 50 relationships, idempotent staging and the selected-node case. The opening headline now says “A clearer view of your connected data.” Frontend coverage is 23 tests; eight real Lance integration tests, strict Clippy, production/native builds and HTTP smoke pass locally.

The follow-up revision fixes relationship-label hover positioning, adds text starts-with/ends-with/contains filters through bound string functions, and gives the pattern canvas drag and Shift-wheel pan, pointer-anchored wheel zoom, arrow/numeric keypad navigation, and retained zoom and Fit buttons. Generate Cypher opens its panel automatically. The compiler emits one connected pattern for a linear multi-hop path, or shared-variable clauses for branches, and returns only the participating node and relationship variables. Anchors and filters use typed parameters and the query retains its limit. The pinned lance-csr planner specifically skips selective-start reordering for named paths, so unnamed patterns make that planner optimization available. On October 29, 24 frontend tests, eight real Lance integration tests, strict Rust lint, the HTTP smoke suite and browser/native builds passed. In both hosts, the three-hop mixed-direction pattern preview returned 50 results with 36 nodes and 33 relationships, and Stage results added all of them. Chrome interaction checks covered drag pan, wheel zoom, arrow-key pan, keypad zoom and the retained +/- button; native keypad zoom was checked. No comparative performance benchmark has established an execution speedup.

Desktop distribution now uses GitHub native builds for Apple Silicon/Intel macOS, Windows x64 and Linux x64, with unsigned internal installers, checksums and generated build records. See [installation](installation.md) for the current package-check evidence. Publisher signing and notarization are deferred.

Remaining qualification: a full automated UI matrix, macOS versions other than the tested host, interactive Windows/Linux desktop behavior, broad query/performance capacity, hard memory quotas, and independent teammate execution. The private repository and pinned engine dependency are accessible to the assigned reviewer; clean-checkout validation is recorded in the PR. Merge and deployment remain separate actions.

## Product decisions

| Area | Proposed v0.1 decision |
| --- | --- |
| Desktop | Tauri 2 host; first qualification target is macOS Apple Silicon. Windows and Linux need separate build and interaction qualification. |
| Browser | A working Chrome application with live Cypher through a local Rust HTTP service. A static graph demonstration alone does not satisfy browser acceptance. |
| Shared frontend | One React/TypeScript explorer package, identical components, styles, interaction state and typed provider contract. Only source selection and transport vary by host. |
| Renderer | Use `react-force-graph-2d` with the shared graph transformation and interaction code. |
| Data access | Source datasets are read-only. Graph mapping and appearance are application metadata stored separately from Lance data. |
| Graph interpretation | Explicit, validated node/relationship mappings. Unrelated tables never become a graph through guessed column names. |
| Querying | Cypher editor is mandatory in v0.1. Graph, path and scalar/table results retain their actual meaning. |
| Design | Spacious framed workspace, restrained dark default, graph given most space, contextual inspectors and expandable details. |
| Appearance | Font Awesome Free icons, node-type colors and sizes, and display-name property; one shared presentation model drives schema and graph views. |

Chrome is a browser host, not an embedded browser feature inside the desktop app. The initial web service runs on the user's machine and serves both the frontend and API from one origin. Remotely hosted, multi-user access is a later deployment decision.

## Reuse and engine findings

Planning inspected `lance-csr` at `dbb8e9fa1dcf0b87daa0700fa0795127e604b2d8`. These are inspected revisions, not claims about the latest remote release. Refresh and pin the selected dependencies during milestone 0.

- The public [Rust engine](https://github.com/hyperdimensionalcomputingai/lance-csr/blob/dbb8e9fa1dcf0b87daa0700fa0795127e604b2d8/crates/lance-csr/src/engine.rs) already exposes `EngineSource`, `CypherEngine`, `execute_stream`, dataset versions and CSR statistics. Build a small application service around that API rather than copying the engine into this repository.
- The reviewed engine builds optional CSR state in memory during session construction. The reviewed `DirNamespace` resolves table locations; it does not establish a persisted graph descriptor. Do not label a source “indexed” from its directory shape or endpoint-like columns.
- [`GraphConfig`](https://github.com/hyperdimensionalcomputingai/lance-csr/blob/dbb8e9fa1dcf0b87daa0700fa0795127e604b2d8/docs/graph-schema.md) maps labels and relationships to datasets. Names normalize case, and unlabeled `MATCH (n)` is not a valid generic starter query for this revision. Generate examples using actual supported labels.
- Whole-node projection expands configured properties, while [rich paths](https://github.com/hyperdimensionalcomputingai/lance-csr/blob/dbb8e9fa1dcf0b87daa0700fa0795127e604b2d8/docs/cypher.md) have an Arrow struct representation. Rich paths can materialize participating tables and carry query-local relationship identities. Neither arbitrary result-column names nor those relationship IDs establish durable graph identity.
- The [Rust usage contract](https://github.com/hyperdimensionalcomputingai/lance-csr/blob/dbb8e9fa1dcf0b87daa0700fa0795127e604b2d8/docs/rust.md) supports streamed results and cooperative deadlines, but joins, sorts and aggregates can buffer. Engine construction can scan endpoint statistics even without CSR. A small canvas limit therefore does not establish bounded backend memory or startup cost.

The implementation adopts the saved-descriptor interpretation under David's implementation authorization: mapping validity is reported separately from acceleration, and no persistent index is created. Supporting an externally persisted CSR format remains a future compatibility task requiring a specified format.

## Progressive reveal and the main journey

Open source → browse tables and schema → open a compatible graph → view a connected sample → run Cypher → inspect a node or relationship → customize a type when needed.

Use a viewport-filling frame with an internal scroll owner for each panel. The top bar contains the active source, honest graph state and source action. The left sidebar contains datasets/tables and the Graph/Schema destinations. A quiet footer reports sample/result counts, limits and connection state; build/runtime details expand on demand.

| User state | Visible by default | Revealed by an action |
| --- | --- | --- |
| No source | Open source action and short supported-source guidance | Recent sources and connection details |
| Source open | Table names/count, known metadata, graph readiness | A table's columns, Arrow types, nullability and graph role |
| Graph ready | Centered canvas, readable labels and arrows, fit/zoom, compact Cypher dock | Filter controls, result table, execution details |
| Node or edge selected | One contextual right inspector with identity and property values | Nested fields, long values, source table, advanced details |
| Schema selected | Type relationship diagram, compact type list and type labels | Selected type's Properties and Appearance sections |
| Appearance opened | Preview, icon picker, color and size controls | Searchable icon catalog and exact color entry |
| Query running | Run becomes Cancel, elapsed state | Detailed errors or execution diagnostics when needed |

The Cypher dock opens at a compact, useful height for graph-capable sources, with a schema-valid starter query, Run and Cmd/Ctrl+Enter. It can resize or collapse to an obvious query bar. The inspector opens on selection and can collapse to a discoverable rail. Selecting another object updates the same inspector. On narrow windows the inspector overlays rather than squeezing the graph; closing it restores focus.

Do not display query history, a permanent appearance panel, every property, every filter and a full legend simultaneously. Counts must distinguish displayed nodes/edges from known source totals. Hide dense unselected labels as zoom/density requires, while preserving selected labels and inspection. Provide text and icons alongside color, visible focus, keyboard-accessible node/edge lists through table results, adequate hit targets, and reduced-motion behavior.

Follow the workspace UI style guide's framed layout, contextual right inspector, internal scrolling and interaction states. Keep source metadata and errors discoverable when there is no graph.

## Schema view and property inspection

The schema workspace has a graph-type diagram and a selectable type list. Nodes represent node types, arrows represent declared relationship types, and both link back to source tables. A raw dataset without a graph mapping still exposes its Arrow schema; it does not acquire invented relationships.

Selecting a node type reveals its ID mapping, display-name property, source table, property names, logical/Arrow types and nullability. Relationship selection shows endpoints and its properties. Expand nested structs/lists on demand; show vector element type and dimension without rendering every vector element. Distinguish unknown metadata from zero counts or missing properties.

Read table counts and row counts from available catalog/manifest metadata where supported. Mark unavailable counts as unknown; opening the schema browser must not trigger a full data scan or instantiate the query engine.

The node/edge inspector reuses one typed property presentation: name, type, value, copy action and source context. It handles null, empty, missing, loading and error states distinctly. Long text wraps. Nested values are shown directly as labeled paths, with simple lists inline; only large collections use a single load-more control. Query rows show previews and expose the full field list through one row-selection action. Fetch properties for the selected entity within a bounded response rather than loading all properties into the canvas. Stale responses cannot replace the current selection after switching node, dataset or result.

Appearance changes available on each node type:

| Control | Behavior and acceptance |
| --- | --- |
| Icon | Search a curated Font Awesome Free catalog, select an icon or reset it. The same semantic icon appears in the schema, graph, legend and inspector. Unknown icons have a safe fallback. |
| Color | Accessible palette plus valid custom color entry, with preview. Update every visible node of that type and its schema representation. Selection/focus remain distinguishable. |
| Size | Small/medium/large presets backed by one validated radius range. Graph painting, label offset, collision spacing and hit testing use the resolved radius. The schema preview shows the same choice at its own diagram scale. |
| Display name | Choose an eligible property, with a stable ID fallback. Labels update consistently in samples, query graphs and inspectors. |

Use the [official React integration](https://docs.fontawesome.com/web/use-with/react) for DOM icons and bundle selected Free icon assets locally. For the canvas, reuse their SVG path definitions through cached drawing data; verify clipping, contrast and scaling in Chrome and Tauri. Do not depend on an external icon CDN or installed system font. The renderer's [custom canvas callback](https://github.com/vasturiano/react-force-graph) supports this extension.

These settings edit graph presentation and declarative mappings. Changing source column types, rewriting properties, deleting types or migrating source data is outside this read-only release.

## Persistence and identity

Keep three concepts separate: source schema observed from Lance; validated graph mappings; user presentation preferences. A versioned application workspace stores mappings and per-type icon/color/size/display-name overrides outside the source directory.

- The backend owns the canonical workspace file in a user configuration directory and serves it through both transports. The same local workspace can be opened by desktop and Chrome; browser local storage is not the source of truth for graph appearance.
- Key presentation by a persisted workspace/source identity, mapping revision and stable type identity. Key selection and positions additionally by the pinned dataset version set. Switching sources cannot leak settings or selection across unrelated datasets.
- Compatible source refreshes retain type appearance. Changed/removed mappings trigger validation and an explicit reset or remap path; unrelated preferences survive. Reopening the workspace restores saved settings in both hosts.
- Preview edits immediately, debounce durable saves, and show Saving/Saved/Retry status. Validate in Rust as well as the UI. Use atomic writes and revision checks under a write lock so simultaneous desktop/browser edits cannot silently overwrite one another. Reset applies only to the selected type.
- Nodes use a source/table/type namespace plus an exact typed key. Keep 64-bit integer and decimal values lossless over JSON; never coerce identifiers through JavaScript floating point.
- For v0.1 graph datasets, require a mapped relationship key or a verified row locator stable within the pinned table version. Preserve self-loops and parallel edges. Query-local path IDs must be reconciled to this identity before graph merging or persistent selection; unsupported identity gets an explicit diagnostic, not endpoint-based deduplication.
- Store typed values with schema information so timestamps, lists, decimals and nulls render consistently. Never infer graph entities solely from column names such as `source` and `target`.

## Shared architecture

```mermaid
flowchart TB
  UI[Shared React GraphExplorer]
  P[Typed provider contract]
  T[Tauri adapter]
  H[Browser HTTP adapter]
  IPC[Tauri Rust commands]
  HTTP[Local Rust HTTP host]
  CORE[Shared Rust explorer service]
  ENGINE[lance-csr public Rust API]
  DATA[Read-only Lance sources]
  STATE[Workspace mappings and appearance]
  UI --> P
  P --> T --> IPC --> CORE
  P --> H --> HTTP --> CORE
  CORE --> ENGINE --> DATA
  CORE --> STATE
```

The shared React package must not import Tauri modules or depend on Tauri globals. The desktop entry point supplies the native provider; the web entry point supplies the HTTP provider. Use [Tauri commands](https://v2.tauri.app/develop/calling-rust/) for native calls, keeping heavy engine work off the UI thread. Tauri uses the operating system's [webview](https://v2.tauri.app/concept/architecture/), so Chrome validation alone does not qualify desktop rendering.

Keep the initial repository structure small:

```text
packages/explorer/       Shared React UI, provider types, style resolver and tokens
apps/web/                Vite browser entry point and HTTP adapter
apps/desktop/            Tauri frontend entry point, native adapter and src-tauri
crates/explorer-core/    Source sessions, mapping, queries, identity and workspace storage
crates/explorer-server/  Thin HTTP host for explorer-core and built web assets
fixtures/               Deterministic real Lance dataset generator and manifests
docs/development-plan.md
```

Pin `lance-csr` as a versioned or commit-pinned dependency with compatible Lance/Arrow/DataFusion versions. Do not require a developer's sibling checkout. Coordinate a shared consumption path with the internal tracking issue; avoid maintaining two diverging copies of the same graph component.

The provider exposes a small set of operations: open/close a source session, list tables, get schemas, validate/apply a graph mapping, report capabilities, sample a connected neighborhood, execute/cancel/page a query, inspect an entity, and load/save workspace preferences. Method names are proposed application APIs, not existing engine methods.

Responses carry session and request IDs, pinned table versions, structured errors, completeness/truncation, and typed graph/table payloads. Capability flags describe actual availability, including schema-only, mapped graph, query support and acceleration state. Reject stale responses after session changes. Release cursors, streams and sessions on cancellation, disconnect, expiry and application exit.

Prove entity conversion from the engine's projection metadata and typed path records. If the public API cannot expose enough origin/type information, add a focused upstream result-metadata extension before claiming arbitrary supported Cypher graph output. Do not guess from aliases or parse query text with regular expressions.

## Dataset opening and query limits

Support two explicit source forms first: one local Lance dataset for schema inspection, and a supported local directory of Lance tables with a validated graph descriptor. Qualify an actual LanceDB-created directory separately, including table enumeration and layout behavior for the selected version. Use its schema metadata as described by [LanceDB](https://docs.lancedb.com/tables/schema); source schema mutation APIs are not part of the explorer.

Desktop selects a source through a native dialog. The web launcher configures an allowed source/root on the server; Chrome chooses from exposed sources or submits a validated path beneath that root. Chrome does not directly open arbitrary native Lance paths. Resolve canonical paths, reject escapes, and never expose an unrestricted filesystem browser. Serve the browser UI/API from one loopback origin with host/origin validation and a session credential; reject cross-origin mutation requests. Tauri command permissions cover only required capabilities.

Recognized, valid metadata enables opening a graph session. Missing mapping leaves a useful schema view with a Load mapping action. Incompatible metadata reports its version and validation failures. The mapping workflow explicitly binds node tables/keys, relationship tables/keys/endpoints, display names and properties, with duplicate-key, dangling-endpoint, case-collision and type diagnostics. No automatic source writes or implicit durable indexing occur.

Initial graph: choose a seed from an eligible mapped node and sample breadth-first, continuing across additional components or isolated nodes to fill the configured node budget. Default is 500 nodes, with a user maximum of 5,000. A fixed seed is available to tests; Re-sample changes the seed. Sampling is exploratory, not statistically representative.

Proposed starting budgets to validate in milestone 0: a shared configurable display budget for samples/query graphs, default 500 nodes/1,000 edges and maximum 5,000 nodes/10,000 edges; 100 table rows per page; 5,000 retained rows or 10 MiB per result, whichever is reached first; 10 seconds per query. These are provisional product limits, not measured capacity claims. The backend enforces limits and labels incomplete results.

Use a retained bounded result cursor for table paging rather than rerunning unstable queries with offsets. Drop streams once caps are reached and disclose truncation. A graph/table result may offer both views; a scalar aggregate remains a table. Mixed records keep all returned fields in the table and visualize only explicitly typed graph values.

Query validation is parser/AST based and read-only. Do not rewrite arbitrary Cypher by appending `LIMIT`. Carry the same deadline through stream creation and polling, combine the engine's cooperative checks with timeout/cancellation, and report partial results explicitly. Bound concurrency to one active user query per session initially.

Measure engine-open scans, CSR allocation and rich-path inventory memory separately from transfer/rendering. Validate a backend memory budget and supported query shapes in the engine spike. If in-process execution cannot enforce the required responsiveness/resource bound, reject the unsupported shape or use an isolated query worker before shipping it; frontend caps are not a substitute. Session acceleration initialization must show progress and must not freeze the shell.

## Delivery milestones and acceptance gates

| Milestone | Deliverable | Exit check |
| --- | --- | --- |
| 0 — Contracts and feasibility | Pin source revisions; agree graph-descriptor versus index semantics, first datasets, identity rules and budget; inspect graph reuse. Prototype real Rust queries and result conversion. | Reviewer agreement on scope; real examples cover node, relationship, path and scalar results, duplicate/parallel edges, cancellation and memory behavior. Any required engine changes are identified explicitly. |
| 1 — Shared foundation | React explorer package, two thin host entries, Rust core and HTTP host; portable `just` startup and dependency locks. | The same explorer opens a real generated Lance source in both Tauri and Chrome. No Tauri imports in the shared package; no platform investigator service or sibling checkout required. |
| 2 — Sources and schema | Table discovery, raw Arrow schema, graph descriptor validation, type diagram and source status. | Single dataset, mapped directory, missing/incompatible mapping and invalid paths all produce correct states. Inspection leaves source files/versions unchanged. |
| 3 — Bounded graph and inspector | Connected sample, labels/arrows, pan/zoom/drag/fit, stable identity, node/edge properties and source-table highlighting. | Correct direction, self-loops, parallel edges and overlapping node keys across types. Selection and layout survive intended navigation without leaking across sources. |
| 4 — Cypher workflow | Resizable syntax-highlighted editor, Run/Cancel/shortcut, typed graph/table conversion, result paging and visible limits. | Supported graph/path queries render correctly; count/aggregate results remain tables; unsupported queries, timeout, cancellation, large values and stale responses are handled in both hosts. |
| 5 — Schema appearance | Font Awesome Free picker, type color/size/display-name controls, immediate graph updates and durable workspace storage. | Changing a type updates preview/sample/query results; survives navigation, reopen and Chrome reload; the same workspace shares settings across hosts and detects save conflicts. |
| 6 — Qualification and handoff | Regression tests, local performance measurements, accessibility/visual checks, clean-checkout instructions and desktop/browser builds. | Full acceptance journey passes on named versions of macOS/Tauri and Chrome; remaining platform limits are recorded; David, Ryan and Prashanth review the demonstrable outcome. |

Build vertical slices in that order. Milestone 1 proves both hosts early; browser functionality is not postponed until desktop is finished. The first demonstrable slice is open source → schema → connected sample → node properties in both hosts. The complete v0.1 includes Cypher and persistent schema appearance.

## Verification and reproducibility

Use real generated Lance datasets and actual Rust/provider responses; no mock providers or fabricated engine responses. Generate a small named fixture from a fixed seed, with a manifest and explicit node/edge keys. Include two unrelated table/column layouts, an isolated node, parallel edges, a self-loop, nested/nullable properties, a large integer and deliberately invalid mappings. Larger scale cases use a deterministic generator with recorded parameters and checksums.

Test pure transformations, typed value encoding, style precedence and ID namespacing with unit tests. Test mapping/open/query/inspection/persistence through the real Rust core and both adapters. Retain the renderer input-mutation regression. If `lance-csr` changes are needed, run its affected Rust and Cypher regression suites, including the existing 30-query and 14-query sets; record results without implying previously unsupported queries pass.

Use Chrome end-to-end tests against the real local service, plus native Tauri integration/interaction tests. Qualify the [documented Tauri WebDriver route](https://v2.tauri.app/develop/tests/webdriver/) against the pinned toolchain; use real IPC and disable mocking. Keep test-only instrumentation out of release binaries. Verify keyboard operation, narrow-window layout, inspector focus, reduced motion, long values, labels/icons and nonblank centered canvases visually in both hosts.

Record cold/warm startup, first useful graph, query latency, peak backend memory, transferred bytes and interaction responsiveness on named hardware/dataset sizes. Tune provisional limits using those measurements. Cancel must make the UI immediately responsive; verify backend work actually stops or record/restrict noninterruptible operations. Confirm read-only operation by comparing source versions and file inventories/checksums before and after the journey.

Implemented commands: `just start` prepares dependencies/configuration and starts desktop; `just start web` prepares the same core plus local web service and reports the Chrome URL; `just test`, `just lint`, `just build`, `just smoke` and `just stop` cover validation and lifecycle. Repeated startup preserves data/configuration and recognizes its running process. The README documents host prerequisites, generated data and qualification limits.

Before delivery, run documented startup and validation from a clean checkout on the exact proposed revision. A teammate must obtain or deterministically regenerate every needed dataset without David's paths/caches. No hosted CI is required. Any later PR or merge needs the workspace remote-team reproducibility assessment; this plan does not authorize a merge or deployment.

## Deferred scope and decisions still needed

Defer graph/property writes, source-schema migrations, persistent index creation, 3D, analytics/Graph500, LLM features, Vortex, production cloud authentication and complex version comparison. Query history, schema autocomplete, interactive neighbor expansion and image export are later enhancements. Keep the provider boundary suitable for embedding without adding a universal storage layer.

The contracts above settle the initial implementation choices. Remaining work expands qualification and distribution rather than adding the requested schema/appearance features or live Chrome support, which are included in v0.1.
