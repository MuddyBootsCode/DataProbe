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
    if path.join("graph-explorer.json").is_file() {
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
            ("id", integers(1..=4)),
            (
                "name",
                strings(
                    [
                        "Graph Atlas",
                        "Adaptive Intelligence",
                        "Vector Observatory",
                        "Lance Explorer",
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
            ("id", integers(1..=8)),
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
            ("dst", integers((0..24).map(|i| i % 4 + 1))),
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
            ("dst", integers((0..16).map(|i| i % 8 + 1))),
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
                key: "edge_id".into(),
                source: "src".into(),
                target: "dst".into(),
                source_type: "Person".into(),
                target_type: "Person".into(),
            },
            EdgeMapping {
                label: "WORKS_ON".into(),
                table: "works_on".into(),
                key: "edge_id".into(),
                source: "src".into(),
                target: "dst".into(),
                source_type: "Person".into(),
                target_type: "Project".into(),
            },
            EdgeMapping {
                label: "AUTHORED".into(),
                table: "authored".into(),
                key: "edge_id".into(),
                source: "src".into(),
                target: "dst".into(),
                source_type: "Person".into(),
                target_type: "Paper".into(),
            },
        ],
    };
    std::fs::write(
        path.join("graph-explorer.json"),
        serde_json::to_vec_pretty(&mapping)?,
    )?;
    Ok(())
}
