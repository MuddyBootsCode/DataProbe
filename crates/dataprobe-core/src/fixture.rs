//! Deterministic synthetic data written as real Lance tables, never a provider substitute.
use crate::model::*;
use anyhow::{ensure, Result};
use arrow::{
    array::*,
    datatypes::{DataType, Field, Schema},
};
use lance::dataset::{Dataset, WriteMode, WriteParams};
use std::{path::Path, sync::Arc};

async fn write(path: &Path, columns: Vec<(&str, ArrayRef)>) -> Result<()> {
    let schema = Arc::new(Schema::new(
        columns
            .iter()
            .map(|(name, a)| Field::new(*name, a.data_type().clone(), true))
            .collect::<Vec<_>>(),
    ));
    let batch = RecordBatch::try_new(
        schema.clone(),
        columns.into_iter().map(|(_, a)| a).collect(),
    )?;
    // shortcut: 0.8.0 has no dataset writer; replace this when lance-csr exposes one.
    Dataset::write(
        RecordBatchIterator::new(vec![Ok(batch)], schema),
        path.to_str().unwrap(),
        Some(WriteParams {
            mode: WriteMode::Create,
            ..Default::default()
        }),
    )
    .await?;
    Ok(())
}
fn integers(values: impl IntoIterator<Item = i64>) -> ArrayRef {
    Arc::new(Int64Array::from_iter_values(values))
}
fn strings(values: impl IntoIterator<Item = String>) -> ArrayRef {
    Arc::new(StringArray::from_iter_values(values))
}

