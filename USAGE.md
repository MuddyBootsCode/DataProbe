# HDC Graph Explorer usage

Graph Explorer browses local Lance tables, displays mapped graphs and runs read-only
Cypher queries. It saves projects, graph mappings and presentation settings outside
your source data. HDC Ingest integration is optional.

## Start the application

Open the installed **HDC Graph Explorer** desktop app. It does not require Docker,
HDC Ingest or development tools. See the [installation guide](docs/installation.md)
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
several minutes. `GRAPH_EXPLORER_PORT` selects another browser port; stop the
checkout's runtime before changing its configuration. Desktop and browser share
the same explorer UI and can share a workspace directory.

## Explore the demo or open your own data

Choose **Explore demo** to open the deterministic local Lance example, or
**Open source** to select a source. Select a single `.lance` table for schema
inspection, or a directory whose immediate children are `.lance` tables. A
selected source opens **Schema** first.

The installed desktop app defaults to your home directory as its allowed source
root. Checkout startup defaults to its generated demo root. To expose another
existing root when starting from a checkout:

```sh
GRAPH_EXPLORER_ROOT=/absolute/path/to/data just start web
```

Paths must remain within the host's configured root, including symlink resolution.
In browser mode, enter/select a path on the machine running the Rust host; the
browser does not upload or directly open native Lance files. Remote object stores
are not standalone Explorer sources. Ingest can read S3 inputs and publish local
Lance data for Explorer.

Without a graph mapping, tables, row counts, versions, Arrow types, nullability
and nested fields are still available. No ETL service is needed for this mode.

## Configure a graph mapping

A graph mapping identifies node tables/keys and relationship tables/keys with
typed endpoints. Place a version-one `graph-explorer.json` beside the tables, or
use **Schema → Mapping** to import/edit and validate one. This example expects
`people.lance` and `knows.lance` with the named columns:

```json
{
  "version": 1,
  "nodes": [
    {"label": "Person", "table": "people", "key": "id", "display": "name"}
  ],
  "edges": [
    {
      "label": "KNOWS", "table": "knows", "key": "edge_id",
      "source": "src", "target": "dst",
      "sourceType": "Person", "targetType": "Person"
    }
  ]
}
```

Keys must be non-null and unique within their type. Relationship endpoints must
match the mapped key types and existing nodes. Missing columns, duplicate keys
and dangling endpoints fail validation. Equal IDs in different types remain
distinct. Nested values and wide integers retain their types; 64-bit values can
appear as exact decimal strings.

Mappings are application metadata. Explorer does not rewrite source schemas or
data and does not build a persistent CSR index. Standalone source sessions pin
opened table versions; reopen the source to refresh them. Linked ETL projects use
the publication's schema and exact version set instead.

## Save a project and customize its appearance

After opening a source, open **Projects** and use **Create from current source**.
Enter a name to save its source, mapping, appearance, query and display/layout
settings. Open a project from its row; the **…** menu provides Rename and Delete.
Deleting a project removes its configuration, not the source tables.

Edits autosave. Wait for **Saved** before quitting or switching machines. A save
conflict offers **Discard and reload**; resolve it before continuing edits.
**Open source** leaves the named project and opens an independent source workspace.
Several projects can use the same data with different presentation settings.

In **Schema**, select a type and open **Appearance** to change its icon, color,
radius and display-name property. Changes preview immediately and save for that
project. **Settings** controls Light/Dark theme, displayed node limit and Force
layout distance. The layout control offers Force, Tree, Sequence and Chord in
Schema and Explore. Sequence layout follows result order, not time.

## Explore and query

Open **Explore graph** for a bounded graph view. Pan, zoom, fit and drag nodes;
select a node or relationship to open its property inspector. **Explore as table**
and result Nodes/Relationships tabs support keyboard selection. Select a query
row's number to inspect all fields. **Back to graph** restores the graph view.

