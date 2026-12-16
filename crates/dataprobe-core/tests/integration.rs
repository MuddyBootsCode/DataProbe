use anyhow::Context;
use dataprobe_core::{fixture, model::*, query, source, Service};
use serde_json::{json, Value};
use std::collections::HashSet;

/// The on-demand sample the canvas shows, through the session engine.
async fn sample(source: &Source, seed: usize, limit: usize) -> anyhow::Result<Graph> {
    query::sample(&query::engine(source).await?, source, seed, limit).await
}

#[tokio::test]
async fn source_list_prepares_a_demo_only_inside_its_data_root() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let config = root.join(".config");
    let service = Service::new(root.clone(), config.clone())?;
    let sources = service.dispatch(json!({"op":"sources"})).await?;
    let demo = config.join("demo").canonicalize()?;
    assert!(sources["sources"]
        .as_array()
        .unwrap()
        .iter()
        .any(|entry| entry["name"] == "demo" && entry["path"] == json!(demo)));
    let opened: Source =
        serde_json::from_value(service.dispatch(json!({"op":"open","path":demo})).await?)?;
    assert_eq!(opened.tables.len(), 6);

    let restricted = root.join("restricted");
    std::fs::create_dir(&restricted)?;
    let other_config = root.join("other-config");
    let service = Service::new(restricted.canonicalize()?, other_config.clone())?;
    let sources = service.dispatch(json!({"op":"sources"})).await?;
    assert!(sources["sources"].as_array().unwrap().is_empty());
    assert!(!other_config.join("demo").exists());
    Ok(())
}

#[tokio::test]
async fn real_lance_identity_schema_and_read_only_queries() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let demo = root.join("demo");
    let config = root.join("config");
    fixture::generate(&demo).await?;
    let existing_index = demo.join("authored.lance/_lance_csr/1.arrow");
    std::fs::create_dir_all(existing_index.parent().unwrap())?;
    std::fs::write(&existing_index, b"unrecognized source index")?;
    let opened = source::open(&root, &demo, &config).await?;
    assert_eq!(opened.tables.len(), 6);
    assert!(opened.tables.iter().all(|t| t.version == 1));
    let snapshot = sample(&opened, 0, 5000).await?;
    assert_eq!(snapshot.nodes.len(), 36);
    assert_eq!(snapshot.edges.len(), 66);
    assert_eq!(
        snapshot
            .nodes
            .iter()
            .map(|n| &n.id)
            .collect::<HashSet<_>>()
            .len(),
        36
    );
    assert!(snapshot.edges.iter().any(|e| e.source == e.target));
    let parallel = &snapshot.edges[0];
    assert_eq!(
        snapshot
            .edges
            .iter()
            .filter(|e| e.source == parallel.source && e.target == parallel.target)
            .count(),
        2
    );
    assert_eq!(
        snapshot.nodes[0].properties["external_id"],
        "9007199254740993"
    );
    assert!(snapshot.nodes[0].properties["research"].is_object());
    let sampled = sample(&opened, 0, 500).await?;
    assert_eq!(sampled.nodes.len(), 36);
    assert_eq!(sampled.edges.len(), 66);
    let scalar = query::execute(QueryInput {
        source: opened.clone(),
        query: "MATCH (p:Person) RETURN count(*) AS total".into(),
        request_id: "count".into(),
        node_limit: 500,
        parameters: Default::default(),
    })
    .await?;
    assert_eq!(scalar.rows[0]["total"], "24");
    assert!(scalar.graph.nodes.is_empty());
    let path = query::execute(QueryInput {
        source: opened.clone(),
        query: "MATCH path = (a:Person)-[:KNOWS]->(b:Person) RETURN path LIMIT 50".into(),
        request_id: "path".into(),
        node_limit: 500,
        parameters: Default::default(),
    })
    .await?;
    assert_eq!(path.graph.edges.len(), 26);
    assert_eq!(path.graph.nodes.len(), 24);
    let nodes = query::execute(QueryInput {
        source: opened.clone(),
        query: "MATCH (p:Person) RETURN p LIMIT 3".into(),
        request_id: "nodes".into(),
        node_limit: 500,
        parameters: Default::default(),
    })
    .await?;
    assert_eq!(
        nodes.graph.nodes.len(),
        3,
        "whole-node projection must retain AST provenance: {:?}",
        nodes.fields
    );
    assert!(query::execute(QueryInput {
        source: opened.clone(),
        query: "MATCH (p:Person) DELETE p".into(),
        request_id: "write".into(),
        node_limit: 500,
        parameters: Default::default(),
    })
    .await
    .is_err());
    let entities = query::execute(QueryInput {
        source: opened.clone(),
        query: "MATCH (p:Person)-[r:KNOWS]->(f) RETURN p,r,f LIMIT 5".into(),
        request_id: "entities".into(),
        node_limit: 500,
        parameters: Default::default(),
    })
    .await?;
    assert_eq!(entities.graph.edges.len(), 5);
    assert!(!entities.graph.nodes.is_empty());
    let alias = query::execute(QueryInput {
        source: opened.clone(),
        query: "MATCH (p:Person) WITH p AS friend RETURN friend AS person LIMIT 3".into(),
        request_id: "alias".into(),
        node_limit: 500,
        parameters: Default::default(),
    })
    .await?;
    assert_eq!(alias.graph.nodes.len(), 3);
    let scalar_alias = query::execute(QueryInput {
        source: opened.clone(),
        query: "MATCH (p:Person) RETURN p.id AS p LIMIT 3".into(),
        request_id: "scalar-alias".into(),
        node_limit: 500,
        parameters: Default::default(),
    })
    .await?;
    assert!(scalar_alias.graph.nodes.is_empty());
    assert!(query::execute(QueryInput {
        source: opened.clone(),
        query: "UNWIND [1,2] AS x UNWIND [3,4] AS y RETURN x,y".into(),
        request_id: "nested-unwind".into(),
        node_limit: 500,
        parameters: Default::default(),
    })
    .await
    .unwrap_err()
    .to_string()
    .contains("Multiple UNWIND"));
    let after = source::open(&root, &demo, &config).await?;
    assert!(after.tables.iter().all(|t| t.version == 1));
    assert!(!demo.join("knows.lance/_lance_csr").exists());
    assert_eq!(std::fs::read(existing_index)?, b"unrecognized source index");
    assert!(source::open(&demo, &root, &config).await.is_err());
    Ok(())
}

#[tokio::test]
async fn unrelated_mapping_and_source_budget_are_enforced() -> anyhow::Result<()> {
    use arrow::{
        array::{ArrayRef, Int64Array, RecordBatch, RecordBatchIterator, StringArray},
        datatypes::{DataType, Field, Schema},
    };
    use lance::dataset::{Dataset, WriteMode, WriteParams};
    use std::sync::Arc;
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let directory = root.join("network");
    std::fs::create_dir(&directory)?;
    let schema = Arc::new(Schema::new(vec![
        Field::new("asset_key", DataType::Int64, false),
        Field::new("title", DataType::Utf8, false),
    ]));
    let batch = RecordBatch::try_new(
        schema.clone(),
        vec![
            Arc::new(Int64Array::from(vec![1, 2, 9])) as ArrayRef,
            Arc::new(StringArray::from(vec!["Router", "Sensor", "Isolated"])),
        ],
    )?;
    Dataset::write(
        RecordBatchIterator::new([Ok(batch)], schema),
        directory.join("assets.lance").to_str().unwrap(),
        Some(WriteParams {
            mode: WriteMode::Create,
            ..Default::default()
        }),
    )
    .await?;
    let mapping = Mapping {
        version: 1,
        nodes: vec![NodeMapping {
            label: "Device".into(),
            table: "assets".into(),
            key: "asset_key".into(),
            display: Some("title".into()),
        }],
        edges: vec![],
    };
    std::fs::write(
        directory.join("hdc-demo-workspace.json"),
        serde_json::to_vec(&json!({"revision":0,"mapping":mapping,"appearance":{}}))?,
    )?;
    let source = source::open(&root, &directory, &root.join("config")).await?;
    assert_eq!(source.mapping.as_ref().unwrap().nodes[0].label, "Device");
    assert_eq!(sample(&source, 2, 500).await?.nodes.len(), 3);
    let result = query::execute(QueryInput {
        source: source.clone(),
        query: "MATCH (d:Device) RETURN d".into(),
        request_id: "different".into(),
        node_limit: 500,
        parameters: Default::default(),
    })
    .await?;
    assert_eq!(result.graph.nodes.len(), 3);
    let large = root.join("large.lance");
    let schema = Arc::new(Schema::new(vec![Field::new(
        "asset_key",
        DataType::Int64,
        false,
    )]));
    let batch = RecordBatch::try_new(
        schema.clone(),
        vec![Arc::new(Int64Array::from_iter_values(0..10_001))],
    )?;
    Dataset::write(
        RecordBatchIterator::new([Ok(batch)], schema),
        large.to_str().unwrap(),
        Some(WriteParams {
            mode: WriteMode::Create,
            ..Default::default()
        }),
    )
    .await?;
    let mut source = source::open(&root, &large, &root.join("config")).await?;
    assert_eq!(source.tables[0].rows, Some(10_001));
    source.mapping = Some(Mapping {
        version: 1,
        nodes: vec![NodeMapping {
            label: "Device".into(),
            table: "large".into(),
            key: "asset_key".into(),
            display: None,
        }],
        edges: vec![],
    });
    // Only the display is bounded: a graph past the old 10,000-row cap samples and queries.
    let large = sample(&source, 0, 500).await?;
    assert_eq!(large.nodes.len(), 500);
    assert!(large.truncated);
    let count = query::execute(QueryInput {
        source: source.clone(),
        query: "MATCH (d:Device) RETURN count(*) AS total".into(),
        request_id: "large".into(),
        node_limit: 500,
        parameters: Default::default(),
    })
    .await?;
    assert_eq!(count.rows[0]["total"], "10001");
    Ok(())
}