/// Repeated startup preserves an existing fixture; incomplete directories fail clearly.
pub async fn generate(path: &Path) -> Result<()> {
    if let Some(descriptor) = crate::source::descriptor_path(path) {
        if !path.join("hdc-demo-workspace.json").exists() {
            let mapping: Mapping = serde_json::from_slice(&std::fs::read(descriptor)?)?;
            std::fs::write(
                path.join("hdc-demo-workspace.json"),
                serde_json::to_vec(
                    &serde_json::json!({"revision":0,"mapping":mapping,"appearance":{}}),
                )?,
            )?;
        }
        return Ok(());
    }
    ensure!(
        !path.exists() || std::fs::read_dir(path)?.next().is_none(),
        "Demo directory is incomplete; choose a new empty demo directory"
    );
    std::fs::create_dir_all(path)?;
    let names = [
        "Ada Lovelace",
        "Alan Turing",
        "Grace Hopper",
        "Katherine Johnson",
        "Edsger Dijkstra",
        "Margaret Hamilton",
        "Claude Shannon",
        "Barbara Liskov",
        "Donald Knuth",
        "Frances Allen",
        "John McCarthy",
        "Mary Jackson",
        "Sophie Wilson",
        "Radia Perlman",
        "Leslie Lamport",
        "Karen Spärck Jones",
        "Niklaus Wirth",
        "Adele Goldberg",
        "Dennis Ritchie",
        "Anita Borg",
        "Ken Thompson",
        "Jean Bartik",
        "Tim Berners-Lee",
        "Dorothy Vaughan",
    ];
    let research =
        StructArray::from(vec![
            (
                Arc::new(Field::new("area", DataType::Utf8, false)),
                strings((0..24).map(|i| {
                    ["Graph systems", "Machine learning", "Computer science"][i % 3].into()
                })),
            ),
            (
                Arc::new(Field::new("publications", DataType::Int64, false)),
                integers((0..24).map(|i| i * 3 + 2)),
            ),
        ]);
    write(
        &path.join("people.lance"),
        vec![
            ("id", integers(1..=24)),
            ("name", strings(names.iter().map(|s| s.to_string()))),
            (
                "affiliation",
                strings(
                    (0..24).map(|i| {
                        ["HDC Labs", "Research Institute", "University Lab"][i % 3].into()
                    }),
                ),
            ),
            (
                "external_id",
                integers((0..24).map(|i| 9_007_199_254_740_993 + i)),
            ),
            (
                "bio",
                Arc::new(StringArray::from(
                    (0..24)
                        .map(|i| {
                            if i % 4 == 0 {
                                None
                            } else {
                                Some("Synthetic research graph demonstration")
                            }
                        })
                        .collect::<Vec<_>>(),
                )),
            ),
            ("research", Arc::new(research)),
        ],
    )
    .await?;
    write(
        &path.join("projects.lance"),
        vec![
            // Each node table gets its own ID range, so endpoints map to one table without a descriptor.
            ("id", integers(101..=104)),
            (
                "name",
                strings(
                    [
                        "Graph Atlas",
                        "Adaptive Intelligence",
                        "Vector Observatory",
                        "Lance Navigator",
                    ]
                    .map(String::from),
                ),
            ),
            (
                "status",
                strings(["Active", "Active", "Research", "Prototype"].map(String::from)),
            ),
        ],
    )
    .await?;
    write(
        &path.join("papers.lance"),
        vec![
            ("id", integers(201..=208)),
            (
                "title",
                strings((1..=8).map(|i| format!("Research note {i:02}"))),
            ),
            ("year", integers((0..8).map(|i| 2023 + i % 4))),
        ],
    )
    .await?;
    write(
        &path.join("knows.lance"),
        vec![
            ("edge_id", integers(1..=26)),
            (
                "src",
                integers((0..26).map(|i| if i == 25 { 1 } else { i % 24 + 1 })),
            ),
            (
                "dst",
                integers((0..26).map(|i| {
                    if i == 24 {
                        1
                    } else if i == 25 {
                        2
                    } else {
                        (i + 1) % 24 + 1
                    }
                })),
            ),
            ("since", integers((0..26).map(|i| 2018 + i % 8))),
        ],
    )
    .await?;
    write(
        &path.join("works_on.lance"),
        vec![
            ("edge_id", integers(1..=24)),
            ("src", integers(1..=24)),
            ("dst", integers((0..24).map(|i| i % 4 + 101))),
            (
                "role",
                strings((0..24).map(|i| {
                    if i % 5 == 0 {
                        "Lead".into()
                    } else {
                        "Contributor".into()
                    }
                })),
            ),
        ],
    )
    .await?;
    write(
        &path.join("authored.lance"),
        vec![
            ("edge_id", integers(1..=16)),
            ("src", integers(1..=16)),
            ("dst", integers((0..16).map(|i| i % 8 + 201))),
        ],
    )
    .await?;
    let mapping = Mapping {
        version: 1,
        nodes: vec![
            NodeMapping {
                label: "Person".into(),
                table: "people".into(),
                key: "id".into(),
                display: Some("name".into()),
            },
            NodeMapping {
                label: "Project".into(),
                table: "projects".into(),
                key: "id".into(),
                display: Some("name".into()),
            },
            NodeMapping {
                label: "Paper".into(),
                table: "papers".into(),
                key: "id".into(),
                display: Some("title".into()),
            },
        ],
        edges: vec![
            EdgeMapping {
                label: "KNOWS".into(),
                table: "knows".into(),
                key: Some("edge_id".into()),
                source: "src".into(),
                target: "dst".into(),
                source_type: "Person".into(),
                target_type: "Person".into(),
            },
            EdgeMapping {
                label: "WORKS_ON".into(),
                table: "works_on".into(),
                key: Some("edge_id".into()),
                source: "src".into(),
                target: "dst".into(),
                source_type: "Person".into(),
                target_type: "Project".into(),
            },
            EdgeMapping {
                label: "AUTHORED".into(),
                table: "authored".into(),
                key: Some("edge_id".into()),
                source: "src".into(),
                target: "dst".into(),
                source_type: "Person".into(),
                target_type: "Paper".into(),
            },
        ],
    };
    std::fs::write(
        path.join("probe.json"),
        serde_json::to_vec_pretty(&mapping)?,
    )?;
    std::fs::write(
        path.join("hdc-demo-workspace.json"),
        serde_json::to_vec(&serde_json::json!({"revision":0,"mapping":mapping,"appearance":{}}))?,
    )?;
    Ok(())
}

