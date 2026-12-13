# Getting started

This guide walks you from launching DataProbe to opening the built-in demo or mapping your own directory of
[Lance](https://lance.org/) tables.

## Launch DataProbe

You can run DataProbe as a native desktop app or in your browser backed by the local Rust host. Both share the
same interface and workspace configuration.

=== "From a source checkout (browser)"

    From the repository root, start the local web host and open DataProbe at `http://127.0.0.1:3917`:

    ```bash
    just start web
    ```

    Stop it later without removing your data or saved preferences:

    ```bash
    just stop
    ```

=== "From a source checkout (desktop)"

    Start the Tauri desktop app from the repository root:

    ```bash
    just start
    ```

=== "Installed desktop app"

    Download the installer for your platform from GitHub Releases or Actions (macOS Apple Silicon `.dmg`,
    Windows x64 `.exe`, or Linux x64 `.deb` / `.AppImage`) and open **DataProbe**.

    No Docker, Python, Rust, or Node runtime is required for the installed desktop app.

!!! note "First startup from source"

    The first run from a checkout compiles the Rust backend and generates the local synthetic Lance demos under
    `.runtime/data/`. Subsequent startups reuse the build and preserve your workspace settings.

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

## Open your own Lance data

DataProbe accepts either:

- A **directory whose immediate children are `.lance` table directories** (the standard layout for exploring a
  graph of multiple node and relationship tables).
- A **single `.lance` table directory** (useful for inspecting schema, row counts, Arrow types, and embeddings
  even without a graph mapping).

=== "Desktop app"

    Click **Open dataset…** and pick any local folder inside your home directory.

=== "Browser mode"

    By default, `just start web` exposes the repository's `.runtime/data` folder. To open your own local
    directory of Lance tables, pass `PROBE_ROOT` when starting the server:

    ```bash
    PROBE_ROOT=/absolute/path/to/your/data just start web
    ```

    Then click **Open dataset…** and select a source from the list or enter a path inside that root.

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
