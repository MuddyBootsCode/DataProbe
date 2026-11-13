//! Read source metadata; graph data is read on demand through the query engine.
use crate::{model::*, values};
use anyhow::{ensure, Context, Result};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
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
    let tables = tables(root, &path).await?;
    let mut diagnostic = None;
    let mut mapping = workspace.mapping.clone();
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
        diagnostic,
    })
}

/// A directory's tables and the descriptor beside them, ignoring saved workspaces, for writing a descriptor by hand.
pub async fn describe(directory: &Path) -> Result<(Vec<Table>, Option<PathBuf>)> {
    let path = directory
        .canonicalize()
        .context("Source does not exist or cannot be read")?;
    ensure!(path.is_dir(), "Choose a directory of Lance tables");
    let descriptor = descriptor_path(&path);
    Ok((tables(&path, &path).await?, descriptor))
}

/// Validate the descriptor beside a directory of tables, ignoring saved workspaces; returns its path.
pub async fn check_descriptor(directory: &Path) -> Result<PathBuf> {
    let (tables, descriptor) = describe(directory).await?;
    let file = descriptor
        .with_context(|| format!("No {} beside the tables", DESCRIPTOR_FILES.join(" or ")))?;
    let mapping: Mapping = read_json(&file).context("Incompatible graph descriptor")?;
    validate_mapping(&mapping, &tables)?;
    let findings = crate::query::data_findings(&mapping, &tables).await?;
    ensure!(findings.is_empty(), "{}", findings.join("\n"));
    Ok(file)
}

/// A source is a Lance directory or a directory with immediate Lance children.
pub fn has_tables(path: &Path) -> bool {
    path.is_dir()
        && (path.extension().is_some_and(|s| s == "lance")
            || std::fs::read_dir(path).is_ok_and(|entries| {
                entries.filter_map(Result::ok).any(|e| {
                    e.path().is_dir() && e.path().extension().is_some_and(|s| s == "lance")
                })
            }))
}

/// Schema and row count of each `.lance` table at `path`: the table itself, or its immediate children.
async fn tables(root: &Path, path: &Path) -> Result<Vec<Table>> {
    let paths = if path.extension().is_some_and(|s| s == "lance") {
        vec![path.to_path_buf()]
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
        let dataset = lance_csr::open_lance_dataset(
            uri.to_str().context("Source path must be UTF-8")?,
            None,
            &Default::default(),
        )
        .await?;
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
    Ok(tables)
}

fn column<'a>(table: &'a Table, name: &str) -> Result<&'a Field> {
    table
        .fields
        .iter()
        .find(|f| f.name == name)
        .with_context(|| format!("{} has no column {name}", table.name))
}

/// lance-csr rejects nested or null-typed keys when it builds the graph; reject them at save time.
fn key<'a>(table: &'a Table, name: &str) -> Result<&'a Field> {
    let field = column(table, name)?;
    ensure!(
        field.children.is_empty() && field.data_type != "Null",
        "Key column {}.{name} must have a scalar type, not {}",
        table.name,
        field.data_type
    );
    Ok(field)
}

pub fn validate_mapping(mapping: &Mapping, tables: &[Table]) -> Result<()> {
    mapping.validate()?;
    let used: HashSet<_> = mapping
        .nodes
        .iter()
        .map(|n| &n.table)
        .chain(mapping.edges.iter().map(|e| &e.table))
        .collect();
    for table in tables.iter().filter(|t| used.contains(&t.name)) {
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
    for n in &mapping.nodes {
        let t = tables
            .iter()
            .find(|t| t.name == n.table)
            .context("Mapped node table not found")?;
        key(t, &n.key)?;
        if let Some(d) = &n.display {
            column(t, d)?;
        }
    }
    for e in &mapping.edges {
        let t = tables
            .iter()
            .find(|t| t.name == e.table)
            .context("Mapped relationship table not found")?;
        for name in e.key.iter().chain([&e.source, &e.target]) {
            key(t, name)?;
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

#[cfg(test)]
mod key_types {
    use crate::model::*;

    fn table(key_type: &str, children: Vec<Field>) -> Table {
        Table {
            name: "people".into(),
            path: String::new(),
            version: 1,
            rows: None,
            fields: vec![Field {
                name: "id".into(),
                data_type: key_type.into(),
                nullable: false,
                children,
            }],
        }
    }

    #[test]
    fn nested_and_null_keys_fail_validation() {
        let mapping = Mapping {
            version: 1,
            nodes: vec![NodeMapping {
                label: "Person".into(),
                table: "people".into(),
                key: "id".into(),
                display: None,
            }],
            edges: vec![],
        };
        assert!(super::validate_mapping(&mapping, &[table("Int64", vec![])]).is_ok());
        assert!(super::validate_mapping(&mapping, &[table("Null", vec![])]).is_err());
        let item = table("Int64", vec![]).fields.remove(0);
        let list = table("List(Int64)", vec![item]);
        assert!(super::validate_mapping(&mapping, &[list]).is_err());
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
