use explorer_core::{fixture, model::*, query, source, Service};
use serde_json::json;
use std::collections::HashSet;

#[tokio::test]
async fn real_lance_identity_schema_and_read_only_queries() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let demo = root.join("demo");
    let config = root.join("config");
    fixture::generate(&demo).await?;
    let opened = source::open(&root, &demo, &config).await?;
    assert_eq!(opened.tables.len(), 6);
    assert!(opened.tables.iter().all(|t| t.version == 1));
    let snapshot = source::snapshot(&opened).await?;
    assert_eq!(snapshot.graph.nodes.len(), 36);
    assert_eq!(snapshot.graph.edges.len(), 66);
    assert_eq!(
        snapshot
            .graph
            .nodes
            .iter()
            .map(|n| &n.id)
            .collect::<HashSet<_>>()
            .len(),
        36
    );
    assert!(snapshot.graph.edges.iter().any(|e| e.source == e.target));
    let parallel = &snapshot.graph.edges[0];
    assert_eq!(
        snapshot
            .graph
            .edges
            .iter()
            .filter(|e| e.source == parallel.source && e.target == parallel.target)
            .count(),
        2
    );
    assert_eq!(
        snapshot.graph.nodes[0].properties["external_id"],
        "9007199254740993"
    );
    assert!(snapshot.graph.nodes[0].properties["research"].is_object());
    let sampled = source::sample(&snapshot.graph, 0, 500);
    assert_eq!(sampled.nodes.len(), 36);
    assert_eq!(sampled.edges.len(), 66);
    let scalar = query::execute(QueryInput {
        source: opened.clone(),
        query: "MATCH (p:Person) RETURN count(*) AS total".into(),
        request_id: "count".into(),
        node_limit: 500,
    })
    .await?;
    assert_eq!(scalar.rows[0]["total"], "24");
    assert!(scalar.graph.nodes.is_empty());
    let path = query::execute(QueryInput {
        source: opened.clone(),
        query: "MATCH path = (a:Person)-[:KNOWS]->(b:Person) RETURN path LIMIT 50".into(),
        request_id: "path".into(),
        node_limit: 500,
    })
    .await?;
    assert_eq!(path.graph.edges.len(), 26);
    assert_eq!(path.graph.nodes.len(), 24);
    let nodes = query::execute(QueryInput {
        source: opened.clone(),
        query: "MATCH (p:Person) RETURN p LIMIT 3".into(),
        request_id: "nodes".into(),
        node_limit: 500,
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
    })
    .await
    .is_err());
    let entities = query::execute(QueryInput {
        source: opened.clone(),
        query: "MATCH (p:Person)-[r:KNOWS]->(f) RETURN p,r,f LIMIT 5".into(),
        request_id: "entities".into(),
        node_limit: 500,
    })
    .await?;
    assert_eq!(entities.graph.edges.len(), 5);
    assert!(!entities.graph.nodes.is_empty());
    let alias = query::execute(QueryInput {
        source: opened.clone(),
        query: "MATCH (p:Person) WITH p AS friend RETURN friend AS person LIMIT 3".into(),
        request_id: "alias".into(),
        node_limit: 500,
    })
    .await?;
    assert_eq!(alias.graph.nodes.len(), 3);
    let scalar_alias = query::execute(QueryInput {
        source: opened.clone(),
        query: "MATCH (p:Person) RETURN p.id AS p LIMIT 3".into(),
        request_id: "scalar-alias".into(),
        node_limit: 500,
    })
    .await?;
    assert!(scalar_alias.graph.nodes.is_empty());
    assert!(query::execute(QueryInput {
        source: opened.clone(),
        query: "UNWIND [1,2] AS x UNWIND [3,4] AS y RETURN x,y".into(),
        request_id: "nested-unwind".into(),
        node_limit: 500,
    })
    .await
    .unwrap_err()
    .to_string()
    .contains("Multiple UNWIND"));
    let after = source::open(&root, &demo, &config).await?;
    assert!(after.tables.iter().all(|t| t.version == 1));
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
        directory.join("graph-explorer.json"),
        serde_json::to_vec(&mapping)?,
    )?;
    let source = source::open(&root, &directory, &root.join("config")).await?;
    assert_eq!(
        source::sample(&source::snapshot(&source).await?.graph, 2, 500)
            .nodes
            .len(),
        3
    );
    let result = query::execute(QueryInput {
        source: source.clone(),
        query: "MATCH (d:Device) RETURN d".into(),
        request_id: "different".into(),
        node_limit: 500,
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
    assert!(source::snapshot(&source)
        .await
        .err()
        .unwrap()
        .to_string()
        .contains("safe source budget"));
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
        json!({"theme":"dark","nodeLimit":500})
    );
    for settings in [
        json!({"theme":"light","nodeLimit":0}),
        json!({"theme":"light","nodeLimit":5001}),
        json!({"theme":"light","nodeLimit":1.5}),
        json!({"theme":"other","nodeLimit":500}),
    ] {
        assert!(service
            .dispatch(json!({"op":"settings","settings":settings}))
            .await
            .is_err());
    }
    let settings = json!({"theme":"light","nodeLimit":5000});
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
        directory.join("graph-explorer.json"),
        serde_json::to_vec(&mapping)?,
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
        let result = query::execute(QueryInput {
            source: opened.clone(),
            query: "MATCH (n:Item) RETURN n".into(),
            request_id: format!("limit-{limit}"),
            node_limit: limit,
        })
        .await?;
        assert_eq!(result.graph.nodes.len(), limit);
        assert!(result.graph.truncated || limit == 5000);
    }
    assert!(query::execute(QueryInput {
        source: opened,
        query: "MATCH (n:Item) RETURN n".into(),
        request_id: "bad-limit".into(),
        node_limit: 5001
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
    })
    .await?;
    assert_eq!(homogeneous.total_rows, 51);
    assert_eq!(homogeneous.graph.nodes.len(), 24);
    let directed = query::execute(QueryInput {
        source: opened.clone(),
        query: "MATCH (a)-[]->(b) RETURN a,b".into(),
        request_id: "anonymous-directed".into(),
        node_limit: 500,
    })
    .await?;
    assert_eq!(directed.total_rows, 66);
    assert_eq!(directed.graph.nodes.len(), 36);
    let count = query::execute(QueryInput {
        source: opened,
        query: "MATCH (a)-[]-(b) RETURN count(*) AS total".into(),
        request_id: "anonymous-count".into(),
        node_limit: 500,
    })
    .await?;
    assert_eq!(count.rows[0]["total"], "131");
    assert!(count.graph.nodes.is_empty());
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
        "dark"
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
        json!({"theme":"light","nodeLimit":2})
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
