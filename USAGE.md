# DataProbe usage

DataProbe browses local Lance tables, displays mapped graphs and runs read-only
Cypher queries. It saves projects, graph mappings and presentation settings outside
your source data. Queries run on [lance-csr](https://lance-csr.hdclabs.ai/), the
same engine you use from Python and Rust. Bind integration is optional.

## Start the application

Open the installed **DataProbe** desktop app. It does not require Docker,
Bind or development tools. See the [installation guide](docs/installation.md)
for installers, operating-system requirements and updates. Quit and reopen the
desktop app after replacing its build.

From a source checkout, install the [README prerequisites](README.md#startup-and-validation),
then run commands from the repository root:

```sh
just start           # desktop with dependencies and demo data prepared
just start web       # browser and local Rust service
just stop            # stop processes started by this checkout; retain data/settings
```

The browser service defaults to `http://127.0.0.1:3917`. First compilation can take
several minutes. `PROBE_PORT` selects another browser port; stop the
checkout's runtime before changing its configuration. Desktop and browser share
the same interface and can share a workspace directory.

Running `just start web` again rebuilds the service and restarts it when the
running process predates the build. If the browser reports that DataProbe's local
service is older than the window, run `just start web` to restart it. Settings
use `PROBE_*` environment variables.

Use **Collapse** below Settings to reduce the navigation panel to an icon rail.
Hover over an icon for its name; use **Expand navigation** to restore the panel.
Narrow windows start collapsed. Changing the window across the compact breakpoint
adjusts navigation automatically; you can expand or collapse it at either size.
The choice lasts for the current window and does not change projects or data.

## Explore the demo or open your own data

Choose **Explore demo** to open the deterministic local Lance example, or
**Open dataset…** to select a source. Select a single `.lance` table for schema
inspection, or a directory whose immediate children are `.lance` tables. A
selected source opens **Schema** first.

The first item in the left panel shows the open dataset. Its menu offers
**Open dataset…**, recent datasets and projects, and **Close dataset**, which returns
to the start page. DataProbe reopens the last dataset when the page loads and says so in
the status line; after **Close dataset** it starts on the start page instead.

The installed desktop app defaults to your home directory as its allowed source
root. Checkout startup defaults to its generated demo root. To expose another
existing root when starting from a checkout:

```sh
PROBE_ROOT=/absolute/path/to/data just start web
```

Paths must remain within the host's configured root, including symlink resolution.
In browser mode, enter/select a path on the machine running the Rust host; the
browser does not upload or directly open native Lance files. Remote object stores
are not standalone DataProbe sources. Bind can read S3 inputs and publish local
Lance data for DataProbe.

Without a graph mapping, tables, row counts, versions, Arrow types, nullability
and nested fields are still available. No Bind service is needed for this mode.

DataProbe reopens the last dataset or project when it starts. It doesn't rerun the
query; press **Run query** when you're ready.

## Configure a graph mapping

Open a directory of Lance tables. DataProbe profiles candidate keys and endpoints,
then validates complete selected columns. A complete, clean mapping opens the
graph directly. **Edit mapping** opens the review when you want to change it;
ambiguous candidates or invalid identities open the review automatically.

DataProbe's local workspace owns the mapping. A `probe.json` beside
the data is **not** loaded or watched by the app.
Use **Edit mapping → Advanced → Import or export mapping JSON** to import one
explicitly. Later file edits take effect only when you import again. DataProbe does
not create or rewrite a descriptor in the source directory. Named projects keep
independent mappings. This example expects `people.lance` and `knows.lance`:

```json
{
  "version": 1,
  "nodes": [
    { "label": "Person", "table": "people", "key": "id", "display": "name" }
  ],
  "edges": [
    {
      "label": "KNOWS",
      "table": "knows",
      "key": "edge_id",
      "source": "src",
      "target": "dst",
      "sourceType": "Person",
      "targetType": "Person"
    }
  ]
}
```

Relationship endpoint columns must have the same type as their mapped node keys.
Missing columns, unsupported identity types, null/duplicate identity keys and
unsigned identities beyond signed 64-bit range block opening. UUID strings and
exact integers are supported; binary UUID identities are not yet supported.

Missing or null relationship endpoints produce warnings. Review their example
values and either correct the mapping or choose **Open graph with warnings**.
The graph displays valid connections, keeps a warning notice, and leaves all
original data unchanged. Cached checks retain acknowledged warnings. Unchanged
table versions and manifest/schema fingerprints reuse previous checks; new
tables produce a nonblocking notice and can be mapped or explicitly excluded.

A relationship record identity is optional. Without one, equal source,
destination and type triples appear as one logical relationship. Its graph
properties contain the endpoint columns; other properties belong to individual
records in the inspector's pager. Raw Cypher filters and counts retain record
semantics. Choose **Individual records → Record identity (optional)** to keep parallel relationships
and their properties separate. Record lookup remains available during queries.

**Open graph** checks a changed mapping and saves it in one
step when clean. **Done** closes an unchanged mapping without rescanning or replacing the displayed result. Changing a mapping invalidates the previous validation token.
Mappings that would invalidate saved virtual properties are rejected before
saving; update those definitions first. **Tools → Check data access** remains
available for an explicit complete data check.

Standalone sessions pin opened table versions; reopen to refresh. Linked Bind
projects follow their publication's mapping and exact versions. Unlinking keeps
those versions while allowing local mapping edits. Portable project imports keep
mapping/exclusion choices but revalidate against the destination's data.

## Write `probe.json` with an agent

The `dataprobe-server` binary has two commands for writing a descriptor without
opening the app. Both read only the directory you pass and ignore saved
workspaces. From a checkout:

```sh
cargo run -p dataprobe-server -- --describe <dir>   # tables, row counts, columns and Arrow types, as JSON
cargo run -p dataprobe-server -- --check <dir>      # validate <dir>/probe.json; exits non-zero with the error
```

A descriptor has `"version": 1`, a `nodes` list and an `edges` list. Each node
has `label`, `table` (the `.lance` directory name without its extension), `key`
and an optional `display` column. Each relationship has `label`, `table`, an optional `key`,
`source` and `target` (its endpoint columns) and `sourceType` and `targetType`
(the node labels they point to). Endpoint columns must have the same type as
the node key they point to.

Run `--describe`, write `probe.json` beside the tables for CLI validation, run
`--check`, and fix
whatever it reports until it passes. `--check` also scans the key and endpoint
columns, and reports null or repeated keys and endpoint values with no matching
node. A wrong `sourceType` or `targetType` usually shows up as endpoints that
are not in the node table. Import the checked document through **Edit mapping →
Advanced**: paste it and choose **Apply JSON**, or upload the file. Placing it
beside the data does not load it into the app.

## Discover and review a graph

Open a directory of Lance tables. **Review graph** proposes table roles and keys without requiring a descriptor file or conventional column names. Choose **Nodes**, **Relationships**, or **Exclude** for each table; revise labels, node identities, and relationship endpoint columns/types. The review starts with a compact summary. New or unresolved tables and tables with findings expand automatically; established mappings stay collapsed. **Individual records** and **Display name** hold optional settings. **Why this mapping?** shows sampled evidence and alternatives. When several node types fit a relationship endpoint, for example because every node table numbers its IDs from 0, DataProbe picks one by the table or column name, then by the smallest node table holding every sampled value, and marks the table **Check this guess** so the review opens instead of the graph. Sampling does not prove uniqueness or referential integrity.

Complete, clean mappings open automatically. Use **Open graph** for manual changes; resolve identity errors or explicitly acknowledge endpoint warnings. The mapping is stored in DataProbe's local workspace. Reopening unchanged tables reuses validation. Added tables produce a nonblocking **Review mappings** notice; changed mapped tables and their dependent checks need revalidation. Excluded tables remain excluded. Use **Refresh source** to check for changes while the app is open. **Cancel check** stops the automatic opening check without starting another review; the source tables stay listed, but the schema views wait for a validated mapping.

New relationship mappings need no ID column. Equal source/destination/type triples appear as one relationship; select it and use **Records** to inspect each original row, including rows with different properties. Pages contain up to 100 records. Raw query rows and counts retain their original meaning. Existing explicitly keyed mappings continue to keep parallel relationships separate. Integer and text identities, including UUID strings, are supported; binary UUID identities and unsigned identities above signed 64-bit range require another representation. Source data is never rewritten.

JSON examples below remain available for advanced import and existing integrations. For keyless relationships, omit `key` from each relationship entry.

## View the schema

**Schema** shows the validated mapping two ways; switch with **Graph | Tables** in its toolbar. Both appear only once the mapping has passed review (or comes from a Bind publication). Until then Schema says the mapping needs checking and offers **Review mapping**.

- **Graph** draws node types as nodes and relationship types as edges, with row counts.
- **Tables** is an entity-relationship diagram. Each mapped table lists its columns and types (`?` marks nullable). ⚿ marks a node key or relationship record key, and → marks an endpoint column. Lines run from each relationship table's endpoint columns to the key of the node table they reference. A dashed line means you acknowledged a null or missing-endpoint warning for that column; hover it for the finding. Tables with more than 12 columns keep their key and endpoint rows and collapse the rest behind **+N columns**. Drag tables to arrange them; positions are kept in this browser for this dataset version, and the unlock button resets them. **Show unmapped tables** adds the tables the mapping excludes, greyed and unconnected.

Selecting a node, edge or table header opens the same inspector in either view. The chosen view is remembered in this browser.

## Save a project and customize its appearance

After opening a source, choose **Open dataset…** from the dataset menu at the top
of the left panel; saved projects are listed under the sources. Use **Create from
current source** and enter a name to save its source, mapping, appearance, query and display/layout
settings. Open a project from its row; the **…** menu provides Rename and Delete.
Deleting a project removes its configuration, not the source tables.

Edits autosave. Wait for **Saved** before quitting or switching machines. A save
conflict offers **Discard and reload**; resolve it before continuing edits.
**Open dataset…** leaves the named project and opens an independent source workspace.
Several projects can use the same data with different presentation settings.

In **Schema**, select a type and open **Appearance** to change its icon, color,
radius and display-name property. Changes preview immediately and save for that
project. The sun/moon button in the top bar switches Light and Dark. **Settings**
holds Appearance, Limits (displayed node limit and Force layout distance), Graph
styles, Connections and **About DataProbe** (version and links). The layout control offers Force, Tree, Sequence and Chord in
Schema and Explore. Sequence layout follows result order, not time.

## Named graph styles

Newly styled node types use **HDC Labs**, shipped with the app. Its palette follows
the current HDC Labs website tokens: warm orange `#CD6F3E`, neutral `#A09DA6`, warm
`#F2B088`, paper `#E2DFD8`, neutral `#9C9BA8` and pale warm `#F9EBE2`. Colors repeat
for additional types; icons and names continue to distinguish them.

Open **Settings → Graph styles**:

1. Select **HDC Labs · built in** and click **Apply graph style** to restore its
   palette on the current source/project. This keeps current icons, sizes and
   label templates. It never changes source data.
2. Customize types through **Schema → Appearance**. Enter a style name under
   **Save current appearance as**, then click **Save named style**.
3. In another source/project, select that saved name and click **Apply graph style**.
   Matching type names reuse saved colors, icons, sizes and templates. Other types
   use the saved palette while keeping their local appearance. A saved display
   property absent from the target table falls back to that mapping's display
   property; missing fields in templates render empty.

Styles live in `graph-styles.json` in the platform workspace directory (or
`PROBE_CONFIG`), shared by desktop and browser hosts pointing there.
Names are case-insensitively unique, with up to 100 custom styles. Save a revised
copy under a new name. **HDC Labs** remains available and cannot be overwritten.
The currently applied appearance is saved with source/project configuration and
included in project JSON exports. The reusable style library itself stays local;
copy its workspace file to move the library to another workstation. Light/Dark
mode is an independent interface setting.

## Explore and query

Open **Explore graph** for a bounded graph view. Pan, zoom, fit and drag nodes;
select a node or relationship to open its property inspector. **Explore as table**
and result Nodes/Relationships tabs support keyboard selection. Select a query
row's number to inspect all fields. **Back to graph** restores the graph view.

The sidebar's **Tables** list shows its first three entries; select **Tables** or
**… N more** to show them all. Once the dataset has a graph mapping, tables are
grouped under **Nodes**, **Relationships** and **Unmapped**, and a mapped row reads
`table · Label` with its type's icon. Selecting a mapped row opens that node or
relationship type in the inspector, with the table's version and row count;
selecting an unmapped row opens the table itself. Without a mapping the list is
one flat group. **a–z · A–Z** next to Tables lists lowercase table names first,
then capitalised ones, A–Z within each (within each role group when there is a
mapping). The **Schema** badge counts every table in the dataset, mapped or not.
The browser remembers whether the list is open and whether the sort is on.

**Clear stage** empties the displayed graph and its filters while keeping the
dataset, query text and query results. **Undo view** restores the cleared view.

The Cypher editor supports autocomplete, highlighting, **Run**, **Cancel** and
Cmd/Ctrl+Enter. Use the labels and properties shown in your mapping. The info icon
next to the query status summarizes DataProbe's Cypher limits and links to the
[lance-csr Cypher guide](https://lance-csr.hdclabs.ai/). A syntax error is
underlined in the editor, with a marker beside its line, until you edit the query.
A write clause such as `CREATE` or `SET` says that DataProbe runs read-only queries.
When an error has more technical detail, select **More Info** beside the message.
For the example mapping:

```cypher
MATCH path = (a:Person)-[:KNOWS]->(b:Person)
RETURN path
LIMIT 50
```

```cypher
MATCH (p:Person)
RETURN count(*) AS total
```

Graph/entity/path results retain graph identity and direction. Scalar and aggregate
results appear as tables. Paging reads retained results. Opening a saved project
restores its query but waits for an explicit Run. Use **Saved queries** to name,
load, run, rename or delete queries within a project. Without a project, it
lists the dataset's own saved queries with **Load** and **Run** only.

**Query Builder** opens from the sidebar, the graph toolbar or a selected graph/schema element.
Opened with a node selected, the pattern starts from that node, shown on the start
card as, for example, **Person · Ada Lovelace**; choose **×** on the card to match
every node of that type instead. Select a pattern node, add a schema-valid relationship, choose direction and add
property filters. To remove a node after the start, choose the **×** on its corner, or select
it or its relationship and press Delete; everything after it goes too, and **Undo** brings it
back. Pan/zoom the pattern canvas to inspect longer paths or branches.
**Generate Cypher** shows the parameterized query; **Generate preview** runs a
bounded preview. **Stage selected** adds one preview element with its required
endpoints, while **Stage results** merges the preview into Explore. Staging keeps
the dialog open and respects the graph limit. Generated queries can be loaded into
the editor or saved with their bound filter values.

Counts distinguish full source metadata from displayed samples. The default graph
limit is 500 nodes, configurable from 1 to 5,000; graph views allow at most twice
as many edges. Graph size itself is not capped: tables are read on demand. Queries retain at most 5,000 rows, page 100 rows at a time,
and run until they finish or you cancel them; the editor shows the elapsed time. Partial graphs and Bind samples are labeled;
these display/query limits are not a hard process-memory quota. See the
[full limits](README.md#limits) before opening larger datasets.

## Node action ring and selection

The first graph shows a short gesture hint; the **?** button in the canvas
controls lists the same gestures at any time.

Right-click an individual node to open its circular menu. **Expand** loads up to
100 neighboring paths through the read-only query worker; **Collapse** removes
records introduced by that expansion while preserving original/shared records.
Double-click performs the same toggle. **Reveal links** restores hidden matching
records and reads bounded direct connections; it does not promise every database
relationship for large degrees. Normal display budgets still apply. When Expand
finds nothing that isn't already on screen, the status line says **No new
connections for …**.

**Neighbours** shows only that node, its direct neighbours and the relationships
between them, reading missing neighbours the same way Expand does. Everything
else is hidden, not removed. A banner reading **Neighbourhood of … · Show all**
marks the filtered view; **Show all** or **Undo** brings the rest back. It works
on any dataset and needs no saved query.

**Pin / Unpin** holds a position. **Hide** removes a node and its incident
relationships from this view only, the same as **Hide selected** in the toolbar.
Right-clicking a node that is already selected keeps the selection, and Hide
then hides all of it (**Hide · n**). **Undo** reverses the most recent view action;
it is a window-level view history. Saved queries in a node menu belong to that
node type and add their results to the canvas, like Expand. Arrow keys move through menu actions; Enter/Space activates and Escape
closes. The global unlock icon releases all pinned positions.

Hold **Ctrl** and drag a rectangle to select nodes and relationships crossing it.
The rectangle button provides the same one-shot gesture without a modifier.
Selection is additive; aggregated group connections select their original
relationships. A normal click on the stage clears selection, closes the menu and
collapses expanded groups. No action in this section deletes database data.

## Map layout

**Map** in the graph layout picker (Explore only) places nodes at their
coordinates over a local basemap. Nothing is fetched from the network.

1. In **Schema**, select a node type and open **Appearance → Map location**.
2. Choose the **Latitude** and **Longitude** columns. Both must be numeric
   columns of that type's table, in WGS84 degrees, and they are saved as a pair.
3. In **Explore graph**, choose **Map** in the layout picker.

Nodes with a valid coordinate (latitude −90 to 90, longitude −180 to 180) sit at
their location, and relationships between them are straight lines. Nodes of
types without coordinate columns, and records whose values are null, text or
out of range, wait in the **Not on map** tray with a count. Click one there to
select it. A collapsed group sits at the average position of its members that
have coordinates. Pan, zoom, selection, the action ring, Hide and Undo work as
on other layouts. Dragging a node moves it on screen only and never changes its
coordinates. In the demo, people have coordinates in Seattle, Tacoma and
Portland, and vehicles go in the tray.

The bundled world map is low detail (zoom levels 0–5, about 15 MB) and has no
place names. **Settings → Map file** chooses a more detailed local `.pmtiles`
file (PMTiles version 3) or returns to the bundled one. The choice is saved with
app preferences. Protomaps-style and OpenMapTiles-style vector files both draw.
To cut a region from a Protomaps planet build with the
[pmtiles CLI](https://docs.protomaps.com/pmtiles/cli) (a one-time download you
run yourself):

```bash
pmtiles extract https://build.protomaps.com/20261208.pmtiles region.pmtiles --bbox=-125,45,-116,49.5 --maxzoom=12
```

Use `--dry-run` first to see the size. Each extra zoom level roughly doubles it.
The map's attribution (© OpenStreetMap contributors for the bundled map, or the
file's own attribution) shows in the corner of the canvas. A map in an exported
document is not supported.

## View vector embeddings

**Embeddings** in the sidebar shows a table's embedding column: a fixed-size
list of at least eight floats, such as `FixedSizeList(768 x Float32)` or a
10,000-dimension hypervector. Its badge counts the columns found. With none,
the page says what to add; after adding a column to a table, choose
**Refresh source** on the Schema page. It places the
vectors on their first three principal components, in **2D** or **3D**. Choose
which embedding column to show with **Column**; it is greyed out while there is
only one.
In the demo, `people.embedding` holds 16 floats per person that cluster by
research area, so **Colour by** `affiliation` shows three groups.

- **Colour by** picks a column, and every value of it gets a colour. There are
  eight colours, so past the eighth value they repeat. The legend lists the 12
  commonest values with their counts, then how many more there are.
- Click a point to list its nearest rows by cosine similarity of the full
  vectors, and set how many with **K** (1–100). For a mapped node table,
  **Properties** opens the node in the inspector and **Show in graph** adds it
  to the graph.
- The projection is held in memory only and is never saved. **Settings →
  Embedding memory** (default 512 MiB) bounds how many vectors are loaded.
  Larger tables are sampled evenly, and neighbours are searched among the
  loaded rows. At most 25,000 points are drawn at once.

## Grouping and virtual properties

Open **Tools → Grouping & virtual properties**. Choose a mapped node type,
a property and a value (for example `Vehicle.make` = `Toyota`), then choose **Add group**.
The info icons beside each heading list the grouping and evaluation rules.
A group has its type's icon and a badge counting matching **loaded** instances.
Double-click it to expose instance nodes inside a translucent container. Children
remain selectable, inspectable and eligible for their own context menus. Drag
empty container fill to move the group with its members. Containment remains
active after release and when using **Release all pins**; member positions inside
an expanded group are managed by its layout.
Double-click empty container fill or click the stage to collapse. Overlapping
rules assign a node to the first matching group. Up to ten definitions are saved
with the project; no source rows or relationships are rewritten.

Create a **virtual property** by choosing a type, naming it and entering one
scalar Cypher expression using `n` as the node. For example, on Person:

```cypher
CASE WHEN n.age < 30 THEN 'Under 30'
     WHEN n.age < 60 THEN '30 to 59'
     ELSE '60 and over' END
```

The expression must use existing physical fields listed in the dialog. The
research demo has `n.research.publications`, but no `n.age`; the interaction demo
has `n.age`. No schema edit is needed to create a virtual property.

Click **Refresh virtual properties on loaded nodes**. Successful values appear in
the inspector as **Virtual value** and can drive grouping or label templates.
Use `toUpper(n.name)` or `toString(n.age)` for other supported scalar examples.
Evaluation uses the actual pinned engine in batches of at most 60 identities,
with the existing Cancel support. Up to ten definitions are
allowed. Names must not shadow physical columns; expressions cannot refer to
other virtual properties. Unsupported expressions produce errors. Definitions
persist, while calculated values are transient: refresh after loading a new
sample or query. These values are neither stored columns nor queryable schema
fields. Counts and queries still refer to physical source data.

In **Schema → select a node type → Appearance**, primary and subtitle templates
combine fields and literal text: `{make} {model}`, `{city} · {age}` or
`{name|upper}`. `lower` and `trim` are also supported, including nested paths.
These are safe field templates, without JavaScript evaluation. General string
concatenation with `+` is not supported by the pinned Cypher engine; use templates
for labels instead. An empty primary template falls back to the display property.

## Scoped saved queries and parameter dialogs

Create a named project, then open **Saved queries → New query** (or Cmd/Ctrl+S).
Choose **Global / stage** or a node type. Global queries appear on stage
right-click and replace the canvas with their result. Type queries appear in
the **Saved queries** section of a selected node's Properties panel, each with
a **Run** button, and in that node's action ring. They add their result to the
canvas like Expand, and **Undo** removes it. A type with no queries offers
**Save a query for <type>**, which opens a new query for that type that already
matches the node on `$nodeKey`. Define values with
normal bound parameters, for example:

```cypher
MATCH (a:Person)
WHERE a.name = $name
RETURN a
```

`a.$name` is not valid property syntax: the parameter supplies a value, not a
property identifier. For a type-scoped query, `$nodeKey` is automatically bound
to the selected node's exact typed key:

```cypher
MATCH (a:Person)-[r]-(b)
WHERE a.id = $nodeKey
RETURN a, r, b
LIMIT 50
```

Use the **Parameter instructions** info icon beside **Parameter dialog title**
for syntax, prompt settings and node-context guidance. Click it or focus it and
press Enter/Space; click again or press Escape to close the help.

Use ordinary text predicates with bound values:

```cypher
WHERE a.name CONTAINS $name
WHERE a.name STARTS WITH $prefix
WHERE a.name ENDS WITH $suffix
```

Matching is case-sensitive; use `toLower(a.name) CONTAINS toLower($name)` when
needed. Empty text matches all non-null strings. `%`, `_` and backslashes are
literal characters. A null/non-string operand does not match. For an optional
filter, enable **Allow no value (null)** and use:

```cypher
WHERE ($name IS NULL OR a.name CONTAINS $name)
```

Enter `Ada` without quotes. **Default value** is real input; `Enter Name` is
searched literally. Query Builder generates the same normal operator syntax.
Boolean inputs offer true/false. **JSON list / object** accepts `[1, 2]` for
`a.id IN $ids` or `{"name":"Ada"}` for `a.name = $filters.name`. JSON remains
text until Rust parses it, retaining exact Int64 IDs above JavaScript's safe
range. Lists/maps are limited to 32 levels, 1,024 values and 16 KiB per binding;
integers must fit signed 64-bit. Mixed lists follow the engine's Arrow coercion.
Bind dates as strings through `date($day)` or `datetime($instant)`. Numeric
ranges, inline keys such as `(a:Person {id: $id})`, and `SKIP $skip LIMIT $take`
are supported. Pagination requires nonnegative integers. Parameter names must
be unique ignoring case. Labels and raw property identifiers remain structural
query syntax; `a.$property` is not supported.

Edit the dialog title, each parameter's label, type and default, numeric minimum/
maximum or string minimum/maximum length. String lengths count Unicode code
points. Integers retain exact signed 64-bit values; numbers must be finite.
Running a saved query opens its form and validates values again in Rust before
execution. Queries without editable parameters run directly. Loading a query
into the raw editor remains normal read-only querying; prompt rules are input
validation, not authorization. Exported project JSON includes scope, prompt
metadata, grouping, virtual definitions and appearance templates, without results.

## Keyboard shortcuts

Open **Settings → Keyboard shortcuts** for the in-app reference.

The editor must have focus. **Mod** means Command on macOS and Ctrl elsewhere.

| Shortcut                                   | Action                                                           |
| ------------------------------------------ | ---------------------------------------------------------------- |
| Tab                                        | Accept the highlighted completion; otherwise move focus normally |
| Mod+Enter                                  | Run query                                                        |
| Mod+S                                      | Open the saved-query authoring dialog                            |
| Mod+E                                      | Toggle the editor's expanded workspace view                      |
| Mod+R                                      | Search local query history                                       |
| Alt+Shift+F; Ctrl+Shift+F on Windows/Linux | Format query                                                     |
| Mod+D                                      | Select the next matching word                                    |
| Alt+Up / Down                              | Move a line                                                      |
| Mod+Shift+K                                | Delete a line                                                    |
| Mod+F                                      | Open editor search/replace                                       |
| Alt+drag                                   | Rectangular editor selection                                     |
| Escape                                     | Close an open graph action menu                                  |

## Discover and link a Bind project

First publish a project in Bind. Then, in DataProbe:

1. Open **Projects → Link Bind project…** and choose **Discover / Refresh**.
2. Select the installation and choose **Connect**. DataProbe shows a four-digit
   code; Bind asks whether to allow DataProbe and shows the same code. Approve it
   in Bind only if the codes match. DataProbe stores the read-only credential in the
   OS credential store; no copying is needed.
3. Select a published project. Create a DataProbe project or link the current one
   while preserving its appearance and query settings.

**Pair with a credential instead** remains available for custom registries,
manual URLs or older Bind versions: create a read-only pairing credential in
Bind **Settings** and paste it there.

After a successful publication, Bind's **Open in Probe** opens the linked DataProbe
project, or links a new one. On desktop it uses `probe://` links; a browser
session uses `http://127.0.0.1:3917/?bindInstallation=…&bindProject=…`. When
DataProbe isn't connected to that installation yet, it opens Bind connections with
the installation selected so you can choose **Connect**. On macOS the `probe://`
link works once the installed DataProbe app has been opened at least once.

A linked project shows its publication in the title bar (`· Bind 5579ac60`).
When Bind has a newer publication, **Refresh publication** appears beside it.
The graph mapping of a linked project is read-only in DataProbe; change it in
Bind's Schema tab and publish again.

Default registry locations are:

| Platform | Directory                                                    |
| -------- | ------------------------------------------------------------ |
| macOS    | `~/Library/Application Support/HDC Labs/Ingest/instances/`   |
| Linux    | `${XDG_DATA_HOME:-~/.local/share}/hdclabs/ingest/instances/` |
| Windows  | `%LOCALAPPDATA%\HDC Labs\Ingest\instances\`                  |

For a custom location, copy the directory from Bind Settings. On desktop choose
**Choose registry directory…**; either host also accepts an absolute host path
through **Use directory**. **Reset to default** restores platform discovery.
Registry selection is separate from the source data root. A missing registry
directory is allowed so Bind can be installed later.

DataProbe rereads registrations when the connection dialog opens or you refresh;
UUID connections resolve current ports on integration requests. Installing or
updating Bind does not require restarting DataProbe. Multiple installations are
listed separately; stopped backends are offline. Discovery does not pair or link
anything automatically. Pairing credentials are stored separately in the OS
credential store. Manual descriptor/URL entry remains available; manual URLs may
need updating after a port change.

Linked schemas are read-only. Publication refresh is explicit and opens the exact
published table versions. The cached publication remains usable with Bind
stopped if its local data remains accessible. Missing metadata produces an error
rather than opening unpublished heads. **Unlink project** retains the pinned
snapshot and presentation while allowing mapping edits.

For offline linking, select a published project manifest through **Choose registry /
publication JSON** and supply its managed host data root. Transfer the actual data
as well when moving machines. Large publications can expose full schema/counts
with an endpoint-valid bounded query sample; read its scope label before interpreting
query totals.

## Export, move and troubleshoot

**Settings → Export project JSON** saves configuration without source rows,
credentials or query results. **Import project JSON** in Projects or Settings
previews the file and creates a separately named project; reconnect the source if
its path changed. Bind links include a machine-local manifest-cache path: on a new
workstation, import the publication manifest with its local data root instead.

Back up source data separately from the workspace. See
[workspace locations](docs/installation.md#workspace-and-updates) for settings and
project storage. `PROBE_CONFIG` overrides that location; point both local
hosts at the same directory to share projects and preferences.

| Symptom                             | Action                                                                                                                 |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Source path rejected                | Select an existing supported source under the configured host data root.                                               |
| Tables appear but no graph          | Import/edit and validate a graph mapping in Schema.                                                                    |
| Source is too large                 | Use a prepared smaller dataset or a linked Bind publication with a bounded sample.                                     |
| Query fails or times out            | Inspect the visible error, add filters/limits and check supported query shapes. Multiple UNWIND clauses are rejected.  |
| Graph has fewer nodes than expected | Check the sample/scope label and node limit; re-sample or rerun after raising the limit.                               |
| Bind is absent or offline           | Check its backend and registry directory, then Discover / Refresh. A cached linked publication can still open offline. |
| New data is not visible             | Reopen a standalone source or explicitly refresh a linked publication.                                                 |
| Old UI remains after an update      | Quit completely and reopen the intended installed app or development shortcut.                                         |

Source data stays read-only throughout these actions. Platform and qualification
limits are recorded in the [installation and qualification records](docs/installation.md).

## Local query and exploration tools

Each item in the **Tools** menu carries a one-line description of what it does.

After opening a source, **Tools → Check data access** reads its exact pinned
Lance versions, counts and physical Arrow fields. With a mapping, it also scans
every key and endpoint column and lists each problem with its table, column and
count: null keys, rows that repeat another row's key, null endpoints and endpoint
values with no matching node, such as "`knows.dst`: 12 of 4000 values are not in
`people.id`". These scans read whole columns, so the check runs only when you
press the button, never when a source opens or a mapping is saved. Graph mapping is a separate
interpretation layer; linked mappings come from the Bind publication and remain
read-only. No mapping still permits table/schema browsing. **Review publication
changes** fetches the latest linked manifest, compares schemas/mappings/versions/
counts and checks candidate tables without switching the open session. **Open
reviewed publication** is explicit and refuses an intervening publication change.
Offline cached publications remain readable. Comparison is limited to 256 changed
fields; it is not a full record diff.

**Tools → Query sessions** keeps up to 20 named editor tabs and the last 100
bounded execution definitions/diagnostics. Loading a tab/history entry does not
run it. **Format** changes query layout while preserving literals and comments.
History records the submitted query/typed parameters, source/publication identity,
status, elapsed time, retained counts and failures; it retains no result rows.
History yields space to user-authored definitions within the 1 MiB workbench limit.
The current engine does not expose execution plans/operator timings. Existing
read-only query validation, Cancel and the one-active-query guard still apply.

**Find in loaded records** and the property conditions under **Filters** (its badge
counts active conditions) filter only already loaded records; they do not scan the dataset. Conditions support equality,
substring, numeric comparison and null checks, including exact integer comparison
beyond JavaScript's safe range. Matching relationships keep their endpoints.
Ctrl/Command/Shift-click selects multiple nodes; hide selections or restore them.
Dragging pins a node; **Release all pins** frees positions. The undo and redo arrows (**Undo view** / **Redo view**)
retain ten exploration states in the current session. A selected node's inspector
can fetch neighbors by declared relationship type/direction and a bounded optional
property condition through the existing read-only query compiler. Preview first,
then explicitly add returned neighbors under the existing graph budget.

**Tools → Saved explorations** saves a named view with query/typed parameters,
filters, positions, selection, layout, appearance, node limit and exact source/
publication identity. Restore does not execute the query or open a different
publication. Missing loaded selections are reported. Up to 50 view definitions are
retained in a named project. Save a named project before closing to retain query
tabs, history, views and output definitions; optional `workbench.version:1` leaves
older projects unchanged. Project JSON import/export includes definitions, not
source data or query result rows.

## Build a local output document

1. Open the checked-in/generated demo, create a named project, run a query and
   retain it through **Saved queries**. For example, save
   `MATCH (n:Person) RETURN n.name AS name LIMIT 10` as `People` and
   `MATCH (n:Person) RETURN count(n) AS people` as `People count`.
2. Open **Tools → Output documents** and create a named document.
3. Add a Record table using `People`, a Number using `People count`, and a Written
   note explaining the dataset. Connection picture accepts typed graph queries;
   Category bars uses the first two returned columns as category and numeric value.
4. Adjust typed query parameter values, reorder elements, then explicitly **Run
   document queries**. Queries run sequentially through the real read-only engine.
   Cancel stops the active query. A failure retains only this attempt's completed
   elements; unexecuted elements remain clearly marked.
5. Export portable HTML, recorded JSON, returned rows as CSV or a loaded graph as
   SVG. **Print / save PDF** opens the host print dialog for the document preview.
   These are explicit local exports with potentially sensitive record values.

Output previews show at most 100 rows/query and endpoint-valid illustrations of
at most 100 nodes; category bars show at most 30 categories. Aggregate counts may
cover the query's pinned input, which can itself be a Bind sample. HTML records
scope, query definitions, actual typed parameters, execution times/IDs, table
versions/counts and publication identity. Graph SVG uses a deterministic layout,
not a pixel capture of the interactive canvas. Exported HTML is self-contained,
escapes source text and permits no scripts or remote resources. CSV protects
formula-like cells. No server publishing, report scheduling or hosted sharing is
provided. Document definitions are limited to 20 documents/12 elements each and
the project workbench's total 1 MiB; results are transient until explicitly exported.
PDF behavior depends on the platform print service and needs platform qualification.

## Ask Bind to make a reviewed change

On a linked, following publication, **Tools → Prepare local edit** exports an
`hdc-local-edit` version 1 JSON file for mapping edits or a selected record's scalar
correction. The file includes exact installation/project/publication UUIDs and
string keys; it has no credentials and does not grant write authority. Import it
in the matching Bind project's Settings. Bind refuses stale or mismatched
requests, then opens its mapping/correction editor for explicit review. Nothing is
written by DataProbe. Bind can retain versioned correction rules before validation
and atomic publication, so a reviewed correction survives later ingestion. Refresh
the DataProbe publication explicitly after that run succeeds.