/// Independent, checked-in interaction example; repeated starts preserve its Lance files.
pub async fn interaction_demo(path: &Path) -> Result<()> {
    if crate::source::descriptor_path(path).is_some() {
        return Ok(());
    }
    ensure!(
        !path.exists() || std::fs::read_dir(path)?.next().is_none(),
        "Interaction demo directory is incomplete; choose an empty directory"
    );
    std::fs::create_dir_all(path)?;
    let data: serde_json::Value = serde_json::from_str(include_str!("demo-vehicles.json"))?;
    let people = data["people"].as_array().unwrap();
    let vehicles = data["vehicles"].as_array().unwrap();
    write(
        &path.join("people.lance"),
        vec![
            (
                "id",
                integers(people.iter().map(|r| r["id"].as_i64().unwrap())),
            ),
            (
                "name",
                strings(people.iter().map(|r| r["name"].as_str().unwrap().into())),
            ),
            (
                "age",
                integers(people.iter().map(|r| r["age"].as_i64().unwrap())),
            ),
            (
                "city",
                strings(people.iter().map(|r| r["city"].as_str().unwrap().into())),
            ),
            (
                "external_id",
                integers((0..people.len()).map(|i| 9007199254740993 + i as i64)),
            ),
        ],
    )
    .await?;
    write(
        &path.join("vehicles.lance"),
        vec![
            (
                "id",
                integers(vehicles.iter().map(|r| r["id"].as_i64().unwrap())),
            ),
            (
                "make",
                strings(vehicles.iter().map(|r| r["make"].as_str().unwrap().into())),
            ),
            (
                "model",
                strings(vehicles.iter().map(|r| r["model"].as_str().unwrap().into())),
            ),
            (
                "year",
                integers(vehicles.iter().map(|r| r["year"].as_i64().unwrap())),
            ),
        ],
    )
    .await?;
    for name in ["owns", "knows"] {
        let rows = data[name].as_array().unwrap();
        write(
            &path.join(format!("{name}.lance")),
            vec![
                ("edge_id", integers(1..=rows.len() as i64)),
                ("src", integers(rows.iter().map(|r| r[0].as_i64().unwrap()))),
                ("dst", integers(rows.iter().map(|r| r[1].as_i64().unwrap()))),
            ],
        )
        .await?;
    }
    let mapping = serde_json::json!({"version":1,"nodes":[{"label":"Person","table":"people","key":"id","display":"name"},{"label":"Vehicle","table":"vehicles","key":"id","display":"model"}],"edges":[{"label":"OWNS","table":"owns","key":"edge_id","source":"src","target":"dst","sourceType":"Person","targetType":"Vehicle"},{"label":"KNOWS","table":"knows","key":"edge_id","source":"src","target":"dst","sourceType":"Person","targetType":"Person"}]});
    std::fs::write(
        path.join("probe.json"),
        serde_json::to_vec_pretty(&mapping)?,
    )?;
    let hdc: serde_json::Value = serde_json::from_str(include_str!("hdc-style.json"))?;
    let workspace = serde_json::json!({"revision":0,"mapping":mapping,"appearance":{"Person":{"icon":"person","color":hdc["palette"][0],"size":12,"display":"name","subtitleTemplate":"{city} · {age}"},"Vehicle":{"icon":"car","color":hdc["palette"][1],"size":12,"display":"model","displayTemplate":"{make} {model}","subtitleTemplate":"{year}"}},"savedQueries":[
 {"id":"people-age","name":"People in an age range","query":"MATCH (a:Person) WHERE a.age >= $minAge AND a.age <= $maxAge RETURN a LIMIT 50","parameters":{"minAge":{"type":"integer","value":"18"},"maxAge":{"type":"integer","value":"65"}},"prompt":{"title":"Choose an age range","fields":{"minAge":{"title":"Minimum age","type":"integer","min":"0","max":"120"},"maxAge":{"title":"Maximum age","type":"integer","min":"0","max":"120"}}}},
 {"id":"selected-person","name":"This person's connections","nodeType":"Person","query":"MATCH (a:Person)-[r]-(b) WHERE a.id = $nodeKey RETURN a,r,b LIMIT 50","parameters":{},"prompt":{"title":"Connections from selected person","fields":{}}},
 {"id":"selected-vehicle","name":"Owners of this vehicle","nodeType":"Vehicle","query":"MATCH (a:Person)-[r:OWNS]->(v:Vehicle) WHERE v.id = $nodeKey RETURN a,r,v LIMIT 50","parameters":{},"prompt":{"title":"Vehicle owners","fields":{}}},
 {"id":"people-name","name":"People by name","query":"MATCH (a:Person) WHERE a.name CONTAINS $name RETURN a LIMIT 50","parameters":{"name":{"type":"string","value":"a"}},"prompt":{"title":"Find a person by name","fields":{"name":{"title":"Part of the person's name","type":"string","minLength":1,"maxLength":80}}}},
 {"id":"people-optional","name":"Optional name and age page","query":"MATCH (a:Person) WHERE ($name IS NULL OR a.name CONTAINS $name) AND ($includeAll = true OR a.age >= $minAge) RETURN a ORDER BY a.id SKIP $skip LIMIT $take","parameters":{"name":{"type":"null","value":""},"minAge":{"type":"integer","value":"30"},"includeAll":{"type":"boolean","value":"false"},"skip":{"type":"integer","value":"0"},"take":{"type":"integer","value":"2"}},"prompt":{"title":"Filter and page people","fields":{"name":{"title":"Name contains","type":"string","allowNull":true,"maxLength":80},"minAge":{"title":"Minimum age","type":"integer","min":"0","max":"120"},"includeAll":{"title":"Include all ages","type":"boolean"},"skip":{"title":"Skip people","type":"integer","min":"0","max":"100"},"take":{"title":"Page size","type":"integer","min":"1","max":"50"}}}},
 {"id":"people-ids","name":"People by external IDs","query":"MATCH (a:Person) WHERE a.external_id IN $ids RETURN a","parameters":{"ids":{"type":"json","value":"[9007199254740993]"}},"prompt":{"title":"Find exact external IDs","fields":{"ids":{"title":"External IDs (JSON list)","type":"json"}}}},
 {"id":"people-map","name":"Person from a filter map","query":"MATCH (a:Person) WHERE a.name = $filters.name RETURN a","parameters":{"filters":{"type":"json","value":"{\"name\":\"Zoë Park\"}"}},"prompt":{"title":"Enter a filter object","fields":{"filters":{"title":"Filters (JSON object)","type":"json"}}}},
 {"id":"all-connections","name":"All demo connections","query":"MATCH path = (a)-[]-(b) RETURN path LIMIT 50","parameters":{},"prompt":{"title":"Demo connections","fields":{}}}],"visual":{"version":1,"groups":[{"id":"f08cc143-7157-4ca8-9901-d13d5c365f7d","label":"Vehicle","property":"make","value":"Toyota"}],"properties":[{"id":"5af9b42a-d29a-4fd7-80b4-a7c515b7681d","label":"Person","name":"age_bin","expression":"CASE WHEN n.age < 30 THEN 'Under 30' WHEN n.age < 60 THEN '30 to 59' ELSE '60 and over' END"}]}});
    std::fs::write(
        path.join("hdc-demo-workspace.json"),
        serde_json::to_vec_pretty(&workspace)?,
    )?;
    Ok(())
}
