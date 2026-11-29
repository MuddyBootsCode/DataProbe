use anyhow::Result;
use arrow::{
    array::{ArrayRef, Int64Array, RecordBatch, RecordBatchIterator, StringArray},
    datatypes::{Field, Schema},
};
use dataprobe_core::{discovery, expand, model::*, query, source};
use lance::dataset::{Dataset, WriteMode, WriteParams};
use serde_json::json;
use std::{collections::BTreeMap, path::Path, sync::Arc};

async fn write(path: &Path, columns: Vec<(&str, ArrayRef)>, mode: WriteMode) -> Result<()> {
    let schema = Arc::new(Schema::new(
        columns
            .iter()
            .map(|(n, a)| Field::new(*n, a.data_type().clone(), true))
            .collect::<Vec<_>>(),
    ));
    let batch = RecordBatch::try_new(
        schema.clone(),
        columns.into_iter().map(|(_, a)| a).collect(),
    )?;
    Dataset::write(
        RecordBatchIterator::new([Ok(batch)], schema),
        path.to_str().unwrap(),
        Some(WriteParams {
            mode,
            ..Default::default()
        }),
    )
    .await?;
    Ok(())
}
async fn fixture(root: &Path) -> Result<()> {
    write(
        &root.join("people.lance"),
        vec![(
            "person_code",
            Arc::new(StringArray::from(vec!["alice", "bob", "carol"])),
        )],
        WriteMode::Create,
    )
    .await?;
    write(
        &root.join("payments.lance"),
        vec![
            (
                "payer",
                Arc::new(StringArray::from(
                    (0..107).map(|_| Some("alice")).collect::<Vec<_>>(),
                )),
            ),
            (
                "payee",
                Arc::new(StringArray::from(
                    (0..107)
                        .map(|i| Some(if i == 106 { "carol" } else { "bob" }))
                        .collect::<Vec<_>>(),
                )),
            ),
            ("amount", Arc::new(Int64Array::from_iter_values(0..107))),
        ],
        WriteMode::Create,
    )
    .await?;
    Ok(())
}
fn mapping() -> Mapping {
    serde_json::from_value(json!({"version":1,"nodes":[{"label":"Person","table":"people","key":"person_code"}],"edges":[{"label":"PAYS","table":"payments","source":"payer","target":"payee","sourceType":"Person","targetType":"Person"}]})).unwrap()
}

#[tokio::test]
async fn arbitrary_columns_keyless_groups_records_and_query_builder() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    fixture(&root).await?;
    let mut opened = source::open(&root, &root, &root.join("config")).await?;
    assert!(opened.mapping.is_none());
    let suggestions = discovery::suggest(&opened).await?;
    assert!(suggestions["profiles"]
        .as_array()
        .unwrap()
        .iter()
        .any(|p| p["column"] == "person_code" && p["keyCandidate"] == true));
    assert!(suggestions["references"]
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["column"] == "payer" && r["nodeKey"] == "person_code"));
    let m = mapping();
    let (findings, receipt) = discovery::validate(&opened, &m).await?;
    assert!(findings.is_empty(), "{findings:?}");
    opened.mapping = Some(m.clone());
    opened.workspace.mapping = Some(m);
    opened.workspace.review = Some(receipt);
    assert_eq!(discovery::status(&opened).await?["validated"], true);
    let engine = query::engine(&opened).await?;
    let graph = query::sample(&engine, &opened, 0, 10).await?;
    assert_eq!((graph.nodes.len(), graph.edges.len()), (3, 2));
    let group = graph
        .edges
        .iter()
        .find(|e| e.key == json!(["alice", "bob"]))
        .unwrap();
    assert_eq!(
        group.properties,
        BTreeMap::from([
            ("payer".into(), json!("alice")),
            ("payee".into(), json!("bob"))
        ])
    );
    assert_eq!(
        query::inspect(&engine, &opened, &group.id).await?.id,
        group.id
    );
    let first = discovery::records(&opened, &group.id, 0).await?;
    let second = discovery::records(&opened, &group.id, 100).await?;
    assert_eq!(first["totalRows"], 106);
    assert_eq!(first["rows"].as_array().unwrap().len(), 100);
    assert_eq!(second["rows"].as_array().unwrap().len(), 6);
    assert_eq!(first["rows"][0]["amount"], "0");
    assert_eq!(second["rows"][0]["amount"], "100");
    assert_eq!(discovery::records(&opened, &group.id, 100).await?, second);
    let pattern: ExpansionPattern = serde_json::from_value(
        json!({"nodes":[{"id":"a","label":"Person"},{"id":"b","label":"Person"}],"edges":[{"id":"e","from":"a","to":"b","label":"PAYS","direction":"out","entityId":group.id}],"filters":[],"limit":50}),
    )?;
    let compiled = expand::compile(&opened, pattern)?;
    assert!(compiled.query.contains("payer") && compiled.query.contains("payee"));
    let anchored = engine
        .execute(
            &compiled.query,
            query::typed_parameters(&compiled.parameters)?,
        )
        .await?;
    assert!(anchored.num_rows() > 0);
    let result = query::execute(QueryInput {
        source: opened.clone(),
        query: "MATCH (a:Person)-[r:PAYS]->(b:Person) RETURN r".into(),
        request_id: "test".into(),
        node_limit: 10,
        parameters: BTreeMap::new(),
    })
    .await?;
    assert_eq!(result.total_rows, 107);
    assert_eq!(result.graph.edges.len(), 2);
    assert_eq!(result.graph.nodes.len(), 3);
    Ok(())
}