#[tokio::test]
async fn appearance_survives_reopen_and_rejects_conflicting_or_invalid_writes() -> anyhow::Result<()>
{
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let demo = root.join("demo");
    fixture::generate(&demo).await?;
    let service = Service::new(root.clone(), root.join("config"))?;
    let source: Source =
        serde_json::from_value(service.dispatch(json!({"op":"open","path":demo})).await?)?;
    let edit = json!({"op":"appearance","sessionId":source.session_id,"label":"Person","revision":0,"appearance":{"icon":"solid:dragon","color":"#80b5ff","size":20,"display":"name"}});
    let saved = service.dispatch(edit.clone()).await?;
    assert_eq!(saved["revision"], 1);
    assert!(service
        .dispatch(edit)
        .await
        .unwrap_err()
        .to_string()
        .contains("another window"));
    let reopened: Source =
        serde_json::from_value(service.dispatch(json!({"op":"open","path":demo})).await?)?;
    assert_eq!(reopened.workspace.appearance["Person"].size, 20);
    assert_eq!(reopened.workspace.appearance["Person"].icon, "solid:dragon");
    let invalid = json!({"op":"appearance","sessionId":reopened.session_id,"label":"Person","revision":1,"appearance":{"icon":"script","color":"red","size":999,"display":"name"}});
    assert!(service.dispatch(invalid).await.is_err());
    let mut mapping = reopened.mapping.unwrap();
    mapping.nodes[0].key = "missing".into();
    assert!(source::validate_mapping(&mapping, &reopened.tables).is_err());
    Ok(())
}

#[tokio::test]
async fn settings_persist_and_graph_limits_apply_to_real_lance_data() -> anyhow::Result<()> {
    use arrow::{
        array::{Int64Array, RecordBatch, RecordBatchIterator},
        datatypes::{DataType, Field, Schema},
    };
    use lance::dataset::{Dataset, WriteMode, WriteParams};
    use std::sync::Arc;
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let config = root.join("config");
    let service = Service::new(root.clone(), config.clone())?;
    assert_eq!(
        service.dispatch(json!({"op":"settings"})).await?,
        json!({"theme":"system","nodeLimit":500,"nodeDistance":30,"embeddingBudgetMib":512})
    );
    for settings in [
        json!({"theme":"light","nodeLimit":0}),
        json!({"theme":"light","nodeLimit":5001}),
        json!({"theme":"light","nodeLimit":1.5}),
        json!({"theme":"other","nodeLimit":500}),
        json!({"theme":"light","embeddingBudgetMib":63}),
    ] {
        assert!(service
            .dispatch(json!({"op":"settings","settings":settings}))
            .await
            .is_err());
    }
    let settings =
        json!({"theme":"light","nodeLimit":5000,"nodeDistance":30,"embeddingBudgetMib":1024});
    assert_eq!(
        service
            .dispatch(json!({"op":"settings","settings":settings}))
            .await?,
        settings
    );
    let reopened = Service::new(root.clone(), config.clone())?;
    assert_eq!(reopened.dispatch(json!({"op":"settings"})).await?, settings);

    let directory = root.join("large");
    std::fs::create_dir(&directory)?;
    let path = directory.join("nodes.lance");
    let schema = Arc::new(Schema::new(vec![Field::new("id", DataType::Int64, false)]));
    let batch = RecordBatch::try_new(
        schema.clone(),
        vec![Arc::new(Int64Array::from_iter_values(0..6001))],
    )?;
    let mut dataset = Dataset::write(
        RecordBatchIterator::new([Ok(batch)], schema),
        path.to_str().unwrap(),
        Some(WriteParams {
            mode: WriteMode::Create,
            ..Default::default()
        }),
    )
    .await?;
    dataset.delete("id = 6000").await?;
    let mapping = Mapping {
        version: 1,
        nodes: vec![NodeMapping {
            label: "Item".into(),
            table: "nodes".into(),
            key: "id".into(),
            display: None,
        }],
        edges: vec![],
    };
    std::fs::write(
        directory.join("hdc-demo-workspace.json"),
        serde_json::to_vec(&json!({"revision":0,"mapping":mapping,"appearance":{}}))?,
    )?;
    let opened: Source = serde_json::from_value(
        reopened
            .dispatch(json!({"op":"open","path":directory}))
            .await?,
    )?;
    assert_eq!(
        opened.tables[0].rows,
        Some(6000),
        "Schema badge counts must exclude deleted rows"
    );
    for limit in [1, 500, 5000] {
        reopened
            .dispatch(json!({"op":"settings","settings":{"theme":"dark","nodeLimit":limit}}))
            .await?;
        let sample: Graph = serde_json::from_value(
            reopened
                .dispatch(json!({"op":"sample","sessionId":opened.session_id,"seed":7}))
                .await?,
        )?;
        assert_eq!(sample.nodes.len(), limit);
        assert!(sample.truncated);
        // Inspection re-reads the entity from the pinned source by ID.
        let first = &sample.nodes[0];
        let inspected: Entity = serde_json::from_value(
            reopened
                .dispatch(json!({"op":"inspect","sessionId":opened.session_id,"id":first.id}))
                .await?,
        )?;
        assert_eq!(
            (&inspected.id, &inspected.properties),
            (&first.id, &first.properties)
        );
        let result = query::execute(QueryInput {
            source: opened.clone(),
            query: "MATCH (n:Item) RETURN n".into(),
            request_id: format!("limit-{limit}"),
            node_limit: limit,
            parameters: Default::default(),
        })
        .await?;
        assert_eq!(result.graph.nodes.len(), limit);
        assert!(result.graph.truncated || limit == 5000);
    }
    assert!(query::execute(QueryInput {
        source: opened,
        query: "MATCH (n:Item) RETURN n".into(),
        request_id: "bad-limit".into(),
        node_limit: 5001,
        parameters: Default::default(),
    })
    .await
    .is_err());
    Ok(())
}

#[tokio::test]
async fn anonymous_relationships_return_heterogeneous_nodes_and_named_paths() -> anyhow::Result<()>
{
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let demo = root.join("demo");
    fixture::generate(&demo).await?;
    let opened = source::open(&root, &demo, &root.join("config")).await?;
    for text in [
        "MATCH (a)-[]-(b) RETURN a,b",
        "MATCH path = (a)-[]-(b) RETURN path",
        "MATCH (a)-[r]-(b) RETURN a,r,b",
    ] {
        let result = query::execute(QueryInput {
            source: opened.clone(),
            query: text.into(),
            request_id: "anonymous".into(),
            node_limit: 500,
            parameters: Default::default(),
        })
        .await?;
        assert_eq!(result.total_rows, 131, "{text}");
        assert_eq!(result.graph.nodes.len(), 36, "{text}");
        if text.contains("path") || text.contains("[r]") {
            assert_eq!(result.graph.edges.len(), 66, "{text}");
        }
        for label in ["Person", "Project", "Paper"] {
            assert!(
                result.graph.nodes.iter().any(|node| node.label == label),
                "{text}: {label}"
            );
        }
    }
    let homogeneous = query::execute(QueryInput {
        source: opened.clone(),
        query: "MATCH (a:Person)-[]-(b:Person) RETURN a,b".into(),
        request_id: "anonymous-person".into(),
        node_limit: 500,
        parameters: Default::default(),
    })
    .await?;
    assert_eq!(homogeneous.total_rows, 51);
    assert_eq!(homogeneous.graph.nodes.len(), 24);
    let directed = query::execute(QueryInput {
        source: opened.clone(),
        query: "MATCH (a)-[]->(b) RETURN a,b".into(),
        request_id: "anonymous-directed".into(),
        node_limit: 500,
        parameters: Default::default(),
    })
    .await?;
    assert_eq!(directed.total_rows, 66);
    assert_eq!(directed.graph.nodes.len(), 36);
    let count = query::execute(QueryInput {
        source: opened,
        query: "MATCH (a)-[]-(b) RETURN count(*) AS total".into(),
        request_id: "anonymous-count".into(),
        node_limit: 500,
        parameters: Default::default(),
    })
    .await?;
    assert_eq!(count.rows[0]["total"], "131");
    assert!(count.graph.nodes.is_empty());
    Ok(())
}

#[tokio::test]
async fn global_saved_query_filters_named_paths_with_bound_text() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let demo = root.join("demo");
    fixture::generate(&demo).await?;
    let mut opened = source::open(&root, &demo, &root.join("config")).await?;
    let text = "MATCH path = (a:Person)-[:KNOWS]-(b:Person)-[:AUTHORED]-(c:Paper) \nWHERE a.name CONTAINS $name \nRETURN path \nLIMIT 50";
    opened
        .workspace
        .saved_queries
        .push(serde_json::from_value(json!({
            "id":"global-name", "name":"Global name filter", "query":text, "parameters":{},
            "prompt":{"title":"Find a person", "fields":{"name":{"title":"Name", "type":"string"}}}
        }))?);
    for (name, rows, nodes, edges) in [("Ada", 3, 4, 5), ("No matching person", 0, 0, 0)] {
        let mut request = json!({"parameters":{"name":{"type":"string","value":name}}});
        dataprobe_core::visual::prepare_saved(&opened, "global-name", &mut request)?;
        let result = query::execute(QueryInput {
            source: opened.clone(),
            query: request["query"].as_str().unwrap().into(),
            request_id: "global-name-filter".into(),
            node_limit: 500,
            parameters: serde_json::from_value(request["parameters"].clone())?,
        })
        .await?;
        assert_eq!(
            (
                result.total_rows,
                result.graph.nodes.len(),
                result.graph.edges.len()
            ),
            (rows, nodes, edges)
        );
    }
    Ok(())
}

