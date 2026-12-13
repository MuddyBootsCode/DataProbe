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
fn floats(values: impl IntoIterator<Item = f64>) -> ArrayRef {
    Arc::new(Float64Array::from_iter_values(values))
}

/// 16-float vectors that cluster by research area (row `i` is in area `i % 3`, like
/// `affiliation`), so the embedding view shows three groups and sensible neighbours.
fn embeddings(rows: usize) -> ArrayRef {
    const D: usize = 16;
    let values = (0..rows * D).map(|n| {
        let (i, j) = (n / D, n % D);
        // Integer hash, not an RNG, so every platform writes identical vectors.
        let jitter = (n as u64 * 2_654_435_761 % 1_000) as f32 / 1_000.0 - 0.5;
        let centre = if j % 3 == i % 3 { 1.0 } else { 0.0 };
        centre + jitter
    });
    Arc::new(
        FixedSizeListArray::try_new(
            Arc::new(Field::new("item", DataType::Float32, true)),
            D as i32,
            Arc::new(Float32Array::from_iter_values(values)),
            None,
        )
        .expect("values fill every list"),
    )
}

/// Everything `generate` writes, plus the pre-rename descriptor. Descriptors come last so an
/// interrupted upgrade is retried.
const DEMO_ENTRIES: [&str; 9] = [
    "people.lance",
    "projects.lance",
    "papers.lance",
    "knows.lance",
    "works_on.lance",
    "authored.lance",
    "hdc-demo-workspace.json",
    "graph-explorer.json",
    "probe.json",
];

/// A demo folder holding only files `generate` writes that is half-written, from before the
/// DataProbe rename (no `probe.json`) or from before `people.embedding`. Anything else in the
/// folder means it is not ours to replace.
async fn outdated_demo(path: &Path) -> Result<bool> {
    if !only_generated(path, &DEMO_ENTRIES)? {
        return Ok(false);
    }
    let people = path.join("people.lance");
    if crate::source::descriptor_path(path).is_none() || !people.exists() {
        return Ok(true);
    }
    Ok(!Dataset::open(&people.to_string_lossy())
        .await
        .is_ok_and(|people| people.schema().field("embedding").is_some()))
}

