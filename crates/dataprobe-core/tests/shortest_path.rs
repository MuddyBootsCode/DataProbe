//! Find path searches outward one level at a time across every mapped relationship
//! type, so a route may mix types.
use arrow::array::{ArrayRef, Int64Array, StringArray, UInt64Array};
use dataprobe_core::{fixture, model::*, query, source, Service};
use serde_json::{json, Value};
use std::sync::Arc;

async fn find(
    source: &Source,
    from: &str,
    to: &str,
    steps: usize,
    outgoing: bool,
    all: bool,
) -> anyhow::Result<PathResult> {
    let engine = query::engine(source).await?;
    query::find_paths(
        &engine,
        source,
        &PathRequest {
            from: from.into(),
            to: to.into(),
            steps,
            outgoing,
            all,
        },
    )
    .await
}

fn keys(entities: &[Entity]) -> Vec<String> {
    let mut keys: Vec<_> = entities
        .iter()
        .map(|e| match &e.key {
            Value::String(s) => format!("{}:{s}", e.label),
            other => format!("{}:{other}", e.label),
        })
        .collect();
    keys.sort();
    keys
}

#[tokio::test]
async fn routes_mix_relationship_types_and_follow_direction() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let dir = root.join("people-and-vehicles");
    fixture::interaction_demo(&dir).await?;
    let demo = source::open(&root, &dir, &root.join("config")).await?;
    let id = |label: &str, key: i64| entity_id(&demo.source_id, label, &json!(key.to_string()));
    let (avery, zoe, noah) = (id("Person", 1), id("Person", 2), id("Person", 4));
    let corolla = id("Vehicle", 101);

    // Zoë KNOWS Avery, who OWNS the Corolla: two steps across two relationship types.
    let mixed = find(&demo, &zoe, &corolla, 4, false, false).await?;
    assert_eq!(mixed.steps, Some(2));
    assert_eq!(mixed.paths, 1);
    assert_eq!(
        keys(&mixed.graph.nodes),
        ["Person:1", "Person:2", "Vehicle:101"]
    );
    let mut types: Vec<_> = mixed.graph.edges.iter().map(|e| e.label.as_str()).collect();
    types.sort();
    assert_eq!(types, ["KNOWS", "OWNS"]);

    // Following direction, Zoë reaches Avery only through 2→3→6→1 or 2→5→6→1.
    let directed = find(&demo, &zoe, &corolla, 6, true, true).await?;
    assert_eq!(
        (directed.steps, directed.paths, directed.more),
        (Some(4), 2, false)
    );
    assert_eq!(directed.graph.edges.len(), 6);
    for edge in &directed.graph.edges {
        let at = |id: &Option<String>| {
            directed
                .graph
                .nodes
                .iter()
                .position(|n| Some(&n.id) == id.as_ref())
        };
        assert!(at(&edge.source).is_some() && at(&edge.target).is_some());
    }
    assert!(find(&demo, &zoe, &corolla, 3, true, true)
        .await?
        .steps
        .is_none());

    // Avery to Noah: four shortest routes of three steps, or one when only one is asked for.
    let all = find(&demo, &avery, &noah, 4, false, true).await?;
    assert_eq!((all.steps, all.paths, all.more), (Some(3), 4, false));
    assert_eq!(all.graph.nodes.len(), 6);
    assert_eq!(all.graph.edges.len(), 8);
    let one = find(&demo, &avery, &noah, 4, false, false).await?;
    assert_eq!((one.paths, one.more), (1, true));
    assert_eq!((one.graph.nodes.len(), one.graph.edges.len()), (4, 3));

    // No route within the limit returns an empty result, not an error.
    let none = find(&demo, &avery, &noah, 2, false, true).await?;
    assert!(none.steps.is_none() && none.graph.nodes.is_empty() && none.paths == 0);
    for steps in [0, 7] {
        assert!(find(&demo, &avery, &noah, steps, false, true)
            .await
            .is_err());
    }
    assert!(find(&demo, &avery, &avery, 3, false, true).await.is_err());
    Ok(())
}

#[tokio::test]
async fn text_and_large_unsigned_keys_resolve_without_overlap() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let dir = root.join("typed");
    std::fs::create_dir(&dir)?;
    let big: u64 = 9_007_199_254_740_993;
    // People are keyed by text "1"–"3"; vehicles by unsigned integers that include 2 and one past 2^53.
    write(
        &dir.join("people.lance"),
        vec![("id", text(&["1", "2", "3"]))],
    )
    .await?;
    write(
        &dir.join("vehicles.lance"),
        vec![("vin", unsigned(&[2, big]))],
    )
    .await?;
    write(
        &dir.join("knows.lance"),
        vec![("src", text(&["1"])), ("dst", text(&["2"]))],
    )
    .await?;
    write(
        &dir.join("owns.lance"),
        vec![
            (
                "edge_id",
                Arc::new(Int64Array::from(vec![1, 2])) as ArrayRef,
            ),
            ("owner", text(&["2", "3"])),
            ("vehicle", unsigned(&[big, 2])),
        ],
    )
    .await?;
    std::fs::write(
        dir.join("hdc-demo-workspace.json"),
        json!({"revision":0,"appearance":{},"mapping":{"version":1,
            "nodes":[{"label":"Person","table":"people","key":"id"},{"label":"Vehicle","table":"vehicles","key":"vin"}],
            "edges":[{"label":"KNOWS","table":"knows","source":"src","target":"dst","sourceType":"Person","targetType":"Person"},
                     {"label":"OWNS","table":"owns","key":"edge_id","source":"owner","target":"vehicle","sourceType":"Person","targetType":"Vehicle"}]}})
        .to_string(),
    )?;
    let typed = source::open(&dir, &dir, &root.join("config")).await?;
    let person = |key: &str| entity_id(&typed.source_id, "Person", &json!(key));
    let vehicle = |key: u64| entity_id(&typed.source_id, "Vehicle", &json!(key.to_string()));

    // Person "1" -KNOWS- Person "2" -OWNS- the vehicle keyed past 2^53.
    let route = find(&typed, &person("1"), &vehicle(big), 4, true, true).await?;
    assert_eq!(route.steps, Some(2));
    assert_eq!(
        keys(&route.graph.nodes),
        [
            "Person:1".to_string(),
            "Person:2".into(),
            format!("Vehicle:{big}")
        ]
    );
    assert_eq!(route.graph.edges.len(), 2);
    // Vehicle 2 belongs only to Person "3", whom nobody knows; it is never confused with Person "2".
    let other = find(&typed, &person("1"), &vehicle(2), 6, false, true).await?;
    assert!(other.steps.is_none() && other.graph.nodes.is_empty());
    let owner = find(&typed, &person("3"), &vehicle(2), 1, true, false).await?;
    assert_eq!(keys(&owner.graph.nodes), ["Person:3", "Vehicle:2"]);
    Ok(())
}

