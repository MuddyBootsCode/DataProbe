# Schema and appearance

Whenever you open a dataset, DataProbe opens the **Schema** workspace first so you can see every node type,
relationship type, table column, and live row count before diving into individual records.

## Two ways to read your schema

Use the **Graph | Tables** toggle in the Schema toolbar to switch between a high-level graph overview and a
column-level table diagram.

### Graph view

**Graph** draws each mapped node label as a node and each relationship type as a directed edge. Black badges
show live row counts from the pinned Lance table versions, independent of any display limit on the Explore
canvas.

<figure class="dp-shot" markdown>
![DataProbe Schema page in Graph view showing Person and Vehicle node types with OWNS and KNOWS edges](assets/screenshots/schema-graph.png)
<figcaption>The Schema Graph view for the demo dataset, showing live row counts on every node and relationship type.</figcaption>
</figure>

### Tables view

**Tables** renders an entity-relationship diagram of your Lance tables. Each card lists column names and Arrow
types (`?` marks nullable columns), with icons marking primary keys and relationship endpoints, and connecting
lines pointing from each relationship endpoint to its referenced node key.

<figure class="dp-shot" markdown>
![DataProbe Schema page in Tables view showing people, vehicles, knows, and owns table cards connected by endpoint lines](assets/screenshots/schema-tables.png)
<figcaption>The Schema Tables view displays every mapped column, its Arrow type, and how relationship endpoints connect to node keys.</figcaption>
</figure>

You can drag table cards to arrange the diagram, click **Show unmapped tables** in the footer to include
excluded tables, or click any table header to open its details in the inspector.

## Customize node appearance

Click any node type in the Schema view (or select a mapped table under **Tables** in the left sidebar) to open
the **Type details** inspector, then expand **Appearance**. Changes preview immediately across both Schema
and Explore graph views and save automatically.

<figure class="dp-shot" markdown>
![Schema Appearance panel showing Font Awesome icon picker, HDC Labs color palette, node size slider, and display label template](assets/screenshots/schema-appearance.png)
<figcaption>Customizing the <code>Person</code> node type: pick from 1,422 icons, adjust colors and size, or format labels with templates.</figcaption>
</figure>

| Setting | What it controls |
| --- | --- |
| **Icon** | Search and pick from 1,422 bundled Font Awesome icons for the node type. |
| **Color** | Pick a swatch from the current palette or enter any custom hex color. |
| **Node size** | Adjust node radius from `5` to `24` px. |
| **Display name** | Choose the fallback property shown beneath each node. |
| **Display & sub-display templates** | Format multi-field labels such as `{make} {model}`, `{city} · {age}`, or `{city|upper}` (`upper`, `lower`, and `trim` filters are supported). |

## Named graph styles and saved projects

New datasets start with the built-in **HDC Labs** palette (warm copper, peach, and neutrals). You can save
your own color, icon, size, and label setup for reuse across datasets or projects:

- **Reusable graph styles:** Open **Settings → Graph styles** to save your current type styling under a custom
  name or reapply **HDC Labs · built in** anytime.
- **Named projects:** Open the dataset menu at the top of the left sidebar, choose **Open dataset…**, and
  enter a name under **Create from current source**. A project saves your source path, validated mapping,
  appearance, theme, layouts, current query, and saved query library. Multiple projects can point to the same
  Lance directory with completely different styles and queries.

!!! tip "Share a project configuration"

    Use **Settings → Export project JSON** to save a portable configuration file (mapping, appearance,
    layouts, and saved queries, with no data rows or credentials), and **Import project JSON** to load it on
    another workspace.