#[tokio::test]
async fn portable_projects_import_without_replacing_existing_state() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let demo = root.join("demo");
    fixture::generate(&demo).await?;
    let service = Service::new(root.clone(), root.join("config"))?;
    let opened = service.dispatch(json!({"op":"open","path":demo})).await?;
    let saved = json!([{"id":"query-1","name":"Large identifiers","query":"MATCH (p:Person) WHERE p.external_id = $id RETURN p","parameters":{"id":{"type":"integer","value":"9007199254740993"}}}]);
    let created = service.dispatch(json!({"op":"project-create","sessionId":opened["sessionId"],"name":"Original","settings":{"theme":"light","nodeLimit":500,"nodeDistance":120},"query":"MATCH (p:Person) RETURN p","layouts":{"explore":"tree"},"savedQueries":saved})).await?;
    let original_id = created["project"]["id"].clone();
    let export = service
        .dispatch(json!({"op":"project-export","id":original_id}))
        .await?;
    assert_eq!(export["format"], "dataprobe-project");
    assert!(export["workspace"].get("revision").is_none());
    assert_eq!(export["workspace"]["savedQueries"], saved);
    assert_eq!(export["workspace"]["settings"]["nodeDistance"], 120);
    let imported = service
        .dispatch(json!({"op":"project-import","document":export,"name":"Imported"}))
        .await?;
    assert_ne!(imported["project"]["id"], original_id);
    assert_eq!(imported["workspace"]["savedQueries"], saved);
    assert_eq!(
        service
            .dispatch(json!({"op":"projects"}))
            .await?
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let previous_session = imported["sessionId"].clone();
    let mut invalid = export.clone();
    invalid["version"] = json!(99);
    assert!(service
        .dispatch(json!({"op":"project-import","document":invalid}))
        .await
        .is_err());
    invalid = export.clone();
    invalid["workspace"]["mapping"]["nodes"][0]["table"] = json!("missing");
    assert!(service
        .dispatch(json!({"op":"project-import","document":invalid}))
        .await
        .is_err());
    assert!(service
        .dispatch(
            json!({"op":"project-import","document":export,"sourcePath":root.join("outside")})
        )
        .await
        .is_err());
    assert_eq!(
        service
            .dispatch(json!({"op":"projects"}))
            .await?
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert!(service
        .dispatch(json!({"op":"sample","sessionId":previous_session}))
        .await
        .is_ok());
    Ok(())
}

#[tokio::test]
async fn schema_expansion_binds_exact_values_and_returns_branches() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let demo = root.join("demo");
    fixture::generate(&demo).await?;
    let opened = source::open(&root, &demo, &root.join("config")).await?;
    let snapshot = sample(&opened, 0, 5000).await?;
    let person = snapshot
        .nodes
        .iter()
        .find(|n| n.label == "Person" && n.key == "1")
        .unwrap();
    let edge = snapshot
        .edges
        .iter()
        .find(|e| e.label == "KNOWS" && e.key == "1")
        .unwrap();
    let pattern = json!({
        "nodes":[{"id":"start","label":"Person","entityId":person.id},{"id":"friend","label":"Person"},{"id":"project","label":"Project"}],
        "edges":[{"id":"knows","from":"start","to":"friend","label":"KNOWS","direction":"out","entityId":edge.id},{"id":"work","from":"start","to":"project","label":"WORKS_ON","direction":"out"}],
        "filters":[{"targetId":"start","property":"external_id","operator":"eq","value":{"type":"integer","value":"9007199254740993"}},{"targetId":"start","property":"name","operator":"eq","value":{"type":"string","value":"Ada Lovelace"}}],
        "limit":50
    });
    let compiled =
        dataprobe_core::expand::compile(&opened, serde_json::from_value(pattern.clone())?)?;
    assert!(compiled.query.contains("RETURN n0, n1, n2, r0, r1"));
    assert!(!compiled.query.contains("9007199254740993"));
    let result = query::execute(QueryInput {
        source: opened.clone(),
        query: compiled.query,
        request_id: "branch".into(),
        node_limit: 500,
        parameters: compiled.parameters,
    })
    .await?;
    assert!(result.graph.edges.iter().any(|e| e.label == "KNOWS"));
    assert!(result.graph.edges.iter().any(|e| e.label == "WORKS_ON"));
    let multihop = json!({
        "nodes":[{"id":"start","label":"Person","entityId":person.id},{"id":"friend","label":"Person"},{"id":"project","label":"Project"}],
        "edges":[{"id":"knows","from":"start","to":"friend","label":"KNOWS","direction":"out"},{"id":"work","from":"friend","to":"project","label":"WORKS_ON","direction":"out"}],
        "filters":[], "limit":50
    });
    let compiled = dataprobe_core::expand::compile(&opened, serde_json::from_value(multihop)?)?;
    assert!(compiled.query.contains("MATCH (n0:Person)"));
    assert!(compiled.query.contains("RETURN n0, n1, n2, r0, r1\n"));
    let result = query::execute(QueryInput {
        source: opened.clone(),
        query: compiled.query,
        request_id: "multihop".into(),
        node_limit: 500,
        parameters: compiled.parameters,
    })
    .await?;
    assert!(result.graph.edges.iter().any(|e| e.label == "KNOWS"));
    assert!(result.graph.edges.iter().any(|e| e.label == "WORKS_ON"));
    let one_path = query::execute(QueryInput {
        source: opened.clone(),
        query: "MATCH p = (n0:Person)-[r0:KNOWS]->(n1:Person)-[r1:WORKS_ON]->(n2:Project) RETURN p LIMIT 50".into(),
        request_id: "one-path".into(),
        node_limit: 500,
        parameters: Default::default(),
    }).await?;
    assert!(one_path.graph.edges.iter().any(|e| e.label == "KNOWS"));
    assert!(one_path.graph.edges.iter().any(|e| e.label == "WORKS_ON"));
    let visual_path = json!({
        "nodes":[{"id":"n0","label":"Person"},{"id":"n1","label":"Project"},{"id":"n2","label":"Person"},{"id":"n3","label":"Paper"}],
        "edges":[{"id":"e0","from":"n0","to":"n1","label":"WORKS_ON","direction":"out"},{"id":"e1","from":"n1","to":"n2","label":"WORKS_ON","direction":"in"},{"id":"e2","from":"n2","to":"n3","label":"AUTHORED","direction":"out"}],
        "filters":[],"limit":50
    });
    let compiled = dataprobe_core::expand::compile(&opened, serde_json::from_value(visual_path)?)?;
    assert_eq!(compiled.query, "MATCH (n0:Person)-[r0:WORKS_ON]->(n1:Project)<-[r1:WORKS_ON]-(n2:Person)-[r2:AUTHORED]->(n3:Paper)\nRETURN n0, n1, n2, n3, r0, r1, r2\nLIMIT 50");
    let result = query::execute(QueryInput {
        source: opened.clone(),
        query: compiled.query,
        request_id: "visual-path".into(),
        node_limit: 500,
        parameters: compiled.parameters,
    })
    .await?;
    assert!(result.graph.edges.iter().any(|e| e.label == "AUTHORED"));
    let mut quoted = pattern;
    quoted["filters"][1]["value"]["value"] = json!("O'Brien");
    let compiled = dataprobe_core::expand::compile(&opened, serde_json::from_value(quoted)?)?;
    assert!(!compiled.query.contains("O'Brien"));
    assert_eq!(
        query::execute(QueryInput {
            source: opened.clone(),
            query: compiled.query,
            request_id: "quoted".into(),
            node_limit: 500,
            parameters: compiled.parameters
        })
        .await?
        .total_rows,
        0
    );
    let invalid = json!({"nodes":[{"id":"p","label":"Person"},{"id":"q","label":"Project"}],"edges":[{"id":"e","from":"p","to":"q","label":"WORKS_ON","direction":"in"}],"filters":[],"limit":50});
    assert!(dataprobe_core::expand::compile(&opened, serde_json::from_value(invalid)?).is_err());
    let incoming = json!({"nodes":[{"id":"project","label":"Project"},{"id":"person","label":"Person","entityId":person.id}],"edges":[{"id":"work","from":"project","to":"person","label":"WORKS_ON","direction":"in"}],"filters":[],"limit":50});
    let compiled = dataprobe_core::expand::compile(&opened, serde_json::from_value(incoming)?)?;
    let result = query::execute(QueryInput {
        source: opened.clone(),
        query: compiled.query,
        request_id: "incoming".into(),
        node_limit: 500,
        parameters: compiled.parameters,
    })
    .await?;
    assert!(!result.graph.edges.is_empty());
    let single = json!({"nodes":[{"id":"person","label":"Person","entityId":person.id}],"edges":[],"filters":[],"limit":50});
    let compiled = dataprobe_core::expand::compile(&opened, serde_json::from_value(single)?)?;
    let result = query::execute(QueryInput {
        source: opened.clone(),
        query: compiled.query,
        request_id: "single".into(),
        node_limit: 500,
        parameters: compiled.parameters,
    })
    .await?;
    assert_eq!(result.graph.nodes.len(), 1);
    let nulls = json!({"nodes":[{"id":"person","label":"Person"}],"edges":[],"filters":[{"targetId":"person","property":"bio","operator":"isNull"}],"limit":50});
    let compiled = dataprobe_core::expand::compile(&opened, serde_json::from_value(nulls)?)?;
    let result = query::execute(QueryInput {
        source: opened.clone(),
        query: compiled.query,
        request_id: "nulls".into(),
        node_limit: 500,
        parameters: compiled.parameters,
    })
    .await?;
    assert_eq!(result.graph.nodes.len(), 6);
    for (operator, value, expected) in [
        ("startsWith", "Ada", 1),
        ("endsWith", "lace", 1),
        ("contains", "Love", 1),
        ("contains", "O'Brien", 0),
        ("contains", "%", 0),
        ("contains", "", 24),
    ] {
        let filter = json!({"nodes":[{"id":"person","label":"Person"}],"edges":[],"filters":[{"targetId":"person","property":"name","operator":operator,"value":{"type":"string","value":value}}],"limit":50});
        let compiled = dataprobe_core::expand::compile(&opened, serde_json::from_value(filter)?)?;
        if !value.is_empty() {
            assert!(!compiled.query.contains(value));
        }
        assert_eq!(compiled.parameters["filter_0"].value, value);
        let result = query::execute(QueryInput {
            source: opened.clone(),
            query: compiled.query,
            request_id: operator.into(),
            node_limit: 500,
            parameters: compiled.parameters,
        })
        .await?;
        assert_eq!(result.graph.nodes.len(), expected, "{operator}: {value}");
    }
    let invalid_text = json!({"nodes":[{"id":"person","label":"Person"}],"edges":[],"filters":[{"targetId":"person","property":"external_id","operator":"contains","value":{"type":"integer","value":"1"}}],"limit":50});
    assert!(
        dataprobe_core::expand::compile(&opened, serde_json::from_value(invalid_text)?).is_err()
    );
    let numeric = json!({"nodes":[{"id":"paper","label":"Paper"}],"edges":[],"filters":[{"targetId":"paper","property":"year","operator":"gte","value":{"type":"integer","value":"2025"}}],"limit":50});
    let compiled = dataprobe_core::expand::compile(&opened, serde_json::from_value(numeric)?)?;
    let result = query::execute(QueryInput {
        source: opened,
        query: compiled.query,
        request_id: "numeric".into(),
        node_limit: 500,
        parameters: compiled.parameters,
    })
    .await?;
    assert_eq!(result.graph.nodes.len(), 4);
    Ok(())
}

