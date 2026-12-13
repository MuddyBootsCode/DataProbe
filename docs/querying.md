# Querying

DataProbe gives you two ways to query your graph: a visual **Query Builder** for constructing multi-hop
patterns without memorizing syntax, and a full **Cypher editor** backed by
[lance-csr](https://lance-csr.hdclabs.ai/).

## Build patterns visually with Query Builder

Open **Query Builder** from the left sidebar, the Explore toolbar, or a selected node's **Properties** panel.
If a node is selected when you open it, the pattern starts anchored to that specific node (click **×** on the
start card to match all nodes of that type instead).

1. Select any node card in the pattern canvas.
2. Under **Add a hop** on the left, pick a schema-valid relationship to extend the path or add a branch.
3. Click any node or relationship card and use **+ Add filter** on the right to filter by property values
   (including `starts with`, `ends with`, and `contains` for text columns).
4. Choose **Generate Cypher** to inspect the parameterized query, or **Generate preview** to run a bounded
   preview without replacing your current canvas.
5. Click **Stage results** to merge the preview into Explore, **Load in editor** to customize the Cypher
   directly, or **Save query…** to keep it in your project.

<figure class="dp-shot" markdown>
![Query Builder modal showing a 1-hop Person OWNS Vehicle visual pattern and the generated parameterized Cypher below](assets/screenshots/query-builder.png)
<figcaption>Building a 1-hop <code>Person -[:OWNS]-&gt; Vehicle</code> pattern in Query Builder with parameterized Cypher ready to preview or load in the editor.</figcaption>
</figure>

## Write queries in the Cypher editor

The **Cypher** dock at the bottom of **Explore graph** (and **Schema**) runs read-only openCypher directly on
your pinned Lance tables through `lance-csr`.

- Press ++tab++ to accept schema-aware autocomplete suggestions for mapped node labels, relationship types,
  properties, and Cypher keywords.
- Press ++cmd+enter++ (macOS) or ++ctrl+enter++ (Windows/Linux), or click **Run query**, to execute.
- Click **Format query** (or press ++alt+shift+f++) to tidy indentation and clauses.
- Click the info icon beside the status line for a summary of DataProbe's Cypher rules and a link to the
  [lance-csr Cypher reference](https://lance-csr.hdclabs.ai/cypher/).

<figure class="dp-shot" markdown>
![Explore graph showing results of a MATCH OWNS Cypher query above the expanded Cypher editor dock](assets/screenshots/cypher-editor.png)
<figcaption>Running a Cypher query renders returned nodes, relationships, and paths directly on the canvas and reports row count and elapsed time.</figcaption>
</figure>

### Graph results vs. tabular results

Queries that return nodes, relationships, or named paths render straight onto the graph canvas, while scalar
and aggregate queries open in **Query results** as a paginated table:

=== "Return a subgraph"

    ```cypher
    MATCH (p:Person)-[r:OWNS]->(v:Vehicle)
    RETURN p, r, v
    LIMIT 50
    ```

=== "Return named paths"

    ```cypher
    MATCH path = (a:Person)-[:KNOWS]->(b:Person)
    RETURN path
    LIMIT 50
    ```

=== "Return aggregates"

    ```cypher
    MATCH (p:Person)
    RETURN p.city AS city, count(*) AS people
    ORDER BY people DESC
    ```

!!! warning "Read-only queries only"

    Write clauses such as `CREATE`, `SET`, `MERGE`, and `DELETE` are rejected. DataProbe never mutates your
    Lance tables.

## Reuse saved queries and parameters

Click **Saved queries** beside the Cypher editor (or press ++cmd+s++ / ++ctrl+s++) to save queries inside a
named project. Saved queries support two scopes:

- **Global / stage:** Appear when you right-click empty canvas space and replace the current graph with their
  result.
- **Node type:** Appear in the **Properties** panel and circular action ring for matching nodes, adding their
  results to the canvas like **Expand**. Use `$nodeKey` to bind the clicked node's exact key:

```cypher
MATCH (a:Person)-[r]-(b)
WHERE a.id = $nodeKey
RETURN a, r, b
LIMIT 50
```

You can also add typed parameters (`$name`, `$minAge`, `$ids`) to any saved query. When someone runs it,
DataProbe opens a validated parameter form supporting strings, exact 64-bit integers, booleans, optional nulls,
and JSON lists or maps.

??? info "Display and query limits"

    - **Displayed graph:** Default limit of **500 nodes** (configurable from `1` to `5,000` in
      **Settings → Limits**) and up to twice as many edges. Partial graphs are labeled in the status bar.
    - **Query results:** Up to **5,000 retained rows**, paged 100 rows at a time without rerunning the query.
    - **Execution:** One active query runs at a time with no fixed timeout; click **Cancel** at any point to
      stop a long-running query.