/// lance-csr numbers each node table from 0, so endpoint values fit several node tables.
#[tokio::test]
async fn overlapping_zero_based_ids_resolve_endpoints() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let ints = |v: Vec<i64>| -> ArrayRef { Arc::new(Int64Array::from(v)) };
    let texts = |v: Vec<String>| -> ArrayRef { Arc::new(StringArray::from(v)) };
    let node =
        |n: i64, names: Vec<String>| vec![("id", ints((0..n).collect())), ("name", texts(names))];
    // "France" appears in both name columns: a partial overlap must not make these relationships.
    let countries = ["US", "France", "Italy", "Spain"]
        .map(String::from)
        .to_vec();
    let provinces = (0..10)
        .map(|i| {
            if i == 0 {
                "France".into()
            } else {
                format!("p{i}")
            }
        })
        .collect();
    let wines = 2000i64; // more rows than discovery samples
    for (name, columns) in [
        ("Country", node(4, countries)),
        ("Province", node(10, provinces)),
        (
            "Person",
            node(5, (0..5).map(|i| format!("taster{i}")).collect()),
        ),
        (
            "Wine",
            vec![
                ("id", ints((0..wines).collect())),
                (
                    "title",
                    texts((0..wines).map(|i| format!("wine{i}")).collect()),
                ),
            ],
        ),
        // Reverse order so the edge sample only partly overlaps the Wine key sample.
        (
            "IS_FROM_COUNTRY",
            vec![
                ("src", ints((0..wines).rev().collect())),
                ("dst", ints((0..wines).map(|i| i % 4).collect())),
            ],
        ),
        (
            "TASTED_BY",
            vec![
                ("src", ints((0..wines).rev().collect())),
                ("dst", ints((0..wines).map(|i| i % 5).collect())),
            ],
        ),
        (
            "IS_LOCATED_IN",
            vec![
                ("src", ints((0..10).collect())),
                ("dst", ints((0..10).map(|i| i % 4).collect())),
            ],
        ),
    ] {
        write(
            &root.join(format!("{name}.lance")),
            columns,
            WriteMode::Create,
        )
        .await?;
    }
    let opened = source::open(&root, &root, &root.join("config")).await?;
    let suggested = discovery::suggest(&opened).await?;
    let mapping: Mapping = serde_json::from_value(suggested["mapping"].clone())?;
    // Only endpoints that several node types fit are reported for the user to confirm.
    let mut guesses: Vec<_> = suggested["guesses"]
        .as_array()
        .unwrap()
        .iter()
        .map(|g| {
            format!(
                "{}.{} {} {}",
                g["table"].as_str().unwrap(),
                g["column"].as_str().unwrap(),
                g["nodeType"].as_str().unwrap(),
                g["reason"].as_str().unwrap()
            )
        })
        .collect();
    guesses.sort();
    assert_eq!(
        guesses,
        [
            "IS_FROM_COUNTRY.dst Country name",
            "IS_LOCATED_IN.dst Country smallest",
            "IS_LOCATED_IN.src Province smallest",
            "TASTED_BY.dst Person smallest",
        ]
    );
    let mut nodes: Vec<_> = mapping
        .nodes
        .iter()
        .map(|n| (n.label.as_str(), n.display.as_deref()))
        .collect();
    nodes.sort();
    assert_eq!(
        nodes,
        [
            ("Country", Some("name")),
            ("Person", Some("name")),
            ("Province", Some("name")),
            ("Wine", Some("title"))
        ]
    );
    let mut edges: Vec<_> = mapping
        .edges
        .iter()
        .map(|e| {
            (
                e.label.as_str(),
                e.source_type.as_str(),
                e.target_type.as_str(),
            )
        })
        .collect();
    edges.sort();
    assert_eq!(
        edges,
        [
            ("IS_FROM_COUNTRY", "Wine", "Country"),   // name hint
            ("IS_LOCATED_IN", "Province", "Country"), // smallest covering table
            ("TASTED_BY", "Wine", "Person"),
        ]
    );
    assert!(discovery::validate(&opened, &mapping).await?.0.is_empty());
    Ok(())
}

