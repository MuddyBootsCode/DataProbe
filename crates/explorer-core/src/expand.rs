//! Compile schema-guided, read-only graph patterns with bound values.
use crate::{model::*, query};
use anyhow::{bail, ensure, Context, Result};
use std::collections::{BTreeMap, HashMap, HashSet};

fn identifier(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 80
        && value.chars().enumerate().all(|(index, c)| {
            c == '_' || c.is_ascii_alphabetic() || (index > 0 && c.is_ascii_digit())
        })
}

fn field<'a>(source: &'a Source, table: &str, property: &str) -> Result<&'a Field> {
    ensure!(
        identifier(property),
        "This property cannot be used in Cypher filters"
    );
    source
        .tables
        .iter()
        .find(|t| t.name == table)
        .and_then(|t| t.fields.iter().find(|f| f.name == property))
        .context("Unknown filter property")
}

fn check_value(data_type: &str, parameter: &QueryParameter) -> Result<()> {
    let numeric = data_type.starts_with("Int") || data_type.starts_with("UInt");
    let float = data_type.starts_with("Float");
    let valid = match parameter.kind.as_str() {
        "integer" => numeric,
        "number" => float,
        "string" => data_type.contains("Utf8"),
        "boolean" => data_type == "Boolean",
        _ => false,
    };
    ensure!(valid, "Filter value does not match the property type");
    Ok(())
}

pub(crate) fn anchor_parameter(
    source: &Source,
    label: &str,
    entity_id: &str,
    data_type: &str,
) -> Result<QueryParameter> {
    let (source_id, entity_label, key): (String, String, serde_json::Value) =
        serde_json::from_str(entity_id).context("Invalid selected entity ID")?;
    ensure!(
        source_id == source.source_id && entity_label == label.to_lowercase(),
        "Selected entity belongs to another source or type"
    );
    let parameter = if data_type.contains("Utf8") {
        QueryParameter {
            kind: "string".into(),
            value: key
                .as_str()
                .context("Selected entity key is not text")?
                .into(),
        }
    } else if data_type.starts_with("Int") || data_type.starts_with("UInt") {
        QueryParameter {
            kind: "integer".into(),
            value: key
                .as_str()
                .map(str::to_owned)
                .unwrap_or_else(|| key.to_string())
                .parse::<i64>()
                .context("Selected entity key is not a signed integer")?
                .to_string(),
        }
    } else {
        bail!("Selected entity key type cannot be anchored by this query engine")
    };
    Ok(parameter)
}