/// Real Lance sources survive independent projects, process restarts and deleted/stale handles.
#[tokio::test]
async fn projects_preserve_independent_workspaces_and_never_delete_sources() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let demo = root.join("demo");
    let config = root.join("config");
    fixture::generate(&demo).await?;
    let service = Service::new(root.clone(), config.clone())?;
    let source = service.dispatch(json!({"op":"open","path":demo})).await?;
    let mut sid = source["sessionId"].clone();
    let appearance = json!({"icon":"solid:dragon","color":"#80b5ff","size":20,"display":"name"});
    service.dispatch(json!({"op":"appearance","sessionId":sid,"revision":0,"label":"Person","appearance":appearance})).await?;
    for name in ["", "   ", "bad\nname", &"x".repeat(81)] {
        assert!(service.dispatch(json!({"op":"project-create","sessionId":sid,"name":name,"settings":{"theme":"light","nodeLimit":2},"query":"RETURN 1","layouts":{}})).await.is_err());
    }
    let first = service.dispatch(json!({"op":"project-create","sessionId":sid,"name":" First project ","settings":{"theme":"light","nodeLimit":2},"query":"MATCH path = (a)-[]-(b) RETURN path","layouts":{"schema":"tree","explore":"chord"}})).await?;
    let id = first["project"]["id"].clone();
    sid = first["sessionId"].clone();
    assert_eq!(first["project"]["name"], "First project");
    assert_eq!(first["workspace"]["appearance"]["Person"], appearance);
    assert!(first["workspace"]["mapping"].is_object());
    let sample = service
        .dispatch(json!({"op":"sample","sessionId":sid}))
        .await?;
    assert_eq!(sample["nodes"].as_array().unwrap().len(), 2);
    assert_eq!(
        service.dispatch(json!({"op":"settings"})).await?["theme"],
        "system"
    );
    for extra in [
        json!({"settings":{"theme":"invalid","nodeLimit":500}}),
        json!({"settings":{"theme":"light","nodeLimit":5001}}),
        json!({"layouts":{"schema":"invalid"}}),
        json!({"query":"x".repeat(16_385)}),
    ] {
        let mut request = json!({"op":"preferences","sessionId":sid,"revision":0});
        request
            .as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        assert!(service.dispatch(request).await.is_err());
    }
    let second = service.dispatch(json!({"op":"project-create","sessionId":sid,"name":"Second project","settings":{"theme":"dark","nodeLimit":7},"query":"RETURN 2","layouts":{"explore":"sequence"}})).await?;
    let second_id = second["project"]["id"].clone();
    service.dispatch(json!({"op":"appearance","sessionId":second["sessionId"],"revision":0,"label":"Person","appearance":null})).await?;
    // A new Service models an app restart, with no in-memory project/source state.
    let restarted = Service::new(root.clone(), config.clone())?;
    assert_eq!(
        restarted
            .dispatch(json!({"op":"projects"}))
            .await?
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let reopened = restarted
        .dispatch(json!({"op":"project-open","id":id}))
        .await?;
    sid = reopened["sessionId"].clone();
    assert_eq!(reopened["workspace"]["appearance"]["Person"], appearance);
    assert_eq!(
        reopened["workspace"]["settings"],
        json!({"theme":"light","nodeLimit":2,"nodeDistance":30,"embeddingBudgetMib":512})
    );
    assert_eq!(reopened["workspace"]["layouts"]["schema"], "tree");
    assert_eq!(
        reopened["workspace"]["query"],
        "MATCH path = (a)-[]-(b) RETURN path"
    );
    let stale = Service::new(root.clone(), config.clone())?;
    let stale_source = stale.dispatch(json!({"op":"project-open","id":id})).await?;
    restarted.dispatch(json!({"op":"preferences","sessionId":sid,"revision":0,"settings":{"theme":"dark","nodeLimit":5},"query":"RETURN 3","layouts":{"schema":"sequence"}})).await?;
    assert!(stale.dispatch(json!({"op":"preferences","sessionId":stale_source["sessionId"],"revision":0,"query":"stale"})).await.unwrap_err().to_string().contains("another window"));
    restarted
        .dispatch(json!({"op":"project-rename","id":id,"name":"Renamed"}))
        .await?;
    let reopened = restarted
        .dispatch(json!({"op":"project-open","id":id}))
        .await?;
    assert_eq!(reopened["project"]["name"], "Renamed");
    assert_eq!(reopened["workspace"]["query"], "RETURN 3");
    assert_eq!(reopened["workspace"]["settings"]["nodeLimit"], 5);
    assert!(restarted
        .dispatch(json!({"op":"project-open","id":"../../settings"}))
        .await
        .is_err());
    let outside = Service::new(demo.clone(), config.clone())?;
    // A saved path never grants access outside a host's configured data root.
    let project_path = config
        .join("projects")
        .join(format!("{}.json", id.as_str().unwrap()));
    let mut project: serde_json::Value = serde_json::from_slice(&std::fs::read(&project_path)?)?;
    project["info"]["path"] = json!(root);
    std::fs::write(&project_path, serde_json::to_vec(&project)?)?;
    assert!(outside
        .dispatch(json!({"op":"project-open","id":id}))
        .await
        .is_err());
    project["info"]["path"] = json!(demo.join("missing"));
    std::fs::write(&project_path, serde_json::to_vec(&project)?)?;
    assert!(restarted
        .dispatch(json!({"op":"project-open","id":id}))
        .await
        .is_err());
    // Failed opens leave the previous session usable.
    assert!(restarted
        .dispatch(json!({"op":"sample","sessionId":reopened["sessionId"]}))
        .await
        .is_ok());
    restarted
        .dispatch(json!({"op":"project-delete","id":id}))
        .await?;
    assert!(!project_path.exists());
    assert!(stale.dispatch(json!({"op":"preferences","sessionId":stale_source["sessionId"],"revision":0,"query":"deleted"})).await.is_err());
    assert!(
        !project_path.exists(),
        "Stale edits must not recreate deleted projects"
    );
    assert!(restarted
        .dispatch(json!({"op":"sample","sessionId":reopened["sessionId"]}))
        .await
        .is_err());
    let second = restarted
        .dispatch(json!({"op":"project-open","id":second_id}))
        .await?;
    assert_eq!(second["workspace"]["settings"]["nodeLimit"], 7);
    assert!(second["workspace"]["appearance"]["Person"].is_null());
    restarted
        .dispatch(json!({"op":"project-delete","id":second_id}))
        .await?;
    assert!(restarted
        .dispatch(json!({"op":"projects"}))
        .await?
        .as_array()
        .unwrap()
        .is_empty());
    let legacy = restarted.dispatch(json!({"op":"open","path":demo})).await?;
    assert_eq!(legacy["workspace"]["appearance"]["Person"], appearance);
    assert!(legacy["project"].is_null());
    assert_eq!(legacy["tables"].as_array().unwrap().len(), 6);
    assert!(legacy["tables"]
        .as_array()
        .unwrap()
        .iter()
        .all(|table| table["version"] == 1));
    Ok(())
}