#[tokio::test]
async fn receipts_track_new_excluded_changed_and_replaced_tables() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    fixture(&root).await?;
    let mut opened = source::open(&root, &root, &root.join("config")).await?;
    let (_, receipt) = discovery::validate(&opened, &mapping()).await?;
    opened.mapping = Some(mapping());
    opened.workspace.mapping = opened.mapping.clone();
    opened.workspace.review = Some(receipt.clone());
    let initial = discovery::inventory(&opened.tables).await?;
    assert_eq!(initial, discovery::inventory(&opened.tables).await?);
    let (_, again) = discovery::validate(&opened, &mapping()).await?;
    assert_eq!(again.checks, receipt.checks);
    write(
        &root.join("new_table.lance"),
        vec![("opaque_key", Arc::new(Int64Array::from(vec![1, 2])))],
        WriteMode::Create,
    )
    .await?;
    let fresh = source::open(&root, &root, &root.join("config")).await?;
    opened.tables = fresh.tables;
    let status = discovery::status(&opened).await?;
    assert_eq!(status["newTables"], json!(["new_table"]));
    assert_eq!(status["validated"], true);
    let (_, excluded) = discovery::validate(&opened, &mapping()).await?;
    assert_eq!(excluded.excluded, vec!["new_table"]);
    opened.workspace.review = Some(excluded);
    assert_eq!(discovery::status(&opened).await?["newTables"], json!([]));
    // Replacement at the same version and schema must not reuse old validation.
    let old_version = opened
        .tables
        .iter()
        .find(|t| t.name == "people")
        .unwrap()
        .version;
    std::fs::remove_dir_all(root.join("people.lance"))?;
    write(
        &root.join("people.lance"),
        vec![(
            "person_code",
            Arc::new(StringArray::from(vec!["alice", "bob", "carol"])),
        )],
        WriteMode::Create,
    )
    .await?;
    opened.tables = source::open(&root, &root, &root.join("config"))
        .await?
        .tables;
    assert_eq!(
        opened
            .tables
            .iter()
            .find(|t| t.name == "people")
            .unwrap()
            .version,
        old_version
    );
    assert_eq!(discovery::status(&opened).await?["validated"], false);
    opened.workspace.review = Some(discovery::validate(&opened, &mapping()).await?.1);
    write(
        &root.join("people.lance"),
        vec![("person_code", Arc::new(StringArray::from(vec!["dave"])))],
        WriteMode::Append,
    )
    .await?;
    opened.tables = source::open(&root, &root, &root.join("config"))
        .await?
        .tables;
    let checks = discovery::checks(
        opened.mapping.as_ref().unwrap(),
        &discovery::inventory(&opened.tables).await?,
    )?;
    assert_ne!(
        checks["key:people:person_code"],
        receipt.checks["key:people:person_code"]
    );
    assert_ne!(
        checks["end:payments:payer:Person"],
        receipt.checks["end:payments:payer:Person"]
    );
    assert_eq!(discovery::status(&opened).await?["validated"], false);
    let (_, updated) = discovery::validate(&opened, &mapping()).await?;
    opened.workspace.review = Some(updated);
    std::fs::remove_dir_all(root.join("people.lance"))?;
    write(
        &root.join("people.lance"),
        vec![(
            "person_code",
            Arc::new(StringArray::from(vec!["alice", "bob", "carol"])),
        )],
        WriteMode::Create,
    )
    .await?;
    opened.tables = source::open(&root, &root, &root.join("config"))
        .await?
        .tables;
    assert_eq!(discovery::status(&opened).await?["validated"], false);
    Ok(())
}

