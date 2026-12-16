# Getting started

This guide walks you from launching DataProbe to opening the built-in demo or mapping your own directory of
[Lance](https://lance.org/) tables.

## Install and launch DataProbe

Download and install DataProbe with the [installation guide](install-dataprobe.md), then open **DataProbe**.
To run it from a source checkout instead, see [Build from source](#build-from-source) below.

## Try the built-in demo

When DataProbe starts with no dataset open, you land on the start screen with two options: **Open dataset…**
and **Explore demo**.

<figure class="dp-shot" markdown>
![DataProbe start screen with Open dataset and Explore demo buttons](assets/screenshots/start-screen.png)
<figcaption>The DataProbe start screen. Choose <strong>Explore demo</strong> to open a ready-to-explore Lance graph right away.</figcaption>
</figure>

Click **Explore demo** to load the bundled `interaction-demo` dataset. It uses real local Lance tables
(`people`, `vehicles`, `owns`, and `knows`) with 14 nodes, 16 relationships, a pre-configured Toyota group, and
several saved queries so you can try every feature immediately.

!!! tip "Switch or close datasets anytime"

    Once a dataset is open, click the dataset selector at the top of the left sidebar to open another source,
    switch between saved projects, or choose **Close dataset** to return to the start screen.

## Run your first query

In **Explore graph**, open the **Cypher** dock, replace the current query with the example below,
and click **Run query**. It finds people and the vehicles they own in the demo.

```cypher
MATCH (p:Person)-[r:OWNS]->(v:Vehicle)
RETURN p, r, v
```

The returned nodes and relationships appear on the canvas. Open the results table to inspect
the rows, or see the [querying guide](querying.md) for more examples.

## Open your own Lance data

DataProbe accepts either:

- A **directory whose immediate children are `.lance` table directories** (the standard layout for exploring a
  graph of multiple node and relationship tables).
- A **single `.lance` table directory** (useful for inspecting schema, row counts, Arrow types, and embeddings
  even without a graph mapping).

In the desktop app, click **Open dataset…** and pick a local folder inside your home directory.
If you are running the browser mode from source, choose a folder inside the configured data root.

## Review and validate a graph mapping

A graph mapping tells DataProbe (and [lance-csr](https://lance-csr.hdclabs.ai/)) how your Lance tables form a
property graph:

- Each **node table** needs a **label** and a unique, non-null **key** column (integer or string, including
  UUID strings).
- Each **relationship table** needs a **type** plus **source** and **target** endpoint columns whose Arrow
  types match the node keys they reference. A separate relationship ID column is optional.

When you open a new directory of Lance tables, DataProbe samples up to 1,024 rows per table and proposes node
and relationship roles automatically:

1. If every table maps cleanly with no ambiguity, DataProbe validates the full key and endpoint columns and
   opens the graph directly.
2. If any table role or endpoint is ambiguous, **Review graph** opens so you can set each table to **Nodes**,
   **Relationships**, or **Exclude**, pick the key and endpoint columns, and click **Open graph**.
3. You can revisit these choices at any time from the Schema page by clicking **Edit mapping**.

!!! warning "Missing or null endpoints"

    If a relationship column contains nulls or IDs not present in the target node table, DataProbe flags the
    offending sample values. You can fix the column mapping or choose **Open graph with warnings** to explore
    the valid connections without touching your source files.

??? note "Advanced: importing a `probe.json` mapping descriptor"

    DataProbe saves accepted mappings in its own local workspace and never writes files into your dataset
    directory. If you already have a `probe.json` descriptor, import it manually through
    **Edit mapping → Advanced → Import or export mapping JSON**:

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
          "source": "src",
          "target": "dst",
          "sourceType": "Person",
          "targetType": "Person"
        }
      ]
    }
    ```

    Omit `key` on a relationship entry to group parallel rows with the same `(source, target, type)` triple
    into one canvas edge while still keeping every underlying row inspectable in the **Records** pager.

## Build from source

See the [source prerequisites](https://github.com/hyperdimensionalcomputingai/DataProbe#startup-and-validation).
From a source checkout, run `just start` to open the desktop app. Alternatively, run `just start web`
to use the same interface at `http://127.0.0.1:3917` with a local Rust host. Run `just stop` to stop
either development process without removing saved data or preferences.

The first startup compiles the Rust backend and generates the local synthetic demos in
`.runtime/data/`. Later runs reuse the build and preserve your workspace settings. To use your own
local directory in browser mode instead of the default data root, start with
`PROBE_ROOT=/absolute/path/to/your/data just start web`, then choose a source inside that root.