#[tokio::test]
async fn local_work_survives_project_export_and_readiness_keeps_versions() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let config = root.join("config");
    let demo = root.join("demo");
    fixture::generate(&demo).await?;
    let service = Service::new(root.clone(), config)?;
    let invalid = service
        .dispatch(json!({"op":"source-readiness","path":root.join("absent")}))
        .await?;
    assert_eq!(invalid["ready"], false);
    let opened = service.dispatch(json!({"op":"open","path":demo})).await?;
    let checked = service
        .dispatch(json!({"op":"source-readiness","sessionId":opened["sessionId"]}))
        .await?;
    assert_eq!(checked["ready"], true);
    assert_eq!(checked["tables"].as_array().unwrap().len(), 6);
    let work = json!({"version":1,"tabs":[{"id":uuid::Uuid::new_v4(),"name":"First","query":"MATCH (n:Person) RETURN n LIMIT 2","parameters":{}}],"history":[],"views":[],"sheets":[]});
    let project=service.dispatch(json!({"op":"project-create","sessionId":opened["sessionId"],"name":"Local tools","settings":{"theme":"dark","nodeLimit":500,"nodeDistance":30},"query":"","queryParameters":{},"layouts":{},"workbench":work})).await?;
    assert_eq!(project["workspace"]["workbench"], work);
    let exported = service
        .dispatch(json!({"op":"project-export","id":project["project"]["id"]}))
        .await?;
    assert_eq!(exported["workspace"]["workbench"], work);
    let mut future = work.clone();
    future["version"] = json!(2);
    assert!(service.dispatch(json!({"op":"preferences","sessionId":project["sessionId"],"revision":project["workspace"]["revision"],"workbench":future})).await.is_err());
    let refreshed = service
        .dispatch(json!({"op":"source-readiness","sessionId":project["sessionId"]}))
        .await?;
    assert!(refreshed["tables"]
        .as_array()
        .unwrap()
        .iter()
        .all(|t| t["version"] == 1));
    Ok(())
}

#[tokio::test]
async fn interaction_demo_executes_virtuals_neighbor_reads_and_checked_saved_queries(
) -> anyhow::Result<()> {
    use dataprobe_core::visual;
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let data = root.join("interaction-demo");
    fixture::interaction_demo(&data).await?;
    let config = root.join("config");
    let source = source::open(&root, &data, &config).await?;
    assert_eq!(source.tables.len(), 4);
    assert_eq!(source.workspace.saved_queries.len(), 8);
    assert!(source.workspace.visual.is_some());
    let snapshot = sample(&source, 0, 5000).await?;
    assert_eq!((snapshot.nodes.len(), snapshot.edges.len()), (14, 16));
    let people: Vec<_> = snapshot
        .nodes
        .iter()
        .filter(|n| n.label == "Person")
        .collect();
    let compiled = visual::compile(
        &source,
        &json!({"op":"visual-compile","label":"Person","entityIds":people.iter().map(|n|&n.id).collect::<Vec<_>>(),"expression":"CASE WHEN n.age < 30 THEN 'Under 30' ELSE '30 and over' END"}),
    )?;
    let result = query::execute(QueryInput {
        source: source.clone(),
        query: compiled["query"].as_str().unwrap().into(),
        request_id: "virtual".into(),
        node_limit: 500,
        parameters: serde_json::from_value(compiled["parameters"].clone())?,
    })
    .await?;
    assert_eq!(result.rows.len(), 6);
    assert!(result.rows.iter().any(|r| r["value"] == "Under 30"));
    for expr in ["toString(n.age)", "toUpper(n.name)"] {
        let compiled = visual::compile(
            &source,
            &json!({"op":"visual-compile","label":"Person","entityIds":[people[0].id],"expression":expr}),
        )?;
        let result = query::execute(QueryInput {
            source: source.clone(),
            query: compiled["query"].as_str().unwrap().into(),
            request_id: "display".into(),
            node_limit: 500,
            parameters: serde_json::from_value(compiled["parameters"].clone())?,
        })
        .await?;
        assert_eq!(result.rows.len(), 1);
        assert!(result.rows[0]["value"].is_string());
    }
    let compiled = visual::compile(
        &source,
        &json!({"op":"neighbor-compile","label":"Person","entityId":people[0].id}),
    )?;
    let result = query::execute(QueryInput {
        source: source.clone(),
        query: compiled["query"].as_str().unwrap().into(),
        request_id: "neighbors".into(),
        node_limit: 500,
        parameters: serde_json::from_value(compiled["parameters"].clone())?,
    })
    .await?;
    assert!(!result.graph.edges.is_empty());
    let mut request = json!({"parameters":{"minAge":{"type":"integer","value":"-1"},"maxAge":{"type":"integer","value":"65"}}});
    assert!(visual::prepare_saved(&source, "people-age", &mut request).is_err());
    request["parameters"]["minAge"]["value"] = json!(18.to_string());
    visual::prepare_saved(&source, "people-age", &mut request)?;
    let result = query::execute(QueryInput {
        source: source.clone(),
        query: request["query"].as_str().unwrap().into(),
        request_id: "saved".into(),
        node_limit: 500,
        parameters: serde_json::from_value(request["parameters"].clone())?,
    })
    .await?;
    assert_eq!(result.graph.nodes.len(), 6);
    let mut text = json!({"parameters":{"name":{"type":"string","value":"Zoë"}}});
    visual::prepare_saved(&source, "people-name", &mut text)?;
    let result = query::execute(QueryInput {
        source: source.clone(),
        query: text["query"].as_str().unwrap().into(),
        request_id: "saved-substring".into(),
        node_limit: 500,
        parameters: serde_json::from_value(text["parameters"].clone())?,
    })
    .await?;
    assert_eq!(result.graph.nodes.len(), 1);
    assert_eq!(result.graph.nodes[0].properties["name"], "Zoë Park");
    text["parameters"]["name"]["value"] = json!("");
    assert!(visual::prepare_saved(&source, "people-name", &mut text).is_err());
    let mut bound = json!({"parameters":{},"contextEntityId":people[0].id});
    visual::prepare_saved(&source, "selected-person", &mut bound)?;
    assert_eq!(
        bound["parameters"]["nodeKey"]["value"],
        people[0].key.as_str().unwrap()
    );
    let mut wrong = json!({"parameters":{},"contextEntityId":snapshot.nodes.iter().find(|n|n.label=="Vehicle").unwrap().id});
    assert!(visual::prepare_saved(&source, "selected-person", &mut wrong).is_err());
    for table in &source.tables {
        assert_eq!(
            lance::Dataset::open(&table.path).await?.version().version,
            1
        );
    }
    fixture::interaction_demo(&data).await?;
    assert_eq!(
        source::open(&root, &data, &config).await?.tables[0].version,
        1
    );
    Ok(())
}

#[tokio::test]
async fn named_graph_styles_are_durable_validated_and_keep_the_builtin() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let config = root.join("config");
    let service = Service::new(root.clone(), config.clone())?;
    let builtins = service.dispatch(json!({"op":"graph-styles"})).await?;
    assert_eq!(builtins[0]["name"], "HDC Labs");
    assert_eq!(builtins[0]["palette"][0], "#CD6F3E");
    let mut style = builtins[0].clone();
    style["id"] = json!(uuid::Uuid::new_v4().to_string());
    style["name"] = json!("My graph style");
    style["appearance"] = json!({"Person":{"icon":"person","color":"#CD6F3E","size":12,"display":"name","displayTemplate":"{name|upper}"}});
    let saved = service
        .dispatch(json!({"op":"graph-style-save","style":style}))
        .await?;
    assert_eq!(saved["name"], "My graph style");
    let other = Service::new(root, config)?;
    let restored = other.dispatch(json!({"op":"graph-styles"})).await?;
    assert_eq!(restored.as_array().unwrap().len(), 2);
    assert_eq!(
        restored[1]["appearance"]["Person"]["displayTemplate"],
        "{name|upper}"
    );
    assert!(other
        .dispatch(json!({"op":"graph-style-save","style":style}))
        .await
        .is_err());
    style["id"] = json!(uuid::Uuid::new_v4().to_string());
    style["name"] = json!("hdc labs");
    assert!(other
        .dispatch(json!({"op":"graph-style-save","style":style}))
        .await
        .is_err());
    style["name"] = json!("Invalid color");
    style["palette"] = json!(["url(https://example.invalid)"]);
    assert!(other
        .dispatch(json!({"op":"graph-style-save","style":style}))
        .await
        .is_err());
    assert_eq!(
        other
            .dispatch(json!({"op":"graph-styles"}))
            .await?
            .as_array()
            .unwrap()
            .len(),
        2
    );
    Ok(())
}