The Cypher editor supports autocomplete, highlighting, **Run**, **Cancel** and
Cmd/Ctrl+Enter. Use the labels and properties shown in your mapping. For the
example mapping:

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
load, run, rename or delete queries within a project.

**Query Builder** opens from the graph toolbar or a selected graph/schema element.
Select a pattern node, add a schema-valid relationship, choose direction and add
property filters. Pan/zoom the pattern canvas to inspect longer paths or branches.
**Generate Cypher** shows the parameterized query; **Generate preview** runs a
bounded preview. **Stage selected** adds one preview element with its required
endpoints, while **Stage results** merges the preview into Explore. Staging keeps
the dialog open and respects the graph limit. Generated queries can be loaded into
the editor or saved with their bound filter values.

Counts distinguish full source metadata from displayed samples. The default graph
limit is 500 nodes, configurable from 1 to 5,000; graph views allow at most twice
as many edges. Standalone graph opening also has a 10,000 mapped-row / 64 MiB
Arrow-buffer budget. Queries retain at most 5,000 rows, page 100 rows at a time,
and have a 10-second worker deadline. Partial graphs and ETL samples are labeled;
these display/query limits are not a hard process-memory quota. See the
[full limits](README.md#limits) before opening larger datasets.

## Discover and link an HDC Ingest project

First publish a project in Ingest and create a read-only pairing credential in
its **Settings**. Then, in Explorer:

1. Open **Projects → Link ETL project** and choose **Discover / Refresh**.
2. Select the installation, test its connection and pair with that credential.
3. Select a published project. Create an Explorer project or link the current one
   while preserving its appearance and query settings.

Default registry locations are:

| Platform | Directory |
|---|---|
| macOS | `~/Library/Application Support/HDC Labs/Ingest/instances/` |
| Linux | `${XDG_DATA_HOME:-~/.local/share}/hdclabs/ingest/instances/` |
| Windows | `%LOCALAPPDATA%\HDC Labs\Ingest\instances\` |

For a custom location, copy the directory from Ingest Settings. On desktop choose
**Choose registry directory…**; either host also accepts an absolute host path
through **Use directory**. **Reset to default** restores platform discovery.
Registry selection is separate from the source data root. A missing registry
directory is allowed so Ingest can be installed later.

Explorer rereads registrations when the connection dialog opens or you refresh;
UUID connections resolve current ports on integration requests. Installing or
updating Ingest does not require restarting Explorer. Multiple installations are
listed separately; stopped backends are offline. Discovery does not pair or link
anything automatically. Pairing credentials are stored separately in the OS
credential store. Manual descriptor/URL entry remains available; manual URLs may
need updating after a port change.

Linked schemas are read-only. Publication refresh is explicit and opens the exact
published table versions. The cached publication remains usable with Ingest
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
its path changed. ETL links include a machine-local manifest-cache path: on a new
workstation, import the publication manifest with its local data root instead.

Back up source data separately from the workspace. See
[workspace locations](docs/installation.md#workspace-and-updates) for settings and
project storage. `GRAPH_EXPLORER_CONFIG` overrides that location; point both local
hosts at the same directory to share projects and preferences.

| Symptom | Action |
|---|---|
| Source path rejected | Select an existing supported source under the configured host data root. |
| Tables appear but no graph | Import/edit and validate a graph mapping in Schema. |
| Source is too large | Use a prepared smaller dataset or a linked ETL publication with a bounded sample. |
| Query fails or times out | Inspect the visible error, add filters/limits and check supported query shapes. Multiple UNWIND clauses are rejected. |
| Graph has fewer nodes than expected | Check the sample/scope label and node limit; re-sample or rerun after raising the limit. |
| Ingest is absent or offline | Check its backend and registry directory, then Discover / Refresh. A cached linked publication can still open offline. |
| New data is not visible | Reopen a standalone source or explicitly refresh a linked publication. |
| Old UI remains after an update | Quit completely and reopen the intended installed app or development shortcut. |

Source data stays read-only throughout these actions. Platform and qualification
limits are recorded in the [development status](docs/development-plan.md).