/// Repeated startup preserves an existing fixture, except an outdated demo, which is
/// regenerated; other incomplete directories fail clearly.
pub async fn generate(path: &Path) -> Result<()> {
    if path.is_dir() && outdated_demo(path).await? {
        remove_entries(path, &DEMO_ENTRIES)?;
    }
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
            ("embedding", embeddings(24)),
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

/// Everything `interaction_demo` writes, plus the pre-rename descriptor. Descriptors come last so
/// an interrupted upgrade is retried.
const INTERACTION_ENTRIES: [&str; 7] = [
    "people.lance",
    "vehicles.lance",
    "owns.lance",
    "knows.lance",
    "hdc-demo-workspace.json",
    "graph-explorer.json",
    "probe.json",
];

/// An interaction demo holding only files `interaction_demo` writes whose workspace has no
/// mapping. Before 13 November the mapping lived only in the descriptor, which the app no longer
/// reads, so its review proposes `people` and the `Person` virtual property blocks accepting it.
fn outdated_interaction_demo(path: &Path) -> Result<bool> {
    if !only_generated(path, &INTERACTION_ENTRIES)? {
        return Ok(false);
    }
    let seed: serde_json::Value = std::fs::read(path.join("hdc-demo-workspace.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    // Demos made before the Map layout have no coordinates.
    Ok(crate::source::descriptor_path(path).is_none()
        || seed["mapping"].is_null()
        || seed["appearance"]["Person"]["latitude"].is_null())
}

/// True when `path` is not empty and holds nothing but `entries`.
fn only_generated(path: &Path, entries: &[&str]) -> Result<bool> {
    let mut count = 0;
    for entry in std::fs::read_dir(path)? {
        count += 1;
        if !entries.contains(&entry?.file_name().to_string_lossy().as_ref()) {
            return Ok(false);
        }
    }
    Ok(count > 0)
}

fn remove_entries(path: &Path, entries: &[&str]) -> Result<()> {
    for name in entries {
        let entry = path.join(name);
        if entry.is_dir() {
            std::fs::remove_dir_all(&entry)?;
        } else if entry.exists() {
            std::fs::remove_file(&entry)?;
        }
    }
    Ok(())
}

/// Independent, checked-in interaction example; repeated starts preserve its Lance files,
/// except an outdated one, which is regenerated. True when this call wrote the demo.
pub async fn interaction_demo(path: &Path) -> Result<bool> {
    if path.is_dir() && outdated_interaction_demo(path)? {
        remove_entries(path, &INTERACTION_ENTRIES)?;
    }
    if crate::source::descriptor_path(path).is_some() {
        return Ok(false);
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
            (
                "latitude",
                floats(people.iter().map(|r| r["latitude"].as_f64().unwrap())),
            ),
            (
                "longitude",
                floats(people.iter().map(|r| r["longitude"].as_f64().unwrap())),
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
    let workspace = serde_json::json!({"revision":0,"mapping":mapping,"appearance":{"Person":{"icon":"person","color":hdc["palette"][0],"size":12,"display":"name","subtitleTemplate":"{city} · {age}","latitude":"latitude","longitude":"longitude"},"Vehicle":{"icon":"car","color":hdc["palette"][1],"size":12,"display":"model","displayTemplate":"{make} {model}","subtitleTemplate":"{year}"}},"savedQueries":[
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
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A demo's people table as written before `people.embedding` existed.
    async fn downgrade_people(demo: &Path) -> Result<()> {
        std::fs::remove_dir_all(demo.join("people.lance"))?;
        write(&demo.join("people.lance"), vec![("id", integers(1..=24))]).await
    }

    #[tokio::test]
    async fn regenerates_only_an_outdated_demo_it_wrote() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let demo = temp.path().join("demo");
        generate(&demo).await?;
        assert!(!outdated_demo(&demo).await?);

        downgrade_people(&demo).await?;
        assert!(outdated_demo(&demo).await?);
        generate(&demo).await?;
        assert!(!outdated_demo(&demo).await?);

        // A demo from before the DataProbe rename: legacy descriptor, no workspace file.
        downgrade_people(&demo).await?;
        std::fs::rename(demo.join("probe.json"), demo.join("graph-explorer.json"))?;
        std::fs::remove_file(demo.join("hdc-demo-workspace.json"))?;
        generate(&demo).await?;
        assert!(!outdated_demo(&demo).await?);
        assert!(!demo.join("graph-explorer.json").exists());

        // Anything the generator did not write means the folder is left alone.
        downgrade_people(&demo).await?;
        std::fs::write(demo.join("notes.txt"), "mine")?;
        generate(&demo).await?;
        assert!(demo.join("notes.txt").exists());
        let people = Dataset::open(&demo.join("people.lance").to_string_lossy()).await?;
        assert!(people.schema().field("embedding").is_none());
        Ok(())
    }

    #[tokio::test]
    async fn regenerates_an_interaction_demo_without_a_workspace_mapping() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let demo = temp.path().join("interaction-demo");
        interaction_demo(&demo).await?;
        assert!(!outdated_interaction_demo(&demo)?);

        // As written before 13 November: the mapping only in the descriptor.
        let seed = demo.join("hdc-demo-workspace.json");
        let mut workspace: serde_json::Value = serde_json::from_slice(&std::fs::read(&seed)?)?;
        workspace["mapping"] = serde_json::Value::Null;
        std::fs::write(&seed, serde_json::to_vec(&workspace)?)?;
        assert!(outdated_interaction_demo(&demo)?);
        interaction_demo(&demo).await?;
        let workspace: serde_json::Value = serde_json::from_slice(&std::fs::read(&seed)?)?;
        assert_eq!(workspace["mapping"]["nodes"][0]["label"], "Person");

        // Anything the generator did not write means the folder is left alone.
        let mut workspace = workspace;
        workspace["mapping"] = serde_json::Value::Null;
        std::fs::write(&seed, serde_json::to_vec(&workspace)?)?;
        std::fs::write(demo.join("notes.txt"), "mine")?;
        interaction_demo(&demo).await?;
        let workspace: serde_json::Value = serde_json::from_slice(&std::fs::read(&seed)?)?;
        assert!(workspace["mapping"].is_null());
        Ok(())
    }
}
