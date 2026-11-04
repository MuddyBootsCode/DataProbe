//! Read metadata first; only explicitly mapped graphs load bounded source snapshots.
use crate::{model::*, values};
use anyhow::{bail, ensure, Context, Result};
use arrow::{array::RecordBatch, compute::concat_batches};
use futures::TryStreamExt;
use lance::dataset::Dataset;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    path::{Path, PathBuf},
    sync::Arc,
};

pub(crate) fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T> {
    use std::io::Read;
    let mut bytes = vec![];
    std::fs::File::open(path)?
        .take(1_048_577)
        .read_to_end(&mut bytes)?;
    ensure!(
        bytes.len() <= 1_048_576,
        "Workspace or descriptor exceeds the 1 MiB metadata limit"
    );
    Ok(serde_json::from_slice(&bytes)?)
}

pub const MAX_ROWS: usize = 10_000;
pub const MAX_BYTES: usize = 64 * 1024 * 1024;

/// Canonical containment prevents symlink and parent-directory escapes.
pub fn contained(root: &Path, path: &Path) -> Result<PathBuf> {
    let resolved = path
        .canonicalize()
        .context("Source does not exist or cannot be read")?;
    ensure!(
        resolved.starts_with(root),
        "Choose a source inside the configured data root: {}",
        root.display()
    );
    Ok(resolved)
}

/// Mapping descriptor names, newest first; `graph-explorer.json` predates the Probe name and still loads.
pub const DESCRIPTOR_FILES: [&str; 2] = ["probe.json", "graph-explorer.json"];

/// The descriptor beside a directory of tables, if any.
pub fn descriptor_path(directory: &Path) -> Option<PathBuf> {
    DESCRIPTOR_FILES
        .iter()
        .map(|name| directory.join(name))
        .find(|p| p.is_file())
}

pub async fn open(root: &Path, path: &Path, config: &Path) -> Result<Source> {
    open_with_workspace(root, path, config, None).await
}

/// Reopen current database versions with either legacy or project-owned metadata.
pub(crate) async fn open_with_workspace(
    root: &Path,
    path: &Path,
    config: &Path,
    workspace: Option<Workspace>,
) -> Result<Source> {
    if let Some(workspace) = workspace
        .as_ref()
        .filter(|workspace| workspace.etl_link.is_some())
    {
        return crate::etl::open_linked(config, workspace.clone()).await;
    }
    let path = contained(root, path)?;
    ensure!(
        path.is_dir(),
        "Choose a Lance dataset or directory of Lance tables"
    );
    let source_id = format!("{:x}", Sha256::digest(path.to_string_lossy().as_bytes()));
    let workspace_path = config.join(format!("{source_id}.json"));
    let workspace: Workspace = if let Some(workspace) = workspace {
        workspace
    } else if workspace_path.exists() {
        read_json(&workspace_path)?
    } else if path.join("hdc-demo-workspace.json").is_file() {
        let seeded: Workspace =
            read_json(&contained(root, &path.join("hdc-demo-workspace.json"))?)?;
        crate::service::validate_preferences(&seeded)?;
        seeded
    } else {
        Workspace::default()
    };
    let paths = if path.extension().is_some_and(|s| s == "lance") {
        vec![path.clone()]
    } else {
        let mut paths = vec![];
        for entry in std::fs::read_dir(&path)? {
            let entry = entry?;
            if entry.path().extension().is_some_and(|s| s == "lance") && entry.path().is_dir() {
                paths.push(contained(root, &entry.path())?);
            }
        }
        paths.sort();
        paths
    };
    ensure!(
        paths.len() <= 64,
        "At most 64 tables may be opened in one workspace"
    );
    ensure!(!paths.is_empty(),"No .lance tables found. This release supports local Lance directories, not remote catalogs.");
    let mut tables = vec![];
    for uri in paths {
        let dataset = Dataset::open(uri.to_str().context("Source path must be UTF-8")?).await?;
        let schema: arrow::datatypes::Schema = dataset.schema().into();
        let count = Some(dataset.count_rows(None).await?);
        tables.push(Table {
            name: uri.file_stem().unwrap().to_string_lossy().into(),
            path: uri.to_string_lossy().into(),
            version: dataset.version().version,
            rows: count,
            fields: schema.fields().iter().map(|f| values::field(f)).collect(),
        });
    }
    let descriptor = if path.extension().is_some_and(|s| s == "lance") {
        None
    } else {
        descriptor_path(&path)
    };
    let mut diagnostic = None;
    let mut mapping_file = None;
    let mut mapping = workspace.mapping.clone();
    if mapping.is_none() {
        if let Some(p) = descriptor {
            match contained(root, &p).and_then(|p| read_json::<Mapping>(&p)) {
                Ok(m) => {
                    mapping = Some(m);
                    mapping_file = p.file_name().map(|n| n.to_string_lossy().into_owned());
                }
                Err(e) => diagnostic = Some(format!("Incompatible graph descriptor: {e}")),
            }
        }
    }
    if let Some(m) = &mapping {
        if let Err(e) = validate_mapping(m, &tables) {
            diagnostic = Some(e.to_string());
            mapping = None;
        }
    }
    Ok(Source {
        session_id: uuid::Uuid::new_v4().to_string(),
        source_id,
        name: path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into(),
        path: path.to_string_lossy().into(),
        tables,
        mapping,
        workspace,
        project: None,
        published_tables: None,
        sample_scope: None,
        mapping_file,
        diagnostic,
    })
}