#[tokio::test]
async fn common_parameter_queries_use_real_lance_without_query_rewriting() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let data = root.join("interaction-demo");
    fixture::interaction_demo(&data).await?;
    let source = source::open(&root, &data, &root.join("config")).await?;
    let cases = [
        (
            "MATCH (p:Person) WHERE p.name CONTAINS $name RETURN p",
            json!({"name":{"type":"string","value":"Avery"}}),
            1,
        ),
        (
            "MATCH (p:Person) WHERE p.name STARTS WITH $name RETURN p",
            json!({"name":{"type":"string","value":"Zoë"}}),
            1,
        ),
        (
            "MATCH (p:Person) WHERE p.name ENDS WITH $name RETURN p",
            json!({"name":{"type":"string","value":"Chen"}}),
            1,
        ),
        (
            "MATCH (p:Person) WHERE toLower(p.name) CONTAINS toLower($name) RETURN p",
            json!({"name":{"type":"string","value":"AVERY"}}),
            1,
        ),
        (
            "MATCH (p:Person) WHERE p.name CONTAINS $name RETURN p",
            json!({"name":{"type":"string","value":""}}),
            6,
        ),
        (
            "MATCH (p:Person) WHERE p.age >= $min AND p.age <= $max RETURN p",
            json!({"min":{"type":"integer","value":"30"},"max":{"type":"integer","value":"60"}}),
            2,
        ),
        (
            "MATCH (p:Person) WHERE $enabled = true AND p.age >= $min RETURN p",
            json!({"enabled":{"type":"boolean","value":"true"},"min":{"type":"integer","value":"30"}}),
            3,
        ),
        (
            "MATCH (p:Person) WHERE $enabled = true RETURN p",
            json!({"enabled":{"type":"boolean","value":"false"}}),
            0,
        ),
        (
            "MATCH (p:Person) WHERE $name IS NULL OR p.name = $name RETURN p",
            json!({"name":{"type":"null","value":""}}),
            6,
        ),
        (
            "MATCH (p:Person) WHERE $name IS NULL OR p.name = $name RETURN p",
            json!({"name":{"type":"string","value":"Avery Chen"}}),
            1,
        ),
        (
            "MATCH (p:Person) WHERE p.external_id IN $ids RETURN p",
            json!({"ids":{"type":"json","value":"[9007199254740993]"}}),
            1,
        ),
        (
            "MATCH (p:Person) WHERE p.id IN $ids RETURN p",
            json!({"ids":{"type":"json","value":"[]"}}),
            0,
        ),
        (
            "MATCH (p:Person) WHERE p.name = $filters.name RETURN p",
            json!({"filters":{"type":"json","value":"{\"name\":\"Zoë Park\"}"}}),
            1,
        ),
        (
            "MATCH (p:Person {id:$id}) RETURN p",
            json!({"id":{"type":"integer","value":"2"}}),
            1,
        ),
        (
            "MATCH (p:Person) RETURN p ORDER BY p.id SKIP $skip LIMIT $take",
            json!({"skip":{"type":"integer","value":"1"},"take":{"type":"integer","value":"2"}}),
            2,
        ),
    ];
    for (index, (text, parameters, expected)) in cases.into_iter().enumerate() {
        let result = query::execute(QueryInput {
            source: source.clone(),
            query: text.into(),
            request_id: format!("parameter-case-{index}"),
            node_limit: 500,
            parameters: serde_json::from_value(parameters)?,
        })
        .await
        .with_context(|| format!("Parameter case {index}: {text}"))?;
        assert_eq!(result.graph.nodes.len(), expected, "{text}");
    }
    let result = query::execute(QueryInput {
        source: source.clone(),
        query: "RETURN toString(date($day)) AS day".into(),
        request_id: "date-parameter".into(),
        node_limit: 500,
        parameters: serde_json::from_value(json!({"day":{"type":"string","value":"2026-11-01"}}))?,
    })
    .await?;
    assert_eq!(result.rows[0]["day"], "2026-11-01");
    for value in ["-1", "0.5"] {
        assert!(query::execute(QueryInput {
            source: source.clone(),
            query: "MATCH (p:Person) RETURN p LIMIT $take".into(),
            request_id: "invalid-limit".into(),
            node_limit: 500,
            parameters: serde_json::from_value(
                json!({"take":{"type":if value=="0.5"{"number"}else{"integer"},"value":value}})
            )?,
        })
        .await
        .is_err());
    }
    let parameters = query::typed_parameters(&serde_json::from_value(
        json!({"ids":{"type":"json","value":"[9007199254740993]"}}),
    )?)?;
    assert_eq!(parameters["ids"][0].as_i64(), Some(9007199254740993));
    for bad in [
        "[9223372036854775808]",
        "[-9223372036854775809]",
        "true",
        "{broken}",
    ] {
        assert!(query::json_parameter(bad).is_err(), "{bad}");
    }
    assert!(query::json_parameter(&format!("[{}]", "0,".repeat(1024) + "0")).is_err());
    assert!(query::json_parameter(&("[".repeat(34) + "0" + &"]".repeat(34))).is_err());
    let mut workspace = source.workspace.clone();
    workspace.saved_queries.push(serde_json::from_value(json!({"id":"optional-name","name":"Optional name","query":"MATCH (p:Person) WHERE $name IS NULL OR p.name=$name RETURN p","parameters":{},"prompt":{"title":"Optional name","fields":{"name":{"title":"Name","type":"string","allowNull":true,"minLength":1}}}}))?);
    let mut nullable = source.clone();
    nullable.workspace = workspace;
    let mut request = json!({"parameters":{"name":{"type":"null","value":""}}});
    dataprobe_core::visual::prepare_saved(&nullable, "optional-name", &mut request)?;
    assert_eq!(request["parameters"]["name"]["type"], "null");
    assert!(query::typed_parameters(&serde_json::from_value(
        json!({"name":{"type":"string","value":"one"},"Name":{"type":"string","value":"two"}})
    )?)
    .is_err());
    for table in source.tables {
        assert_eq!(
            lance::Dataset::open(&table.path).await?.version().version,
            1
        );
    }
    Ok(())
}

#[tokio::test]
async fn key_columns_with_spaces_sample_inspect_and_resolve() -> anyhow::Result<()> {
    use arrow::{
        array::{ArrayRef, Int64Array, RecordBatch, RecordBatchIterator},
        datatypes::{DataType, Field, Schema},
    };
    use lance::dataset::{Dataset, WriteMode, WriteParams};
    use std::sync::Arc;
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let directory = root.join("plant");
    std::fs::create_dir(&directory)?;
    for (name, columns) in [
        ("assets", vec![("asset id", vec![1, 2, 3])]),
        (
            "feeds",
            vec![
                ("link id", vec![10, 11]),
                ("from asset", vec![1, 2]),
                ("to asset", vec![2, 3]),
            ],
        ),
    ] {
        let schema = Arc::new(Schema::new(
            columns
                .iter()
                .map(|(c, _)| Field::new(*c, DataType::Int64, false))
                .collect::<Vec<_>>(),
        ));
        let arrays = columns
            .into_iter()
            .map(|(_, v)| Arc::new(Int64Array::from(v)) as ArrayRef)
            .collect();
        let batch = RecordBatch::try_new(schema.clone(), arrays)?;
        let path = directory.join(format!("{name}.lance"));
        let params = WriteParams {
            mode: WriteMode::Create,
            ..Default::default()
        };
        Dataset::write(
            RecordBatchIterator::new([Ok(batch)], schema),
            path.to_str().unwrap(),
            Some(params),
        )
        .await?;
    }
    let mut source = source::open(&root, &directory, &root.join("config")).await?;
    source.mapping = Some(Mapping {
        version: 1,
        nodes: vec![NodeMapping {
            label: "Asset".into(),
            table: "assets".into(),
            key: "asset id".into(),
            display: None,
        }],
        edges: vec![EdgeMapping {
            label: "FEEDS".into(),
            table: "feeds".into(),
            key: Some("link id".into()),
            source: "from asset".into(),
            target: "to asset".into(),
            source_type: "Asset".into(),
            target_type: "Asset".into(),
        }],
    });
    source::validate_mapping(source.mapping.as_ref().unwrap(), &source.tables)?;
    // Each generated query has to quote these names; unquoted, the parser rejects them.
    let graph = sample(&source, 0, 500).await?;
    assert_eq!((graph.nodes.len(), graph.edges.len()), (3, 2));
    let engine = query::engine(&source).await?;
    let edge = query::inspect(&engine, &source, &graph.edges[0].id).await?;
    assert_eq!(
        edge.properties["link id"],
        graph.edges[0].properties["link id"]
    );
    // A relationship-only result still brings its endpoint nodes through the lookup.
    let result = query::execute(QueryInput {
        source: source.clone(),
        query: "MATCH (:Asset)-[f:FEEDS]->(:Asset) RETURN f".into(),
        request_id: "quoted".into(),
        node_limit: 500,
        parameters: Default::default(),
    })
    .await?;
    assert_eq!((result.graph.nodes.len(), result.graph.edges.len()), (3, 2));
    Ok(())
}