#[tokio::test]
async fn missing_references_and_duplicate_node_ids_block_validation() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    fixture(&root).await?;
    write(
        &root.join("people.lance"),
        vec![(
            "person_code",
            Arc::new(StringArray::from(vec![Some("alice"), Some("alice"), None])),
        )],
        WriteMode::Overwrite,
    )
    .await?;
    let opened = source::open(&root, &root, &root.join("config")).await?;
    let (findings, _) = discovery::validate(&opened, &mapping()).await?;
    assert!(findings.iter().any(|f| f.message.contains("keys are null")));
    assert!(findings
        .iter()
        .any(|f| f.message.contains("repeat another row")));
    assert!(findings.iter().any(|f| f.message.contains("are not in")));
    let details = discovery::finding_details(&opened, &mapping(), &findings).await?;
    assert!(details
        .iter()
        .any(|d| d.column == "person_code" && d.examples == vec![json!("alice")]));
    assert!(details
        .iter()
        .any(|d| d.column == "payee" && d.examples.contains(&json!("bob"))));
    Ok(())
}

#[tokio::test]
async fn exact_integer_endpoints_keep_direction_self_loops_and_identity() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let big = 9_007_199_254_740_993i64;
    write(
        &root.join("people.lance"),
        vec![(
            "person_code",
            Arc::new(Int64Array::from(vec![big, big + 1])),
        )],
        WriteMode::Create,
    )
    .await?;
    write(
        &root.join("payments.lance"),
        vec![
            ("payer", Arc::new(Int64Array::from(vec![big, big + 1, big]))),
            ("payee", Arc::new(Int64Array::from(vec![big + 1, big, big]))),
        ],
        WriteMode::Create,
    )
    .await?;
    let mut opened = source::open(&root, &root, &root.join("config")).await?;
    assert!(discovery::validate(&opened, &mapping()).await?.0.is_empty());
    opened.mapping = Some(mapping());
    let engine = query::engine(&opened).await?;
    let graph = query::sample(&engine, &opened, 0, 10).await?;
    assert_eq!((graph.nodes.len(), graph.edges.len()), (2, 3));
    for edge in &graph.edges {
        assert_eq!(
            query::inspect(&engine, &opened, &edge.id).await?.id,
            edge.id
        );
        assert_eq!(
            discovery::records(&opened, &edge.id, 0).await?["totalRows"],
            1
        );
    }
    assert!(graph
        .edges
        .iter()
        .any(|e| e.key == json!([big.to_string(), (big + 1).to_string()])));
    assert!(graph
        .edges
        .iter()
        .any(|e| e.key == json!([(big + 1).to_string(), big.to_string()])));
    assert!(graph.edges.iter().any(|e| e.source == e.target));
    Ok(())
}

#[tokio::test]
async fn binary_uuid_and_out_of_range_unsigned_keys_have_clear_diagnostics() -> Result<()> {
    use arrow::array::{FixedSizeBinaryArray, UInt64Array};
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    let m: Mapping = serde_json::from_value(
        json!({"version":1,"nodes":[{"label":"Person","table":"people","key":"id"}],"edges":[]}),
    )?;
    let bytes = uuid::Uuid::parse_str("550e8400-e29b-41d4-a716-446655440000")?
        .as_bytes()
        .to_vec();
    write(
        &root.join("people.lance"),
        vec![(
            "id",
            Arc::new(FixedSizeBinaryArray::try_from_iter([bytes].into_iter())?),
        )],
        WriteMode::Create,
    )
    .await?;
    let opened = source::open(&root, &root, &root.join("config")).await?;
    assert!(discovery::validate(&opened, &m)
        .await
        .unwrap_err()
        .to_string()
        .contains("binary UUID"));
    write(
        &root.join("people.lance"),
        vec![("id", Arc::new(UInt64Array::from(vec![u64::MAX])))],
        WriteMode::Overwrite,
    )
    .await?;
    let opened = source::open(&root, &root, &root.join("config")).await?;
    assert!(discovery::validate(&opened, &m)
        .await
        .unwrap_err()
        .to_string()
        .contains("unsigned graph identities"));
    Ok(())
}