fn column<'a>(table: &'a Table, name: &str) -> Result<&'a Field> {
    table
        .fields
        .iter()
        .find(|f| f.name == name)
        .with_context(|| format!("{} has no column {name}", table.name))
}

pub fn validate_mapping(mapping: &Mapping, tables: &[Table]) -> Result<()> {
    ensure!(
        mapping.version == 1,
        "Unsupported graph descriptor version; expected 1"
    );
    ensure!(!mapping.nodes.is_empty(), "Map at least one node table");
    ensure!(
        mapping.nodes.len() + mapping.edges.len() <= 64,
        "At most 64 mapped types are supported"
    );
    let mut used = HashSet::new();
    for table in tables {
        ensure!(
            table
                .fields
                .iter()
                .map(|f| f.name.to_lowercase())
                .collect::<HashSet<_>>()
                .len()
                == table.fields.len(),
            "Case-colliding columns in {}",
            table.name
        );
    }
    let mut labels = HashSet::new();
    for n in &mapping.nodes {
        ensure!(
            used.insert(&n.table),
            "Each table may have only one graph role in this release"
        );
        identifier(&n.label)?;
        ensure!(
            labels.insert(n.label.to_lowercase()),
            "Duplicate or case-colliding node label: {}",
            n.label
        );
        let t = tables
            .iter()
            .find(|t| t.name == n.table)
            .context("Mapped node table not found")?;
        column(t, &n.key)?;
        if let Some(d) = &n.display {
            column(t, d)?;
        }
    }
    let mut edges = HashSet::new();
    for e in &mapping.edges {
        ensure!(
            used.insert(&e.table),
            "Each table may have only one graph role in this release"
        );
        identifier(&e.label)?;
        ensure!(
            !labels.contains(&e.label.to_lowercase()) && edges.insert(e.label.to_lowercase()),
            "Node and relationship labels must be unique ignoring case"
        );
        let t = tables
            .iter()
            .find(|t| t.name == e.table)
            .context("Mapped relationship table not found")?;
        for key in [&e.key, &e.source, &e.target] {
            column(t, key)?;
        }
        for (label, key) in [(&e.source_type, &e.source), (&e.target_type, &e.target)] {
            let n = mapping
                .nodes
                .iter()
                .find(|n| n.label.eq_ignore_ascii_case(label))
                .context("Relationship endpoint type is not mapped")?;
            let node_table = tables.iter().find(|t| t.name == n.table).unwrap();
            ensure!(
                column(t, key)?.data_type == column(node_table, &n.key)?.data_type,
                "Endpoint key type does not match {}.{}",
                n.table,
                n.key
            );
        }
    }
    Ok(())
}

fn identifier(name: &str) -> Result<()> {
    ensure!(
        !name.is_empty()
            && name.len() <= 80
            && name
                .chars()
                .enumerate()
                .all(|(i, c)| c == '_' || c.is_ascii_alphabetic() || (i > 0 && c.is_ascii_digit())),
        "Graph labels must be ASCII identifiers: {name}"
    );
    Ok(())
}

#[derive(Clone)]
pub struct Snapshot {
    pub batches: HashMap<String, RecordBatch>,
    pub graph: Graph,
}