#[tokio::test]
async fn data_check_reports_null_and_repeated_keys_and_dangling_endpoints() -> anyhow::Result<()> {
    use arrow::{
        array::{ArrayRef, Int64Array, RecordBatch, RecordBatchIterator},
        datatypes::{DataType, Field, Schema},
    };
    use lance::dataset::{Dataset, WriteParams};
    use std::sync::Arc;
    async fn write(
        path: std::path::PathBuf,
        columns: Vec<(&str, Vec<Option<i64>>)>,
    ) -> anyhow::Result<()> {
        let schema = Arc::new(Schema::new(
            (columns.iter())
                .map(|(n, _)| Field::new(*n, DataType::Int64, true))
                .collect::<Vec<_>>(),
        ));
        let arrays = (columns.into_iter())
            .map(|(_, v)| Arc::new(Int64Array::from(v)) as ArrayRef)
            .collect();
        let batch = RecordBatch::try_new(schema.clone(), arrays)?;
        Dataset::write(
            RecordBatchIterator::new([Ok(batch)], schema),
            path.to_str().unwrap(),
            Some(WriteParams::default()),
        )
        .await?;
        Ok(())
    }
    let temp = tempfile::tempdir()?;
    let dir = temp.path().canonicalize()?.join("broken");
    std::fs::create_dir(&dir)?;
    write(
        dir.join("people.lance"),
        vec![("id", vec![Some(1), Some(1), Some(2), None])],
    )
    .await?;
    write(
        dir.join("knows.lance"),
        vec![
            ("edge_id", vec![Some(1), Some(2), Some(3)]),
            ("src", vec![Some(1), Some(2), Some(5)]),
            ("dst", vec![Some(2), None, Some(1)]),
        ],
    )
    .await?;
    std::fs::write(
        dir.join("hdc-demo-workspace.json"),
        json!({"revision":0,"appearance":{},"mapping":{"version":1,"nodes":[{"label":"Person","table":"people","key":"id"}],"edges":[{"label":"KNOWS","table":"knows","key":"edge_id","source":"src","target":"dst","sourceType":"Person","targetType":"Person"}]}}).to_string(),
    )?;
    let expected = [
        "`people.id`: 1 of 4 keys are null",
        "`people.id`: 1 of 4 rows repeat another row's key",
        "`knows.src`: 1 of 3 values are not in `people.id`",
        "`knows.dst`: 1 of 3 values are null",
    ];

    let source = source::open(&dir, &dir, &temp.path().join("config")).await?;
    let mapping = source.mapping.as_ref().context("saved mapping loads")?;
    assert_eq!(
        query::data_findings(mapping, &source.tables).await?,
        expected
    );

    let report = dataprobe_core::inspection::inspect(&source).await?;
    let steps: Vec<String> = (report["steps"].as_array().unwrap().iter())
        .map(|s| {
            format!(
                "{}: {}",
                s["name"].as_str().unwrap(),
                s["status"].as_str().unwrap()
            )
        })
        .collect();
    assert!(steps.contains(&"Keys and endpoints: 4 findings".to_string()));
    assert!(steps.contains(&format!("{}: check data", expected[2])));

    std::fs::write(dir.join("probe.json"), serde_json::to_vec(mapping)?)?;
    let error = source::check_descriptor(&dir)
        .await
        .unwrap_err()
        .to_string();
    assert_eq!(error, expected.join("\n"));

    let demo = temp.path().canonicalize()?.join("demo");
    fixture::generate(&demo).await?;
    let source = source::open(&demo, &demo, &temp.path().join("config")).await?;
    assert!(
        query::data_findings(source.mapping.as_ref().unwrap(), &source.tables)
            .await?
            .is_empty()
    );
    source::check_descriptor(&demo).await?;
    Ok(())
}

/// Both demos open without a descriptor: every relationship endpoint fits exactly one node
/// table, and the tables use the Lance file format DataProbe ships with.
#[tokio::test]
async fn demo_endpoints_fit_one_node_table() -> anyhow::Result<()> {
    async fn ids(path: &std::path::Path, column: &str) -> anyhow::Result<HashSet<i64>> {
        let dataset = lance::Dataset::open(path.to_str().unwrap()).await?;
        assert_eq!(
            dataset.manifest().data_storage_format.version.to_string(),
            "2.2",
            "{} is not Lance file format 2.2",
            path.display()
        );
        let batch = dataset.scan().try_into_batch().await?;
        let values = batch
            .column_by_name(column)
            .context("missing column")?
            .as_any()
            .downcast_ref::<arrow::array::Int64Array>()
            .context("not Int64")?;
        Ok(values.values().iter().copied().collect())
    }
    let temp = tempfile::tempdir()?;
    let demo = temp.path().join("demo");
    let interaction = temp.path().join("interaction-demo");
    fixture::generate(&demo).await?;
    fixture::interaction_demo(&interaction).await?;
    for (dir, nodes, edges) in [
        (
            &demo,
            ["people", "projects", "papers"].as_slice(),
            ["knows", "works_on", "authored"].as_slice(),
        ),
        (
            &interaction,
            ["people", "vehicles"].as_slice(),
            ["owns", "knows"].as_slice(),
        ),
    ] {
        let mut node_ids = vec![];
        for node in nodes {
            node_ids.push((node, ids(&dir.join(format!("{node}.lance")), "id").await?));
        }
        for edge in edges {
            for end in ["src", "dst"] {
                let values = ids(&dir.join(format!("{edge}.lance")), end).await?;
                let fits: Vec<_> = node_ids
                    .iter()
                    .filter(|(_, ids)| values.is_subset(ids))
                    .map(|(name, _)| **name)
                    .collect();
                assert_eq!(fits.len(), 1, "{edge}.{end} fits {fits:?}");
            }
        }
    }
    Ok(())
}

#[tokio::test]
async fn embedding_view_projects_searches_and_groups_a_real_lance_table() -> anyhow::Result<()> {
    use arrow::{
        array::{
            ArrayRef, FixedSizeListArray, Float32Array, RecordBatch, RecordBatchIterator,
            StringArray,
        },
        datatypes::{DataType, Field, Schema},
    };
    use lance::dataset::{Dataset, WriteMode, WriteParams};
    use std::sync::Arc;
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    std::fs::create_dir(root.join("vectors"))?;
    // Two clusters along different axes of an 8-dimension space; row 0 is null and is skipped.
    let rows = 60;
    let values: Vec<f32> = (0..rows)
        .flat_map(|i| {
            (0..8).map(move |d| {
                if d == i % 2 {
                    1.0 + i as f32 / 100.0
                } else {
                    (i * d) as f32 / 1000.0
                }
            })
        })
        .collect();
    let item = Arc::new(Field::new("item", DataType::Float32, true));
    let vectors = FixedSizeListArray::try_new(
        item.clone(),
        8,
        Arc::new(Float32Array::from(values)),
        Some((0..rows).map(|i| i != 0).collect()),
    )?;
    let schema = Arc::new(Schema::new(vec![
        Field::new("title", DataType::Utf8, false),
        Field::new("kind", DataType::Utf8, false),
        Field::new("embedding", DataType::FixedSizeList(item, 8), true),
    ]));
    let batch = RecordBatch::try_new(
        schema.clone(),
        vec![
            Arc::new(StringArray::from_iter_values(
                (0..rows).map(|i| format!("Item {i}")),
            )) as ArrayRef,
            Arc::new(StringArray::from_iter_values((0..rows).map(|i| {
                if i % 2 == 0 {
                    "even"
                } else {
                    "odd"
                }
            }))),
            Arc::new(vectors),
        ],
    )?;
    Dataset::write(
        RecordBatchIterator::new([Ok(batch)], schema),
        root.join("vectors/items.lance").to_str().unwrap(),
        Some(WriteParams {
            mode: WriteMode::Create,
            ..Default::default()
        }),
    )
    .await?;
    let service = Service::new(root.clone(), root.join("config"))?;
    let opened = service
        .dispatch(json!({"op":"open","path":root.join("vectors")}))
        .await?;
    let sid = opened["sessionId"].clone();
    let target = json!({"sessionId":sid,"table":"items","column":"embedding"});
    let with = |extra: serde_json::Value| {
        let mut request = target.clone();
        request
            .as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        request
    };
    assert!(service
        .dispatch(json!({"op":"embedding-open","sessionId":sid,"table":"items","column":"title","requestId":"r0"}))
        .await
        .unwrap_err()
        .to_string()
        .contains("not an embedding column"));
    let summary = service
        .dispatch(with(json!({"op":"embedding-open","requestId":"r1"})))
        .await?;
    assert_eq!(
        (
            summary["loaded"].clone(),
            summary["skipped"].clone(),
            summary["sampled"].clone()
        ),
        (json!(59), json!(1), json!(false))
    );
    assert_eq!(summary["dimension"], 8);
    assert_eq!(summary["points"]["name"][0], "Item 1");
    assert_eq!(summary["colourBy"], "kind");
    assert!(summary["explained"][0].as_f64().unwrap() > 0.5, "{summary}");

    let row = service
        .dispatch(with(json!({"op":"embedding-nearest","i":0,"k":3})))
        .await?;
    let nearest = row["nearest"].as_array().unwrap();
    assert_eq!(nearest.len(), 3);
    // Item 1 is odd: its nearest neighbours are odd too.
    assert!(
        nearest.iter().all(|n| n["name"]
            .as_str()
            .unwrap()
            .trim_start_matches("Item ")
            .parse::<u32>()
            .unwrap()
            % 2
            == 1),
        "{row}"
    );

    let groups = service
        .dispatch(with(json!({"op":"embedding-groups","colourBy":"kind"})))
        .await?;
    assert_eq!(groups["values"], json!(["odd", "even"]));
    assert_eq!(groups["counts"], json!([30, 29]));
    assert_eq!(groups["distinct"], 2);
    assert_eq!(groups["ranks"][0], 0);
    // Every title is distinct: all are ranked for colouring, but the legend lists only the commonest.
    let titles = service
        .dispatch(with(json!({"op":"embedding-groups","colourBy":"title"})))
        .await?;
    assert_eq!(titles["values"].as_array().unwrap().len(), 12);
    assert_eq!(titles["distinct"], 59);
    assert!(titles["ranks"]
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r.as_u64() >= Some(12)));

    // Nothing persists: closing the source drops the space.
    service.dispatch(json!({"op":"close"})).await?;
    assert!(service
        .dispatch(with(json!({"op":"embedding-nearest","i":0,"k":3})))
        .await
        .is_err());
    Ok(())
}