#[tokio::test]
async fn changing_an_unchanged_tables_key_rechecks_unsigned_range() -> Result<()> {
    use arrow::array::UInt64Array;
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    write(
        &root.join("people.lance"),
        vec![
            ("safe_id", Arc::new(Int64Array::from(vec![1, 2]))),
            (
                "large_id",
                Arc::new(UInt64Array::from(vec![u64::MAX, u64::MAX - 1])),
            ),
        ],
        WriteMode::Create,
    )
    .await?;
    let mut opened = source::open(&root, &root, &root.join("config")).await?;
    let safe: Mapping = serde_json::from_value(
        json!({"version":1,"nodes":[{"label":"Person","table":"people","key":"safe_id"}],"edges":[]}),
    )?;
    let (_, receipt) = discovery::validate(&opened, &safe).await?;
    opened.workspace.review = Some(receipt);
    let mut large = safe;
    large.nodes[0].key = "large_id".into();
    assert!(discovery::validate(&opened, &large)
        .await
        .unwrap_err()
        .to_string()
        .contains("unsigned graph identities"));
    Ok(())
}

#[tokio::test]
async fn incomplete_endpoints_warn_and_sample_only_valid_connections() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    fixture(&root).await?;
    write(
        &root.join("payments.lance"),
        vec![
            (
                "payer",
                Arc::new(StringArray::from(vec![
                    Some("alice"),
                    Some("unknown"),
                    None,
                ])),
            ),
            (
                "payee",
                Arc::new(StringArray::from(vec!["bob", "bob", "carol"])),
            ),
        ],
        WriteMode::Overwrite,
    )
    .await?;
    let mut opened = source::open(&root, &root, &root.join("config")).await?;
    let (findings, receipt) = discovery::validate(&opened, &mapping()).await?;
    assert_eq!(findings.len(), 2);
    assert_eq!(receipt.warnings.len(), 2);
    assert!(findings
        .iter()
        .any(|f| f.kind == query::FindingKind::MissingEndpoint));
    assert!(findings
        .iter()
        .any(|f| f.kind == query::FindingKind::NullEndpoint));
    opened.mapping = Some(mapping());
    opened.workspace.review = Some(receipt);
    let (reused, receipt) = discovery::validate(&opened, &mapping()).await?;
    assert_eq!(reused.len(), 2);
    assert_eq!(receipt.warnings.len(), 2);
    let engine = query::engine(&opened).await?;
    let graph = query::sample(&engine, &opened, 0, 10).await?;
    assert_eq!(graph.edges.len(), 1);
    assert_eq!(graph.edges[0].key, json!(["alice", "bob"]));
    Ok(())
}

#[tokio::test]
async fn descriptor_files_are_explicit_imports_not_live_mapping_authorities() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    fixture(&root).await?;
    std::fs::write(root.join("probe.json"), serde_json::to_vec(&mapping())?)?;
    let opened = source::open(&root, &root, &root.join("config")).await?;
    assert!(opened.mapping.is_none());
    assert!(opened.workspace.mapping.is_none());
    Ok(())
}

#[tokio::test]
async fn cached_endpoint_warnings_follow_the_referenced_node_type() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path().canonicalize()?;
    for (name, key, value) in [
        ("a", "id", "alice"),
        ("b", "id", "bob"),
        ("c", "id", "bob"),
        ("links", "link", "bob"),
    ] {
        write(
            &root.join(format!("{name}.lance")),
            vec![(key, Arc::new(StringArray::from(vec![value])))],
            WriteMode::Create,
        )
        .await?;
    }
    let mut m: Mapping = serde_json::from_value(
        json!({"version":1,"nodes":[{"label":"A","table":"a","key":"id"},{"label":"B","table":"b","key":"id"},{"label":"C","table":"c","key":"id"}],"edges":[{"label":"LINKS","table":"links","source":"link","target":"link","sourceType":"A","targetType":"B"}]}),
    )?;
    let mut opened = source::open(&root, &root, &root.join("config")).await?;
    let (findings, receipt) = discovery::validate(&opened, &m).await?;
    assert_eq!(findings.len(), 1);
    assert_eq!(findings[0].node_type.as_deref(), Some("A"));
    opened.workspace.review = Some(receipt);
    m.edges[0].source_type = "C".into();
    assert!(discovery::validate(&opened, &m).await?.0.is_empty());
    Ok(())
}
