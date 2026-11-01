# Interaction demo

This example uses [checked-in synthetic records](../../crates/explorer-core/src/demo-vehicles.json).
No data download, credentials or separate application is required.

Run `just start` (desktop) or `just start web` (browser), then choose **Explore demo**.
Startup writes actual Lance tables under `.runtime/data/interaction-demo`; an installed
app generates them in its platform workspace directory. **Schema** shows:

| Table | Count | Role |
| --- | ---: | --- |
| people | 6 | Person nodes |
| vehicles | 8 | Vehicle nodes |
| owns | 8 | OWNS relationships |
| knows | 8 | KNOWS relationships |

Expected totals: **14 nodes and 16 relationships**, with overlapping numeric keys
across node types. The demo also includes Unicode and an exact Int64 external ID
`9007199254740993`. Record values are synthetic and make no claims about real people.

1. Open **Explore graph**. The initial undirected path query has **32 result rows**
   (both orientations), deduplicating into 14 nodes and 16 relationships.
2. Four Toyota vehicles appear as one type icon with badge **4**. Double-click to
   expand its translucent container; inspect or right-click a child vehicle.
   Drag empty container fill and release it: all four vehicles stay inside.
   Repeat the drag and try **Release all pins** to verify containment remains.
   Double-click container fill or click the stage to collapse it. Zoom as needed.
3. Right-click a Person. Use Pin, Expand/Collapse, Dismiss and Undo; the ring remains
   centered on that node. **Saved queries → This person's connections** binds its
   exact key. On a Vehicle, the corresponding query is **Owners of this vehicle**.
4. Right-click the stage. **People in an age range** opens **Choose an age range**
   with integer bounds 0–120; 30–65 returns three people. A minimum of 130 is
   rejected. **People by name** demonstrates string length constraints and uses
   `a.name CONTAINS $name`. **Optional name and age page** demonstrates null,
   boolean, numeric filtering and bound pagination (default two people).
   **People by external IDs** uses an exact JSON integer list; **Person from a
   filter map** uses a JSON object. The latter two each return one person.
   Parameter syntax and prompt guidance are behind the saved-query editor's
   **Parameter instructions** info icon.
5. Run the stage query **All demo connections** to reload the complete graph.
   Open **Local tools → Grouping & virtual properties** and refresh. All six people
   acquire a runtime `age_bin`: Under 30 (3), 30 to 59 (2), 60 and over (1).
   Inspect a person to see its Virtual value. Group Person.age_bin = Under 30 to
   practice grouping calculated values. These values require refreshing after a
   new sample/query and never appear as physical schema fields.
6. In **Schema → Vehicle → Appearance**, the primary template `{make} {model}`
   and subtitle `{year}` demonstrate concatenation. Person uses `{city} · {age}`;
   try `{city|upper}`. The source is not modified. The demo uses the built-in
   HDC Labs orange/neutral palette. Open **Settings → Graph styles** to apply it
   explicitly, save a named variant, and reapply that style to another project.
7. Use Ctrl-drag or the rectangle tool to select nodes and relationship lines.
   A rectangle covering the whole graph selects 30 original entities, despite
   the collapsed group. Click the stage to clear selection.
8. Create a named project to retain your own query forms, templates, groups and
   virtual definitions. Export/reimport its JSON for another local workspace.
   The seeded queries can be used immediately without first saving a project.
9. In the Cypher editor type a partial mapped label or property; Tab accepts the
   highlighted suggestion. Try Cmd/Ctrl+E, Cmd/Ctrl+R and Cmd/Ctrl+S.

The eight seeded saved queries cover global numeric/string/JSON forms, optional
null values, booleans, pagination and type-bound
Person/Vehicle actions. The seeded workspace is generated only inside this demo
folder. Repeated startup preserves generated tables and application preferences;
use a fresh `GRAPH_EXPLORER_ROOT` and `GRAPH_EXPLORER_CONFIG` to replay from scratch.
Do not delete your own data to reset a demo.

For deterministic regeneration without opening a UI, build the host with
`just build`, set a new absolute `GRAPH_EXPLORER_ROOT`, and run:

```sh
GRAPH_EXPLORER_ROOT=/absolute/path/to/new-demo-root \
  target/debug/explorer-server --generate-demo
```

The [manifest](manifest.json) records record counts, provenance and source checksum.
Lance file names/timestamps can vary; normalized record values and mappings are fixed
by the checked-in input, fixture writer and Cargo.lock. No external datastore is required for this walkthrough.