#[tokio::test]
async fn every_hop_is_drawn_when_one_type_has_many_parallel_relationships() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let dir = root.join("parallel");
    std::fs::create_dir(&dir)?;
    // A–B has 1,001 parallel LINKS relationships, mapped first; B–C has one NEXT.
    let many = 1_001;
    write(
        &dir.join("items.lance"),
        vec![("id", text(&["A", "B", "C"]))],
    )
    .await?;
    write(
        &dir.join("links.lance"),
        vec![
            (
                "id",
                Arc::new(Int64Array::from_iter_values(0..many)) as ArrayRef,
            ),
            ("src", text(&vec!["A"; many as usize])),
            ("dst", text(&vec!["B"; many as usize])),
        ],
    )
    .await?;
    write(
        &dir.join("next.lance"),
        vec![
            ("id", Arc::new(Int64Array::from(vec![1])) as ArrayRef),
            ("src", text(&["B"])),
            ("dst", text(&["C"])),
        ],
    )
    .await?;
    std::fs::write(
        dir.join("hdc-demo-workspace.json"),
        json!({"revision":0,"appearance":{},"mapping":{"version":1,
            "nodes":[{"label":"Item","table":"items","key":"id"}],
            "edges":[{"label":"LINKS","table":"links","key":"id","source":"src","target":"dst","sourceType":"Item","targetType":"Item"},
                     {"label":"NEXT","table":"next","key":"id","source":"src","target":"dst","sourceType":"Item","targetType":"Item"}]}})
        .to_string(),
    )?;
    let parallel = source::open(&dir, &dir, &root.join("config")).await?;
    let item = |key: &str| entity_id(&parallel.source_id, "Item", &json!(key));
    let route = find(&parallel, &item("A"), &item("C"), 3, true, false).await?;
    let mut types: Vec<_> = route.graph.edges.iter().map(|e| e.label.as_str()).collect();
    types.sort();
    assert_eq!(types, ["LINKS", "NEXT"]);
    assert!(!route.graph.truncated);
    // Every route keeps parallel relationships, so the unread one is reported.
    let all = find(&parallel, &item("A"), &item("C"), 3, true, true).await?;
    assert_eq!(all.paths, 1);
    assert!(all.graph.truncated);
    Ok(())
}

#[tokio::test]
async fn the_path_operation_runs_in_the_query_slot() -> anyhow::Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let service = Service::new(root.clone(), root.join(".config"))?;
    service.dispatch(json!({"op":"sources"})).await?;
    let opened: Source = serde_json::from_value(
        service
            .dispatch(json!({"op":"open","path":root.join(".config/interaction-demo")}))
            .await?,
    )?;
    let id = |key: &str| entity_id(&opened.source_id, "Person", &json!(key));
    let result: PathResult = serde_json::from_value(
        service
            .dispatch(
                json!({"op":"path","sessionId":opened.session_id,"requestId":"p1",
                "path":{"from":id("1"),"to":id("4"),"steps":4,"all":true}}),
            )
            .await?,
    )?;
    assert_eq!((result.steps, result.paths), (Some(3), 4));
    // The slot is free again, and unknown options are refused.
    let error = service
        .dispatch(
            json!({"op":"path","sessionId":opened.session_id,"requestId":"p2",
            "path":{"from":id("1"),"to":id("4"),"steps":4,"type":"KNOWS"}}),
        )
        .await
        .unwrap_err();
    assert!(error.to_string().contains("unknown field"), "{error}");
    Ok(())
}

fn text(values: &[&str]) -> ArrayRef {
    Arc::new(StringArray::from(values.to_vec()))
}

fn unsigned(values: &[u64]) -> ArrayRef {
    Arc::new(UInt64Array::from(values.to_vec()))
}

async fn write(path: &std::path::Path, columns: Vec<(&str, ArrayRef)>) -> anyhow::Result<()> {
    use arrow::{
        array::{RecordBatch, RecordBatchIterator},
        datatypes::{Field, Schema},
    };
    let schema = Arc::new(Schema::new(
        (columns.iter())
            .map(|(n, a)| Field::new(*n, a.data_type().clone(), true))
            .collect::<Vec<_>>(),
    ));
    let batch = RecordBatch::try_new(
        schema.clone(),
        columns.into_iter().map(|(_, a)| a).collect(),
    )?;
    lance::dataset::Dataset::write(
        RecordBatchIterator::new([Ok(batch)], schema),
        path.to_str().unwrap(),
        None,
    )
    .await?;
    Ok(())
}
