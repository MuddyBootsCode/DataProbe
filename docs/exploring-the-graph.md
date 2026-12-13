# Exploring the graph

Click **Explore graph** in the left sidebar to load a bounded sample of your dataset onto the interactive
canvas. From there, you can inspect properties, expand neighbours, switch layouts, and group nodes without
writing a query.

## Navigate and inspect records

The first visit to **Explore graph** loads a bounded sample (including disconnected components and isolated
nodes) up to your configured node limit.

- **Pan and zoom:** Drag the canvas background to pan, scroll to zoom, or use the bottom-right controls to
  **Fit graph**, **Zoom in**, **Zoom out**, or **Re-layout**.
- **Search and filter:** Type in **Find in loaded records…** to jump to a loaded node, or click **Filters** to
  toggle specific node labels and relationship types on and off.
- **Inspect properties:** Click any node or relationship to open the **Properties** inspector on the right. It
  lists every column value, its Arrow type, a one-click copy button, and any saved queries scoped to that node
  type.
- **Switch to table view:** Click **Explore as table** above the Cypher dock to browse loaded nodes and
  relationships as sortable rows, then click **Back to graph** to return.

<figure class="dp-shot" markdown>
![Explore graph workspace with Mina Rossi selected and Properties panel open on the right](assets/screenshots/explore-graph.png)
<figcaption>Clicking a node highlights it on the canvas and opens its properties, type-scoped saved queries, and a direct link to Query Builder.</figcaption>
</figure>

!!! tip "Gesture quick reference"

    Click the **?** button in the right-hand canvas toolbar at any time to reopen the gesture hint overlay.

## Use the node action ring

Right-click any node on the canvas to open its circular action menu, centered directly on that node.

<figure class="dp-shot" markdown>
![Circular node action ring open around Mina Rossi showing Expand, Reveal links, Neighbours, Find path, Pin, Hide, Undo, and Saved queries](assets/screenshots/node-action-ring.png)
<figcaption>Right-click any node for quick graph actions. Right-click empty canvas space to run global saved queries.</figcaption>
</figure>

| Action | What it does |
| --- | --- |
| **Expand / Collapse** | Load up to 100 neighboring paths from the Lance dataset, or remove records added by that expansion. Double-clicking a node does the same toggle. |
| **Reveal links** | Restore hidden relationships and fetch direct connections between nodes already on screen. |
| **Neighbours** | Focus on just this node, its direct neighbours, and the edges between them. Click **Show all** in the top banner (or **Undo**) to restore the rest of the canvas. |
| **Find path** | Search for paths connecting this node to another node in the dataset. |
| **Pin / Unpin** | Lock a node at its current coordinates. Use the unlock icon in the canvas toolbar to release all pins. |
| **Hide** | Remove the node (or all selected nodes) from the current view without modifying the underlying dataset. |
| **Saved queries** | Run any saved query scoped to this node type, with `$nodeKey` bound automatically to the clicked node. |
| **Undo** | Reverse the most recent view change (hide, expand, filter, or clear stage). |

### Multi-select with a rectangle

Hold ++ctrl++ and drag across the canvas (or click the rectangle-select tool in the right canvas toolbar) to
select multiple nodes and relationships at once. Click empty canvas space to clear the selection.

## Switch graph layouts

Click the layers icon in the bottom-right canvas controls to choose between four layouts (available in both
**Explore graph** and **Schema**):

- **Force** (default): spring-directed layout. Adjust node spacing in **Settings → Limits** (default `30`
  units, adjustable from `30` to `300`).
- **Tree**: hierarchical spanning-forest layout that handles cycles while keeping all edges visible.
- **Sequence**: arranges nodes in query result order (useful for inspecting paths; does not imply timestamps).
- **Chord**: places nodes on a circle to highlight cross-cluster connectivity.

## Grouping and virtual properties

Open **Tools → Grouping & virtual properties** to simplify busy graphs and compute runtime labels without
touching your Lance tables:

- **Property groups:** Group loaded nodes that share a property value into a single badged icon (for example,
  `Vehicle.make = Toyota` shows one car icon with badge **4** in the demo). Double-click a group to expand its
  members inside a translucent container, drag the container to move them together, and click the stage to
  collapse it again.
- **Virtual properties:** Define a runtime scalar Cypher expression using `n` as the node variable, then click
  **Refresh virtual properties on loaded nodes**:

```cypher
CASE WHEN n.age < 30 THEN 'Under 30'
     WHEN n.age < 60 THEN '30 to 59'
     ELSE '60 and over' END
```

Virtual values appear in the **Properties** inspector and can be used in label templates and grouping rules.
They live in memory only and never modify your schema or source files.