/// Read pinned versions under aggregate row and Arrow-buffer budgets.
pub async fn snapshot(source: &Source) -> Result<Snapshot> {
    let mapping = source
        .mapping
        .as_ref()
        .context("Load a valid graph mapping first")?;
    let wanted: HashSet<_> = mapping
        .nodes
        .iter()
        .map(|n| &n.table)
        .chain(mapping.edges.iter().map(|e| &e.table))
        .collect();
    let mut batches = HashMap::new();
    let (mut total_rows, mut bytes) = (0, 0);
    for table in source.tables.iter().filter(|t| wanted.contains(&t.name)) {
        let dataset = Dataset::open(&table.path)
            .await?
            .checkout_version(table.version)
            .await?;
        let mut scan = dataset.scan();
        scan.batch_size(256);
        scan.limit(Some((MAX_ROWS + 1) as i64), None)?;
        let mut stream = scan.try_into_stream().await?;
        let mut parts = vec![];
        while let Some(batch) = stream.try_next().await? {
            total_rows += batch.num_rows();
            bytes += batch.get_array_memory_size();
            ensure!(total_rows<=MAX_ROWS && bytes<=MAX_BYTES,"Graph exceeds this release's safe source budget: 10,000 total rows / 64 MiB. Open a smaller prepared dataset.");
            parts.push(batch);
        }
        let schema: arrow::datatypes::Schema = dataset.schema().into();
        batches.insert(
            table.name.clone(),
            concat_batches(&Arc::new(schema), &parts)?,
        );
    }
    let mut graph = Graph::default();
    let mut ids = HashSet::new();
    for n in &mapping.nodes {
        for row in values::rows(&batches[&n.table]) {
            let key = valid_key(&row, &n.key)?;
            let id = entity_id(&source.source_id, &n.label, &key);
            ensure!(ids.insert(id.clone()), "Duplicate node key in {}", n.table);
            graph.nodes.push(Entity {
                id,
                label: n.label.clone(),
                table: n.table.clone(),
                key,
                properties: row,
                source: None,
                target: None,
            });
        }
    }
    let mut edge_ids = HashSet::new();
    for e in &mapping.edges {
        for row in values::rows(&batches[&e.table]) {
            let key = valid_key(&row, &e.key)?;
            let id = entity_id(&source.source_id, &e.label, &key);
            ensure!(
                edge_ids.insert(id.clone()),
                "Duplicate relationship key in {}",
                e.table
            );
            let start = entity_id(
                &source.source_id,
                &e.source_type,
                &valid_key(&row, &e.source)?,
            );
            let end = entity_id(
                &source.source_id,
                &e.target_type,
                &valid_key(&row, &e.target)?,
            );
            ensure!(
                ids.contains(&start) && ids.contains(&end),
                "Dangling relationship endpoint in {}",
                e.table
            );
            graph.edges.push(Entity {
                id,
                label: e.label.clone(),
                table: e.table.clone(),
                key,
                properties: row,
                source: Some(start),
                target: Some(end),
            });
        }
    }
    Ok(Snapshot { batches, graph })
}

fn valid_key(row: &BTreeMap<String, serde_json::Value>, column: &str) -> Result<serde_json::Value> {
    let value = row.get(column).context("Mapped key column is missing")?;
    if value.is_null() || value.is_array() || value.is_object() {
        bail!("Graph keys must be non-null scalar values: {column}");
    }
    Ok(value.clone())
}

/// A seeded breadth-first sample preserves real direction and parallel edges.
/// The validated node limit is 1..=5000; displayed edges are capped at twice that limit.
pub fn sample(graph: &Graph, seed: usize, limit: usize) -> Graph {
    assert!((1..=5000).contains(&limit));
    if graph.nodes.is_empty() {
        return Graph::default();
    }
    let mut neighbors: HashMap<&str, Vec<&str>> = HashMap::new();
    for edge in &graph.edges {
        let (a, b) = (
            edge.source.as_deref().unwrap(),
            edge.target.as_deref().unwrap(),
        );
        neighbors.entry(a).or_default().push(b);
        neighbors.entry(b).or_default().push(a);
    }
    let mut ids = HashSet::new();
    let offset = seed % graph.nodes.len();
    for node in graph
        .nodes
        .iter()
        .cycle()
        .skip(offset)
        .take(graph.nodes.len())
    {
        let mut queue = std::collections::VecDeque::from([node.id.as_str()]);
        while let Some(id) = queue.pop_front() {
            if ids.len() >= limit {
                break;
            }
            if ids.insert(id) {
                queue.extend(neighbors.get(id).into_iter().flatten().copied());
            }
        }
        if ids.len() >= limit {
            break;
        }
    }
    let edges: Vec<_> = graph
        .edges
        .iter()
        .filter(|e| {
            ids.contains(e.source.as_deref().unwrap()) && ids.contains(e.target.as_deref().unwrap())
        })
        .cloned()
        .collect();
    Graph {
        nodes: graph
            .nodes
            .iter()
            .filter(|n| ids.contains(n.id.as_str()))
            .cloned()
            .collect(),
        truncated: graph.truncated || ids.len() < graph.nodes.len() || edges.len() > limit * 2,
        edges: edges.into_iter().take(limit * 2).collect(),
    }
}

#[cfg(test)]
mod descriptor_names {
    #[test]
    fn probe_json_wins_and_the_old_name_still_loads() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(super::descriptor_path(dir.path()), None);
        std::fs::write(dir.path().join("graph-explorer.json"), "{}").unwrap();
        assert_eq!(
            super::descriptor_path(dir.path()),
            Some(dir.path().join("graph-explorer.json"))
        );
        std::fs::write(dir.path().join("probe.json"), "{}").unwrap();
        assert_eq!(
            super::descriptor_path(dir.path()),
            Some(dir.path().join("probe.json"))
        );
    }
}