#[tokio::test]
async fn demo_people_embeddings_cluster_by_research_area() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    fixture::generate(&root.join("demo")).await?;
    let service = Service::new(root.clone(), root.join("config"))?;
    let opened = service
        .dispatch(json!({"op":"open","path":root.join("demo")}))
        .await?;
    let target = json!({"sessionId":opened["sessionId"],"table":"people","column":"embedding"});
    let with = |extra: serde_json::Value| {
        let mut request = target.clone();
        request
            .as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        request
    };
    let summary = service
        .dispatch(with(json!({"op":"embedding-open","requestId":"demo"})))
        .await?;
    assert_eq!(
        (summary["loaded"].clone(), summary["dimension"].clone()),
        (json!(24), json!(16))
    );
    assert_eq!(summary["colourBy"], "affiliation");
    // Row i is in area i % 3: Ada Lovelace's seven nearest people share her area.
    let row = service
        .dispatch(with(json!({"op":"embedding-nearest","i":0,"k":7})))
        .await?;
    assert!(
        row["nearest"]
            .as_array()
            .unwrap()
            .iter()
            .all(|n| n["row"].as_u64().unwrap() % 3 == 0),
        "{row}"
    );
    let groups = service
        .dispatch(with(
            json!({"op":"embedding-groups","colourBy":"affiliation"}),
        ))
        .await?;
    assert_eq!(groups["counts"], json!([8, 8, 8]));
    assert_eq!(groups["distinct"], 3);
    Ok(())
}

#[tokio::test]
async fn record_pages_search_filter_and_sort_every_retained_row() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let demo = root.join("demo");
    fixture::generate(&demo).await?;
    let service = Service::new(root.clone(), root.join("config"))?;
    let opened = service.dispatch(json!({"op":"open","path":demo})).await?;
    let result = service
        .dispatch(json!({"op":"query","sessionId":opened["sessionId"],"requestId":"rows",
            "query":"MATCH (n:Person) RETURN n.id AS id, n.name AS name, n.external_id AS external"}))
        .await?;
    assert_eq!(result["totalRows"], 24);
    let page = |records: serde_json::Value, offset: u64| {
        service.dispatch(json!({"op":"page","sessionId":opened["sessionId"],"requestId":"rows","offset":offset,"records":records}))
    };

    let unfiltered = page(serde_json::Value::Null, 0).await?;
    assert_eq!(unfiltered["matchedRows"], 24);
    assert_eq!(unfiltered["rowNumbers"][0], 1);

    let found = page(json!({"search":"LAMPORT"}), 0).await?;
    assert_eq!(found["matchedRows"], 1);
    assert_eq!(found["totalRows"], 24);
    assert_eq!(found["rows"][0]["name"], "Leslie Lamport");
    let number = found["rowNumbers"][0].as_u64().unwrap() as usize;
    assert_eq!(unfiltered["rows"][number - 1]["name"], "Leslie Lamport");

    // Int64 values travel as strings; the condition compares them exactly.
    let large = page(
        json!({"conditions":[{"field":"external","operator":"greater","value":"9007199254741000"}],
            "sort":{"field":"id","descending":true}}),
        0,
    )
    .await?;
    assert_eq!(large["matchedRows"], 16);
    assert_eq!(large["rows"][0]["id"], "24");
    assert_eq!(large["rows"][15]["id"], "9");

    let sorted = page(json!({"sort":{"field":"id","descending":true}}), 20).await?;
    assert_eq!(sorted["rows"].as_array().unwrap().len(), 4);
    assert_eq!(sorted["rows"][3]["id"], "1");

    assert!(page(json!({"sort":{"field":"missing"}}), 0).await.is_err());
    assert!(service
        .dispatch(
            json!({"op":"page","sessionId":opened["sessionId"],"requestId":"stale","offset":0})
        )
        .await
        .is_err());
    Ok(())
}

/// A demo opened before the Map layout left a saved workspace without map columns, which wins
/// over the regenerated defaults. Regeneration fills it once; a later "None" is kept.
#[tokio::test]
async fn an_older_demo_workspace_gains_map_columns_when_the_demo_is_regenerated(
) -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let config = root.join(".config");
    let demo = config.join("interaction-demo");
    let service = Service::new(root.clone(), config.clone())?;
    service.dispatch(json!({"op":"sources"})).await?;
    let opened: Source =
        serde_json::from_value(service.dispatch(json!({"op":"open","path":demo})).await?)?;

    // Rewrite the demo, its saved workspace and a project to their state before the Map layout.
    let without = |mut workspace: Value| {
        for axis in ["latitude", "longitude"] {
            workspace["appearance"]["Person"]
                .as_object_mut()
                .unwrap()
                .remove(axis);
        }
        workspace["appearance"]["Person"]["color"] = json!("#123456");
        workspace
    };
    let seed = demo.join("hdc-demo-workspace.json");
    let old = without(serde_json::from_slice(&std::fs::read(&seed)?)?);
    let mut older = old.clone();
    older["revision"] = json!(3);
    let saved = config.join(format!("{}.json", opened.source_id));
    let id = "7a1d1c2e-58f1-4b43-9d0c-0c4b4f2f9a10";
    let project = config.join(format!("projects/{id}.json"));
    let downgrade = || -> anyhow::Result<()> {
        std::fs::write(&seed, serde_json::to_vec(&old)?)?;
        std::fs::write(&saved, serde_json::to_vec(&older)?)?;
        std::fs::create_dir_all(config.join("projects"))?;
        std::fs::write(
            &project,
            serde_json::to_vec(
                &json!({"info":{"id":id,"name":"Demo","path":demo},"workspace":older}),
            )?,
        )?;
        Ok(())
    };

    // Reopening the last source can come before the source list, so opening fills it too.
    for request in [
        json!({"op":"open","path":demo}),
        json!({"op":"project-open","id":id}),
    ] {
        downgrade()?;
        let opened: Source = serde_json::from_value(service.dispatch(request).await?)?;
        let person = &opened.workspace.appearance["Person"];
        assert_eq!(person.latitude.as_deref(), Some("latitude"));
        assert_eq!(person.longitude.as_deref(), Some("longitude"));
        assert_eq!(person.color, "#123456");
        assert_eq!(opened.workspace.revision, 4);
        assert!(opened.workspace.appearance["Vehicle"].latitude.is_none());
    }

    // The demo is current now, so a cleared pair is the user's choice.
    std::fs::write(&saved, serde_json::to_vec(&older)?)?;
    service.dispatch(json!({"op":"sources"})).await?;
    let opened: Source =
        serde_json::from_value(service.dispatch(json!({"op":"open","path":demo})).await?)?;
    assert!(opened.workspace.appearance["Person"].latitude.is_none());
    Ok(())
}

#[tokio::test]
async fn oversized_saves_are_refused_and_bad_project_files_are_skipped() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let demo = root.join("demo");
    let config = root.join("config");
    fixture::generate(&demo).await?;
    let service = Service::new(root.clone(), config.clone())?;
    let opened = service.dispatch(json!({"op":"open","path":demo})).await?;
    let sid = opened["sessionId"].clone();
    let kept = service.dispatch(json!({"op":"project-create","sessionId":sid,"name":"Kept","settings":{"theme":"light","nodeLimit":2},"query":"RETURN 1","layouts":{}})).await?;

    // 100 saved queries of about 16 KiB each pass validation but can't be read back over 1 MiB.
    let saved: Vec<_> = (0..100)
        .map(|i| json!({"id":format!("q{i}"),"name":format!("Query {i}"),"query":format!("RETURN '{}'", "x".repeat(16_000)),"parameters":{}}))
        .collect();
    let error = service.dispatch(json!({"op":"project-create","sessionId":kept["sessionId"],"name":"Too big","settings":{"theme":"light","nodeLimit":2},"query":"RETURN 1","layouts":{},"savedQueries":saved})).await.unwrap_err();
    assert!(error.to_string().contains("1 MiB"), "{error:#}");

    // A corrupt project file is skipped, and the other projects stay listed.
    std::fs::write(config.join("projects/broken.json"), b"{not json")?;
    let projects = service.dispatch(json!({"op":"projects"})).await?;
    let names: Vec<_> = projects
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["Kept"]);
    service
        .dispatch(json!({"op":"project-open","id":kept["project"]["id"]}))
        .await?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_hosts_saving_the_same_revision_keep_exactly_one_edit() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let demo = root.join("demo");
    let config = root.join("config");
    fixture::generate(&demo).await?;
    let desktop = std::sync::Arc::new(Service::new(root.clone(), config.clone())?);
    let browser = std::sync::Arc::new(Service::new(root.clone(), config.clone())?);
    let opened = desktop.dispatch(json!({"op":"open","path":demo})).await?;
    let created = desktop.dispatch(json!({"op":"project-create","sessionId":opened["sessionId"],"name":"Shared","settings":{"theme":"light","nodeLimit":2},"query":"RETURN 0","layouts":{}})).await?;
    let id = created["project"]["id"].clone();
    for round in 0..20 {
        let a = desktop
            .dispatch(json!({"op":"project-open","id":id}))
            .await?;
        let b = browser
            .dispatch(json!({"op":"project-open","id":id}))
            .await?;
        let revision = a["workspace"]["revision"].clone();
        assert_eq!(revision, b["workspace"]["revision"]);
        // Both hosts save from the same revision at the same moment; the lock lets one win.
        let save = |service: std::sync::Arc<Service>, sid: Value, query: String| {
            let revision = revision.clone();
            tokio::spawn(async move {
                service.dispatch(json!({"op":"preferences","sessionId":sid,"revision":revision,"query":query})).await
            })
        };
        let (first, second) = (
            save(
                desktop.clone(),
                a["sessionId"].clone(),
                format!("RETURN {round}1"),
            ),
            save(
                browser.clone(),
                b["sessionId"].clone(),
                format!("RETURN {round}2"),
            ),
        );
        let results = [first.await?, second.await?];
        let won: Vec<_> = results.iter().filter_map(|r| r.as_ref().ok()).collect();
        assert_eq!(won.len(), 1, "round {round}: {results:?}");
        let saved = desktop
            .dispatch(json!({"op":"project-open","id":id}))
            .await?;
        assert_eq!(saved["workspace"]["query"], won[0]["query"]);
    }
    Ok(())
}
