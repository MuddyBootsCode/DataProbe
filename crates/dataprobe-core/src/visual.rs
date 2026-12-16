//! Local view definitions and generated reads never change physical graph schemas or data.
use crate::{expand, model::*, query};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};

fn identifier(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 80
        && s.chars()
            .enumerate()
            .all(|(i, c)| c == '_' || c.is_ascii_alphabetic() || (i > 0 && c.is_ascii_digit()))
}
/// Parse a single scalar projection before allowing it into a generated read statement.
pub fn expression(text: &str) -> Result<()> {
    ensure!(
        !text.trim().is_empty() && text.len() <= 2000,
        "Use a scalar Cypher expression of 1–2000 bytes"
    );
    let ast = lance_csr::parser::parse_cypher_query(&format!("RETURN ({text}) AS value"))?;
    ensure!(
        ast.reading_clauses.is_empty()
            && ast.with_clause.is_none()
            && ast.union_branches.is_empty()
            && ast.return_clause.items.len() == 1,
        "Use one scalar expression, without MATCH, WITH or UNION"
    );
    Ok(())
}
pub fn validate(value: &Value) -> Result<()> {
    ensure!(
        value["version"] == 1 && serde_json::to_vec(value)?.len() <= 65536,
        "Unsupported or oversized visual settings"
    );
    for (key, limit) in [("groups", 10), ("properties", 10)] {
        let list = value[key]
            .as_array()
            .context("Visual definitions need groups and properties lists")?;
        ensure!(list.len() <= limit, "Too many visual definitions");
        let mut ids = HashSet::new();
        let mut names = HashSet::new();
        for item in list {
            let id = item["id"]
                .as_str()
                .context("Missing visual definition ID")?;
            uuid::Uuid::parse_str(id)?;
            ensure!(ids.insert(id), "Duplicate visual identity");
            let label = item["label"].as_str().context("Choose a node type")?;
            ensure!(identifier(label), "Invalid node type");
            if key == "properties" {
                let name = item["name"].as_str().context("Name the virtual property")?;
                ensure!(
                    identifier(name) && !name.starts_with("__hdc_") && names.insert((label, name)),
                    "Virtual property names must be unique, valid and outside the reserved prefix"
                );
                expression(
                    item["expression"]
                        .as_str()
                        .context("Enter a Cypher expression")?,
                )?;
            } else {
                ensure!(
                    identifier(item["property"].as_str().context("Choose a property")?)
                        && item["value"].as_str().is_some_and(|v| v.len() <= 1000),
                    "Invalid grouping property/value"
                );
            }
        }
    }
    Ok(())
}
pub fn validate_saved(saved: &SavedQuery) -> Result<()> {
    if let Some(label) = &saved.node_type {
        ensure!(identifier(label), "Choose a valid node type");
    }
    if let Some(prompt) = &saved.prompt {
        ensure!(
            prompt["title"]
                .as_str()
                .is_some_and(|s| !s.trim().is_empty() && s.len() <= 240),
            "Prompt title needs 1–240 bytes"
        );
        let fields = prompt["fields"]
            .as_object()
            .context("Invalid parameter fields")?;
        ensure!(fields.len() <= 64, "At most 64 parameter fields");
        for (name, field) in fields {
            ensure!(identifier(name), "Invalid parameter name");
            ensure!(
                field["title"].as_str().is_some_and(|s| s.len() <= 120),
                "Parameter label too long"
            );
            ensure!(
                matches!(
                    field["type"].as_str(),
                    Some("string" | "integer" | "number" | "boolean" | "null" | "json")
                ),
                "Invalid parameter type"
            );
            ensure!(
                field.get("allowNull").is_none_or(Value::is_boolean),
                "Optional null setting must be boolean"
            );
            for bound in ["min", "max"] {
                if let Some(v) = field.get(bound) {
                    let v = v.as_str().context("Numeric bounds must be text")?;
                    if field["type"] == "integer" {
                        v.parse::<i64>()?;
                    } else {
                        ensure!(v.parse::<f64>()?.is_finite(), "Invalid numeric bound");
                    }
                }
            }
            for bound in ["minLength", "maxLength"] {
                if let Some(v) = field.get(bound) {
                    ensure!(
                        v.as_u64().is_some_and(|n| n <= 16384),
                        "Length bounds must be between 0 and 16384"
                    );
                }
            }
            if let (Some(a), Some(b)) = (field["minLength"].as_u64(), field["maxLength"].as_u64()) {
                ensure!(a <= b, "Minimum length exceeds maximum");
            }
            check_bounds(field, None)?;
        }
    }
    Ok(())
}
fn check_bounds(spec: &Value, value: Option<&str>) -> Result<()> {
    let integer = spec["type"] == "integer";
    if integer {
        let min = spec["min"].as_str().map(str::parse::<i64>).transpose()?;
        let max = spec["max"].as_str().map(str::parse::<i64>).transpose()?;
        ensure!(
            min.zip(max).is_none_or(|(a, b)| a <= b),
            "Minimum exceeds maximum"
        );
        if let Some(v) = value {
            let n = v.parse::<i64>()?;
            ensure!(
                min.is_none_or(|a| n >= a) && max.is_none_or(|b| n <= b),
                "Integer parameter outside bounds"
            );
        }
    } else if spec["type"] == "number" {
        let min = spec["min"].as_str().map(str::parse::<f64>).transpose()?;
        let max = spec["max"].as_str().map(str::parse::<f64>).transpose()?;
        ensure!(
            min.zip(max).is_none_or(|(a, b)| a <= b),
            "Minimum exceeds maximum"
        );
        if let Some(v) = value {
            let n = v.parse::<f64>()?;
            ensure!(
                n.is_finite() && min.is_none_or(|a| n >= a) && max.is_none_or(|b| n <= b),
                "Numeric parameter outside bounds"
            );
        }
    }
    Ok(())
}
/// The backend revalidates saved-query form constraints and binds exact clicked-node keys.
pub fn prepare_saved(source: &Source, id: &str, request: &mut Value) -> Result<()> {
    let saved = source
        .workspace
        .saved_queries
        .iter()
        .find(|q| q.id == id)
        .context("Saved query changed or was removed")?;
    validate_saved(saved)?;
    let mut params: BTreeMap<String, QueryParameter> =
        serde_json::from_value(request["parameters"].clone())?;
    if let Some(entity) = request["contextEntityId"].as_str() {
        let label = saved.node_type.as_ref().context("This query is global")?;
        let node = source
            .mapping
            .as_ref()
            .and_then(|m| m.nodes.iter().find(|n| &n.label == label))
            .context("Node type no longer exists")?;
        let field = source
            .tables
            .iter()
            .find(|t| t.name == node.table)
            .and_then(|t| t.fields.iter().find(|f| f.name == node.key))
            .context("Node key missing")?;
        params.insert(
            "nodeKey".into(),
            expand::anchor_parameter(source, label, entity, &field.data_type)?,
        );
    }
    if let Some(prompt) = &saved.prompt {
        for (name, spec) in prompt["fields"].as_object().context("Invalid form")? {
            let p = params.get(name).with_context(|| format!("Enter {name}"))?;
            if p.kind == "null" && p.value.is_empty() && spec["allowNull"] == true {
                continue;
            }
            ensure!(
                Some(p.kind.as_str()) == spec["type"].as_str(),
                "Parameter type changed"
            );
            if p.kind == "string" {
                let len = p.value.chars().count() as u64;
                ensure!(
                    spec["minLength"].as_u64().is_none_or(|n| len >= n)
                        && spec["maxLength"].as_u64().is_none_or(|n| len <= n),
                    "String parameter outside length limits"
                );
            }
            check_bounds(spec, Some(&p.value))?;
        }
    }
    query::typed_parameters(&params)?;
    request["query"] = json!(saved.query);
    request["language"] = json!(saved.language);
    request["parameters"] = json!(params);
    Ok(())
}
/// Generated neighbor reads and visual projections use the same isolated read-only query worker.
pub fn compile(source: &Source, request: &Value) -> Result<Value> {
    let label = request["label"].as_str().context("Choose a node type")?;
    ensure!(identifier(label), "Invalid node type");
    let mapping = source.mapping.as_ref().context("Graph mapping missing")?;
    let node = mapping
        .nodes
        .iter()
        .find(|n| n.label == label)
        .context("Unknown node type")?;
    ensure!(identifier(&node.key), "Unsupported key identifier");
    let field = source
        .tables
        .iter()
        .find(|t| t.name == node.table)
        .and_then(|t| t.fields.iter().find(|f| f.name == node.key))
        .context("Missing stable key")?;
    if request["op"] == "neighbor-compile" {
        let entity = request["entityId"].as_str().context("Choose a node")?;
        let parameter = expand::anchor_parameter(source, label, entity, &field.data_type)?;
        return Ok(
            json!({"query":format!("MATCH (a:{label})-[r]-(b) WHERE a.{} = $anchor RETURN a,r,b LIMIT 100",node.key),"parameters":{"anchor":parameter}}),
        );
    }
    let expr = request["expression"]
        .as_str()
        .context("Enter an expression")?;
    expression(expr)?;
    let ids = request["entityIds"]
        .as_array()
        .context("Choose loaded nodes")?;
    ensure!(
        !ids.is_empty() && ids.len() <= 60,
        "Project at most 60 loaded nodes per batch"
    );
    let mut params = BTreeMap::new();
    let mut names = vec![];
    for (i, id) in ids.iter().enumerate() {
        let name = format!("key{i}");
        params.insert(
            name.clone(),
            expand::anchor_parameter(
                source,
                label,
                id.as_str().context("Invalid node ID")?,
                &field.data_type,
            )?,
        );
        names.push(format!("${name}"));
    }
    Ok(
        json!({"query":format!("MATCH (n:{label}) WHERE n.{} IN [{}] RETURN n.{} AS key, ({expr}) AS value LIMIT 60",node.key,names.join(","),node.key),"parameters":params}),
    )
}
/// Virtual names must not shadow physical columns, including stable keys.
pub fn validate_source(workspace: &Workspace, source: &Source) -> Result<()> {
    if let Some(visual) = &workspace.visual {
        validate(visual)?;
        for item in visual["properties"]
            .as_array()
            .context("Invalid virtual properties")?
        {
            let node = source
                .mapping
                .as_ref()
                .and_then(|m| {
                    m.nodes
                        .iter()
                        .find(|n| Some(n.label.as_str()) == item["label"].as_str())
                })
                .context("Virtual property refers to a missing node type")?;
            ensure!(
                !source
                    .tables
                    .iter()
                    .find(|t| t.name == node.table)
                    .is_some_and(|t| t
                        .fields
                        .iter()
                        .any(|f| Some(f.name.as_str()) == item["name"].as_str())),
                "Virtual properties cannot replace physical columns"
            );
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scalar_rules_and_bounds_fail_closed() {
        assert!(expression("CASE WHEN n.age < 30 THEN 'Young' ELSE 'Older' END").is_ok());
        assert!(expression("n.name) AS value MATCH (m) RETURN (m").is_err());
        assert!(check_bounds(
            &json!({"type":"integer","min":"9007199254740993"}),
            Some("9007199254740992")
        )
        .is_err());
        assert!(check_bounds(
            &json!({"type":"integer","min":"9007199254740993"}),
            Some("9007199254740993")
        )
        .is_ok());
    }
}