/// Validate every pattern element against the active mapping before generating Cypher.
pub fn compile(source: &Source, pattern: ExpansionPattern) -> Result<CompiledExpansion> {
    let mapping = source
        .mapping
        .as_ref()
        .context("Open a graph mapping first")?;
    ensure!(
        (1..=5000).contains(&pattern.limit),
        "Expansion result limit must be between 1 and 5000"
    );
    ensure!(
        !pattern.nodes.is_empty() && pattern.nodes.len() <= 64,
        "Select 1–64 pattern nodes"
    );
    ensure!(
        pattern.edges.len() < 64,
        "Pattern has too many relationships"
    );
    let mut nodes = HashMap::new();
    for (index, node) in pattern.nodes.iter().enumerate() {
        ensure!(
            identifier(&node.id) && nodes.insert(node.id.as_str(), index).is_none(),
            "Pattern node IDs must be unique identifiers"
        );
        ensure!(
            mapping.nodes.iter().any(|m| m.label == node.label),
            "Unknown node type in expansion"
        );
    }
    let mut edges = HashMap::new();
    let mut clauses = Vec::new();
    let mut segments = Vec::new();
    for (index, edge) in pattern.edges.iter().enumerate() {
        ensure!(
            identifier(&edge.id) && edges.insert(edge.id.as_str(), index).is_none(),
            "Pattern relationship IDs must be unique identifiers"
        );
        let from = *nodes
            .get(edge.from.as_str())
            .context("Unknown relationship start node")?;
        let to = *nodes
            .get(edge.to.as_str())
            .context("Unknown relationship end node")?;
        let mapping_edge = mapping
            .edges
            .iter()
            .find(|m| m.label == edge.label)
            .context("Unknown relationship type in expansion")?;
        let source_type = &pattern.nodes[from].label;
        let target_type = &pattern.nodes[to].label;
        let forward =
            mapping_edge.source_type == *source_type && mapping_edge.target_type == *target_type;
        let backward =
            mapping_edge.target_type == *source_type && mapping_edge.source_type == *target_type;
        let connector = match edge.direction.as_str() {
            "out" if forward => "->",
            "in" if backward => "-",
            "any" if forward || backward => "-",
            _ => bail!("Relationship direction is incompatible with the schema"),
        };
        let left = if edge.direction == "in" { "<-" } else { "-" };
        let segment = format!(
            "{left}[r{index}:{}]{connector}(n{to}:{target_type})",
            edge.label
        );
        clauses.push(format!("(n{from}:{source_type}){segment}"));
        segments.push(segment);
    }
    if !pattern.edges.is_empty() {
        let mut connected = HashSet::from([0_usize]);
        loop {
            let before = connected.len();
            for edge in &pattern.edges {
                let from = nodes[edge.from.as_str()];
                let to = nodes[edge.to.as_str()];
                if connected.contains(&from) || connected.contains(&to) {
                    connected.insert(from);
                    connected.insert(to);
                }
            }
            if connected.len() == before {
                break;
            }
        }
        ensure!(
            connected.len() == pattern.nodes.len(),
            "Expansion pattern must be connected"
        );
    } else {
        ensure!(
            pattern.nodes.len() == 1,
            "Expansion pattern must be connected"
        );
        clauses.push(format!("(n0:{})", pattern.nodes[0].label));
    }
    let mut path = format!("(n0:{})", pattern.nodes[0].label);
    let mut current = pattern.nodes[0].id.as_str();
    let mut hops = 0;
    while let Some((index, edge)) = pattern
        .edges
        .iter()
        .enumerate()
        .find(|(_, edge)| edge.from == current)
    {
        path.push_str(&segments[index]);
        current = &edge.to;
        hops += 1;
        if hops >= pattern.edges.len() {
            break;
        }
    }
    let linear = !pattern.edges.is_empty()
        && pattern.nodes.len() == pattern.edges.len() + 1
        && hops == pattern.edges.len();
    if linear {
        clauses = vec![path];
    }

    let mut parameters = BTreeMap::new();
    let mut conditions = Vec::new();
    for (index, node) in pattern.nodes.iter().enumerate() {
        if let Some(entity_id) = &node.entity_id {
            let mapping_node = mapping
                .nodes
                .iter()
                .find(|m| m.label == node.label)
                .unwrap();
            let key_field = field(source, &mapping_node.table, &mapping_node.key)?;
            let name = format!("anchor_n{index}");
            parameters.insert(
                name.clone(),
                anchor_parameter(source, &node.label, entity_id, &key_field.data_type)?,
            );
            conditions.push(format!("n{index}.{} = ${name}", mapping_node.key));
        }
    }
    for (index, edge) in pattern.edges.iter().enumerate() {
        if let Some(entity_id) = &edge.entity_id {
            let mapping_edge = mapping
                .edges
                .iter()
                .find(|m| m.label == edge.label)
                .unwrap();
            let columns: Vec<(&str, String)> = if let Some(key) = &mapping_edge.key {
                vec![(key, entity_id.clone())]
            } else {
                let (namespace, label, pair): (String, String, serde_json::Value) =
                    serde_json::from_str(entity_id)?;
                ensure!(
                    namespace == source.source_id && label == edge.label.to_lowercase(),
                    "Selected relationship belongs to another source or type"
                );
                let pair = pair
                    .as_array()
                    .filter(|p| p.len() == 2)
                    .context("Invalid relationship endpoints")?;
                vec![
                    (
                        &mapping_edge.source,
                        serde_json::to_string(&(
                            namespace.clone(),
                            label.clone(),
                            pair[0].clone(),
                        ))?,
                    ),
                    (
                        &mapping_edge.target,
                        serde_json::to_string(&(namespace, label, pair[1].clone()))?,
                    ),
                ]
            };
            for (endpoint, (column, id)) in columns.iter().enumerate() {
                let key_field = field(source, &mapping_edge.table, column)?;
                let name = format!("anchor_r{index}_{endpoint}");
                parameters.insert(
                    name.clone(),
                    anchor_parameter(source, &edge.label, id, &key_field.data_type)?,
                );
                conditions.push(format!(
                    "r{index}.`{}` = ${name}",
                    column.replace('`', "``")
                ));
            }
        }
    }
    for (index, filter) in pattern.filters.iter().enumerate() {
        let (variable, table) = if let Some(&n) = nodes.get(filter.target_id.as_str()) {
            let mapping_node = mapping
                .nodes
                .iter()
                .find(|m| m.label == pattern.nodes[n].label)
                .unwrap();
            (format!("n{n}"), &mapping_node.table)
        } else if let Some(&e) = edges.get(filter.target_id.as_str()) {
            let mapping_edge = mapping
                .edges
                .iter()
                .find(|m| m.label == pattern.edges[e].label)
                .unwrap();
            (format!("r{e}"), &mapping_edge.table)
        } else {
            bail!("Unknown filter target");
        };
        let field = field(source, table, &filter.property)?;
        let reference = format!("{variable}.{}", filter.property);
        match filter.operator.as_str() {
            "isNull" | "isNotNull" => {
                ensure!(filter.value.is_none(), "Null checks do not take a value");
                conditions.push(format!(
                    "{reference} IS {}NULL",
                    if filter.operator == "isNull" {
                        ""
                    } else {
                        "NOT "
                    }
                ));
            }
            operator => {
                let value = filter.value.as_ref().context("Filter value is required")?;
                check_value(&field.data_type, value)?;
                if matches!(operator, "gt" | "gte" | "lt" | "lte") {
                    ensure!(
                        field.data_type.starts_with("Int")
                            || field.data_type.starts_with("UInt")
                            || field.data_type.starts_with("Float"),
                        "Comparison requires a numeric property"
                    );
                }
                if matches!(operator, "startsWith" | "endsWith" | "contains") {
                    ensure!(
                        value.kind == "string",
                        "Text matching requires a string property"
                    );
                }
                let symbol = match operator {
                    "eq" => "=",
                    "ne" => "<>",
                    "gt" => ">",
                    "gte" => ">=",
                    "lt" => "<",
                    "lte" => "<=",
                    "startsWith" => "startsWith",
                    "endsWith" => "endsWith",
                    "contains" => "contains",
                    _ => bail!("Unsupported filter operator"),
                };
                let name = format!("filter_{index}");
                parameters.insert(name.clone(), value.clone());
                conditions.push(match symbol {
                    "startsWith" => format!("{reference} STARTS WITH ${name}"),
                    "endsWith" => format!("{reference} ENDS WITH ${name}"),
                    "contains" => format!("{reference} CONTAINS ${name}"),
                    _ => format!("{reference} {symbol} ${name}"),
                });
            }
        }
    }
    query::typed_parameters(&parameters)?;
    let projection = (0..pattern.nodes.len())
        .map(|index| format!("n{index}"))
        .chain((0..pattern.edges.len()).map(|index| format!("r{index}")))
        .collect::<Vec<_>>()
        .join(", ");
    let mut text = format!("MATCH {}", clauses.join(", "));
    if !conditions.is_empty() {
        text.push_str(&format!("\nWHERE {}", conditions.join(" AND ")));
    }
    text.push_str(&format!("\nRETURN {projection}\nLIMIT {}", pattern.limit));
    ensure!(text.len() <= 16_384, "Generated query exceeds 16 KiB");
    Ok(CompiledExpansion {
        query: text,
        parameters,
    })
}
