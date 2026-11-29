//! Local readiness and publication review do not modify source data or switch sessions.
use crate::{etl, model::*, source};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::path::Path;

pub async fn readiness(root: &Path, config: &Path, path: &str) -> Result<Value> {
    match source::open(root, Path::new(path), config).await {
        Ok(opened) => inspect(&opened).await,
        Err(error) => Ok(
            json!({"version":1,"ready":false,"steps":[{"name":"Source location and table access","status":"failed"}],"error":error.to_string()}),
        ),
    }
}

/// Read the exact opened versions; an offline Bind link is still a usable local publication.
pub async fn inspect(source: &Source) -> Result<Value> {
    let mut steps = vec![json!({"name":"Source configuration","status":"ready"})];
    let mut tables = vec![];
    for table in &source.tables {
        let result = async {
            let dataset = lance_csr::open_lance_dataset(
                &table.path,
                Some(table.version),
                &Default::default(),
            )
            .await?;
            let rows = dataset.count_rows(None).await?;
            anyhow::Ok(rows)
        }
        .await;
        match result {Ok(rows)=>tables.push(json!({"name":table.name,"version":table.version,"rows":rows,"fields":table.fields})),Err(error)=>{steps.push(json!({"name":format!("Read {} at version {}",table.name,table.version),"status":"failed"}));return Ok(json!({"version":1,"ready":false,"steps":steps,"error":error.to_string()}));}}
    }
    steps.push(json!({"name":"Pinned table access","status":"ready"}));
    steps.push(json!({"name":"Physical Arrow schema","status":"ready"}));
    steps.push(json!({"name":"Graph mapping fields","status":if source.mapping.is_some(){"ready"}else{"unconfigured"}}));
    if let Some(mapping) = &source.mapping {
        match crate::query::data_findings(mapping, &source.tables).await {
            Ok(findings) if findings.is_empty() => {
                steps.push(json!({"name":"Keys and endpoints","status":"ready"}))
            }
            Ok(findings) => {
                steps.push(json!({"name":"Keys and endpoints","status":format!("{} findings", findings.len())}));
                steps.extend(
                    findings
                        .into_iter()
                        .map(|f| json!({"name":f,"status":"check data"})),
                );
            }
            Err(e) => {
                steps.push(json!({"name":format!("Keys and endpoints: {e}"),"status":"failed"}))
            }
        }
    }
    Ok(
        json!({"version":1,"ready":true,"steps":steps,"tables":tables,"mappingOrigin":if source.workspace.etl_link.as_ref().is_some_and(|l|l.follow){"Bind publication"}else{"Local interpretation metadata"},"diagnostic":source.diagnostic,"scope":source.sample_scope.as_deref().unwrap_or("Pinned local table versions; graph-query budgets apply separately"),"publicationId":source.workspace.etl_link.as_ref().map(|l|&l.publication_id)}),
    )
}

pub async fn publication_review(config: &Path, old: &Source) -> Result<Value> {
    let link = old
        .workspace
        .etl_link
        .as_ref()
        .context("Open a linked project")?;
    let connection = etl::installation(config, &link.installation_id)?;
    let manifest: etl::PublishedProject = serde_json::from_value(
        etl::get(
            config,
            &link.installation_id,
            &format!(
                "/api/v1/projects/{}/publications/latest",
                uuid::Uuid::parse_str(&link.project_id)?
            ),
        )
        .await?,
    )?;
    let before: etl::PublishedProject = source::read_json(Path::new(&link.manifest_path))?;
    ensure!(
        manifest.installation_id == link.installation_id && manifest.project_id == link.project_id,
        "Publication identity mismatch"
    );
    let mut workspace = old.workspace.clone();
    workspace.etl_link = Some(etl::cache(config, &connection, &manifest)?);
    workspace.mapping = manifest.mapping.clone();
    let candidate = etl::open_linked(config, workspace).await?;
    Ok(
        json!({"version":1,"before":before,"after":manifest,"candidateTables":candidate.published_tables.unwrap_or(candidate.tables),"scope":"Schema, mapping, counts and versions; record-level comparisons require explicit bounded queries. Refresh is a separate action."}),
    )
}

/// Persist bounded local document definitions only. Source/result data are exported explicitly.
pub fn validate_workbench(value: &Value) -> Result<()> {
    ensure!(value["version"] == 1, "Unsupported local workbench version");
    ensure!(
        serde_json::to_vec(value)?.len() <= 1024 * 1024,
        "Local workbench exceeds 1 MiB"
    );
    let object = value
        .as_object()
        .context("Local workbench must be an object")?;
    ensure!(
        object.keys().all(|k| matches!(
            k.as_str(),
            "version" | "tabs" | "history" | "views" | "sheets" | "activeTab"
        )),
        "Unknown local workbench field"
    );
    for (key, limit) in [
        ("tabs", 20),
        ("history", 100),
        ("views", 50),
        ("sheets", 20),
    ] {
        let items = value[key]
            .as_array()
            .with_context(|| format!("Missing {key} list"))?;
        ensure!(items.len() <= limit, "Too many {key} entries");
        for item in items {
            ensure!(item.is_object(), "Invalid {key} entry");
            ensure!(
                item["id"]
                    .as_str()
                    .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok()),
                "Invalid {key} identity"
            );
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_documents_are_versioned_and_bounded() {
        let valid = json!({"version":1,"tabs":[],"history":[],"views":[],"sheets":[]});
        assert!(validate_workbench(&valid).is_ok());
        let mut bad = valid.clone();
        bad["version"] = json!(2);
        assert!(validate_workbench(&bad).is_err());
        bad = valid.clone();
        bad["history"] = json!([{"id":"../../escape"}]);
        assert!(validate_workbench(&bad).is_err());
    }
}
