//! Queries execute in a disposable process so cancel/timeout releases engine memory.
use crate::{model::*, source, values};
use anyhow::{bail, ensure, Context, Result};
use arrow::datatypes::DataType;
use futures::TryStreamExt;
use lance_csr::{
    ast::{GraphPattern, ReadingClause, ValueExpression},
    parser::parse_cypher_query,
    CypherEngine, EngineSource, GraphConfig,
};
use serde_json::Value;
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    time::Instant,
};

pub const RESULT_BYTES: usize = 10 * 1024 * 1024;

/// Convert typed wire values inside Rust so exact 64-bit integers never pass through JavaScript numbers.
pub fn typed_parameters(
    values: &BTreeMap<String, QueryParameter>,
) -> Result<HashMap<String, Value>> {
    ensure!(
        values.len() <= 64,
        "At most 64 query parameters are supported"
    );
    let mut names = HashSet::new();
    values
        .iter()
        .map(|(name, parameter)| {
            ensure!(
                names.insert(name.to_lowercase()),
                "Parameter names cannot differ only by case"
            );
            ensure!(
                !name.is_empty()
                    && name.len() <= 80
                    && name.chars().enumerate().all(|(i, c)| c == '_'
                        || c.is_ascii_alphabetic()
                        || (i > 0 && c.is_ascii_digit())),
                "Invalid query parameter name"
            );
            ensure!(
                parameter.value.len() <= 16_384,
                "Query parameter value exceeds 16 KiB"
            );
            let value = match parameter.kind.as_str() {
                "integer" => Value::from(
                    parameter
                        .value
                        .parse::<i64>()
                        .context("Invalid signed 64-bit integer parameter")?,
                ),
                "number" => Value::from(
                    parameter
                        .value
                        .parse::<f64>()
                        .ok()
                        .filter(|n| n.is_finite())
                        .context("Invalid numeric parameter")?,
                ),
                "string" => Value::from(parameter.value.clone()),
                "json" => json_parameter(&parameter.value)?,
                "boolean" if parameter.value == "true" => Value::Bool(true),
                "boolean" if parameter.value == "false" => Value::Bool(false),
                "null" if parameter.value.is_empty() => Value::Null,
                _ => bail!("Invalid query parameter type or value"),
            };
            Ok((name.to_lowercase(), value))
        })
        .collect()
}

/// Parse container values in Rust so integer identifiers never round through JavaScript.
pub fn json_parameter(text: &str) -> Result<Value> {
    let value: Value = serde_json::from_str(text).context("Enter a JSON list or object")?;
    ensure!(
        value.is_array() || value.is_object(),
        "JSON parameters must be a list or object"
    );
    fn check(value: &Value, depth: usize, remaining: &mut usize) -> Result<()> {
        ensure!(
            depth <= 32 && *remaining > 0,
            "JSON parameter exceeds 32 levels or 1024 values"
        );
        *remaining -= 1;
        match value {
            Value::Number(n) => ensure!(
                n.as_i64().is_some() || (n.is_f64() && n.as_f64().is_some_and(f64::is_finite)),
                "JSON integers must fit signed 64 bits; numbers must be finite"
            ),
            Value::Array(items) => {
                for item in items {
                    check(item, depth + 1, remaining)?;
                }
            }
            Value::Object(items) => {
                for item in items.values() {
                    check(item, depth + 1, remaining)?;
                }
            }
            _ => {}
        }
        Ok(())
    }
    check(&value, 0, &mut 1024)?;
    Ok(value)
}

/// Parse the complete statement before executing the engine's read-only language.
pub async fn execute(input: QueryInput) -> Result<QueryResult> {
    ensure!(
        (1..=5000).contains(&input.node_limit),
        "Graph node limit must be between 1 and 5000"
    );
    ensure!(input.query.len() <= 16_384, "Query text exceeds 16 KiB");
    let ast = parse_cypher_query(&input.query)?;
    validate_query_shape(&ast)?;
    let started = Instant::now();
    let snapshot = source::snapshot(&input.source).await?;
    let mapping = input
        .source
        .mapping
        .as_ref()
        .context("Graph mapping missing")?;
    let mut config = GraphConfig::builder();
    let mut sources = HashMap::new();
    for n in &mapping.nodes {
        let batch = &snapshot.batches[&n.table];
        let props = batch
            .schema()
            .fields()
            .iter()
            .filter(|f| f.name() != &n.key)
            .map(|f| f.name().clone())
            .collect();
        config = config.with_node_mapping(
            lance_csr::NodeMapping::new(&n.label, &n.key).with_properties(props),
        );
        sources.insert(n.label.to_lowercase(), EngineSource::Arrow(batch.clone()));
    }
    for e in &mapping.edges {
        let batch = &snapshot.batches[&e.table];
        config = config.with_relationship_mapping(
            lance_csr::RelationshipMapping::new(&e.label, &e.source, &e.target)
                .with_endpoints(&e.source_type, &e.target_type)
                .with_properties(
                    batch
                        .schema()
                        .fields()
                        .iter()
                        .map(|f| f.name().clone())
                        .collect(),
                ),
        );
        sources.insert(e.label.to_lowercase(), EngineSource::Arrow(batch.clone()));
    }
    // Source snapshots are capped before engine construction; no persistent CSR is created.
    let engine = CypherEngine::new(config.build()?, sources, false).await?;
    let mut stream = engine
        .execute_stream(&input.query, typed_parameters(&input.parameters)?)
        .await?;
    let schema = stream.schema();
    let mut rows = vec![];
    let mut truncated = false;
    let mut bytes = 0;
    let mut node_ids = HashSet::new();
    let mut edge_ids = HashSet::new();
    'batches: while let Some(batch) = stream.try_next().await? {
        for mut row in values::rows(&batch) {
            let size = serde_json::to_vec(&row)?.len();
            if rows.len() >= 5000 || bytes + size > RESULT_BYTES / 2 {
                truncated = true;
                break 'batches;
            }
            for f in schema.fields() {
                collect_entities(
                    f.data_type(),
                    row.get(f.name()).unwrap_or(&Value::Null),
                    &input.source,
                    &mut node_ids,
                    &mut edge_ids,
                );
            }
            bytes += size;
            for field in schema.fields() {
                if let Some(value) = row.get_mut(field.name()) {
                    *value = public_value(field.data_type(), value);
                }
            }
            rows.push(row);
        }
    }
    // Provenance comes from parsed bindings, including WITH aliases, not column-name guesses.
    if ast.union_branches.is_empty() {
        let mut bindings = HashMap::new();
        bind_reading(&ast.reading_clauses, mapping, &mut bindings);
        if let Some(with) = &ast.with_clause {
            project_with(with, &mut bindings);
        }
        bind_reading(&ast.post_with_reading_clauses, mapping, &mut bindings);
        for stage in &ast.further_with_stages {
            project_with(&stage.with_clause, &mut bindings);
            bind_reading(&stage.reading_clauses, mapping, &mut bindings);
        }
        for item in &ast.return_clause.items {
            if let ValueExpression::Variable(variable) = &item.expression {
                if let Some(binding) = bindings.get(&variable.to_lowercase()) {
                    let name = item.alias.as_ref().unwrap_or(variable).to_lowercase();
                    let separator = if binding.node { "." } else { "__" };
                    let column = format!("{name}{separator}{}", binding.key.to_lowercase());
                    for row in &rows {
                        if let Some(key) = row.get(&column).filter(|key| !key.is_null()) {
                            let id = entity_id(&input.source.source_id, &binding.label, key);
                            if binding.node {
                                node_ids.insert(id);
                            } else {
                                edge_ids.insert(id);
                            }
                        }
                    }
                }
            }
        }
    }
    let mut graph = Graph::default();
    for e in &snapshot.graph.edges {
        if edge_ids.contains(&e.id) {
            if graph.edges.len() >= input.node_limit * 2 {
                graph.truncated = true;
                break;
            }
            node_ids.insert(e.source.clone().unwrap());
            node_ids.insert(e.target.clone().unwrap());
            graph.edges.push(e.clone());
        }
    }
    for n in &snapshot.graph.nodes {
        if node_ids.contains(&n.id) {
            if graph.nodes.len() >= input.node_limit {
                graph.truncated = true;
                break;
            }
            graph.nodes.push(n.clone());
        }
    }
    let visible: HashSet<_> = graph.nodes.iter().map(|n| n.id.clone()).collect();
    let edge_count = graph.edges.len();
    graph.edges.retain(|e| {
        visible.contains(e.source.as_ref().unwrap()) && visible.contains(e.target.as_ref().unwrap())
    });
    graph.truncated |= edge_count != graph.edges.len();
    let total_rows = rows.len();
    let result = QueryResult {
        request_id: input.request_id,
        fields: schema
            .fields()
            .iter()
            .map(|f| {
                let mut field = values::field(f);
                if let Some(kind) = graph_value_kind(f.data_type()) {
                    field.data_type = kind.into();
                    field.children.clear();
                }
                field
            })
            .collect(),
        rows,
        graph,
        truncated,
        elapsed_ms: started.elapsed().as_millis(),
        total_rows,
    };
    ensure!(
        serde_json::to_vec(&result)?.len() <= RESULT_BYTES,
        "Result properties exceed the 10 MiB response budget; return fewer columns or rows"
    );
    Ok(result)
}

fn graph_value_kind(kind: &DataType) -> Option<&str> {
    if let DataType::Struct(fields) = kind {
        if let Some(kind) = fields
            .first()
            .and_then(|f| f.metadata().get("lance_csr.entity"))
        {
            return Some(if kind == "node" {
                "Node"
            } else {
                "Relationship"
            });
        }
        if fields.iter().any(|f|f.name()=="node_records"&&matches!(f.data_type(),DataType::List(inner) if graph_value_kind(inner.data_type())==Some("Node"))){return Some("Path");}
    }
    None
}

/// Engine metadata stays behind the provider boundary; result records expose graph concepts.
fn public_value(kind: &DataType, value: &Value) -> Value {
    if value.is_null() {
        return Value::Null;
    }
    match kind {
        DataType::Struct(fields) => match graph_value_kind(kind) {
            Some("Node" | "Relationship") => {
                let mut result = serde_json::json!({"type":value["__lance_csr_identity"]["label"],"properties":value["__lance_csr_properties"]});
                if graph_value_kind(kind) == Some("Relationship") {
                    for (public, internal) in [
                        ("source", "__lance_csr_start"),
                        ("target", "__lance_csr_end"),
                    ] {
                        if let Some(field) = fields.iter().find(|f| f.name() == internal) {
                            result[public] = public_value(field.data_type(), &value[internal]);
                        }
                    }
                }
                result
            }
            Some("Path") => {
                let mut result = serde_json::json!({"length":value["length"]});
                for (public, internal) in [
                    ("nodes", "node_records"),
                    ("relationships", "relationships"),
                ] {
                    if let Some(field) = fields.iter().find(|f| f.name() == internal) {
                        result[public] = public_value(field.data_type(), &value[internal]);
                    }
                }
                result
            }
            _ => fields
                .iter()
                .map(|f| {
                    (
                        f.name().clone(),
                        public_value(f.data_type(), &value[f.name()]),
                    )
                })
                .collect(),
        },
        DataType::List(inner) | DataType::LargeList(inner) | DataType::FixedSizeList(inner, _) => {
            Value::Array(
                value
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|v| public_value(inner.data_type(), v))
                    .collect(),
            )
        }
        _ => value.clone(),
    }
}

fn validate_query_shape(query: &lance_csr::ast::CypherQuery) -> Result<()> {
    let clauses: Vec<_> = query
        .reading_clauses
        .iter()
        .chain(&query.post_with_reading_clauses)
        .chain(
            query
                .further_with_stages
                .iter()
                .flat_map(|s| &s.reading_clauses),
        )
        .collect();
    // shortcut: multiple UNWIND clauses can panic in the pinned engine; enable after its upstream regression is fixed.
    ensure!(clauses.iter().filter(|c|matches!(c,ReadingClause::Unwind(_))).count()<=1,"Multiple UNWIND clauses are unavailable in this engine revision. Use one UNWIND or separate queries.");
    for clause in clauses {
        if let ReadingClause::Call(inner) = clause {
            validate_query_shape(inner)?;
        }
    }
    for branch in &query.union_branches {
        validate_query_shape(&branch.query)?;
    }
    Ok(())
}

#[derive(Clone)]
struct Binding {
    label: String,
    key: String,
    node: bool,
}

fn bind_node(
    node: &lance_csr::ast::NodePattern,
    inferred: Option<&str>,
    mapping: &Mapping,
    bindings: &mut HashMap<String, Binding>,
) {
    let label = node.labels.first().map(String::as_str).or(inferred);
    if node.labels.len() > 1 {
        return;
    }
    if let (Some(variable), Some(label)) = (&node.variable, label) {
        if let Some(n) = mapping
            .nodes
            .iter()
            .find(|n| n.label.eq_ignore_ascii_case(label))
        {
            bindings.insert(
                variable.to_lowercase(),
                Binding {
                    label: n.label.clone(),
                    key: n.key.clone(),
                    node: true,
                },
            );
        }
    }
}

fn bind_reading(
    clauses: &[ReadingClause],
    mapping: &Mapping,
    bindings: &mut HashMap<String, Binding>,
) {
    use lance_csr::ast::RelationshipDirection;
    for clause in clauses {
        if let ReadingClause::Match(matched) = clause {
            for pattern in &matched.patterns {
                match pattern {
                    GraphPattern::Node(node) => bind_node(node, None, mapping, bindings),
                    GraphPattern::Path(path) => {
                        bind_node(&path.start_node, None, mapping, bindings);
                        for (index, segment) in path.segments.iter().enumerate() {
                            let relationship = &segment.relationship;
                            let edge = relationship
                                .types
                                .first()
                                .filter(|_| relationship.types.len() == 1)
                                .and_then(|label| {
                                    mapping
                                        .edges
                                        .iter()
                                        .find(|e| e.label.eq_ignore_ascii_case(label))
                                });
                            let endpoints = edge.and_then(|e| match relationship.direction {
                                RelationshipDirection::Outgoing => {
                                    Some((e.source_type.as_str(), e.target_type.as_str()))
                                }
                                RelationshipDirection::Incoming => {
                                    Some((e.target_type.as_str(), e.source_type.as_str()))
                                }
                                RelationshipDirection::Undirected
                                    if e.source_type == e.target_type =>
                                {
                                    Some((e.source_type.as_str(), e.target_type.as_str()))
                                }
                                _ => None,
                            });
                            if index == 0 {
                                bind_node(
                                    &path.start_node,
                                    endpoints.map(|e| e.0),
                                    mapping,
                                    bindings,
                                );
                            }
                            bind_node(&segment.end_node, endpoints.map(|e| e.1), mapping, bindings);
                            if relationship.length.is_none() {
                                if let (Some(variable), Some(edge)) = (&relationship.variable, edge)
                                {
                                    bindings.insert(
                                        variable.to_lowercase(),
                                        Binding {
                                            label: edge.label.clone(),
                                            key: edge.key.clone(),
                                            node: false,
                                        },
                                    );
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

fn project_with(clause: &lance_csr::ast::WithClause, bindings: &mut HashMap<String, Binding>) {
    *bindings = clause
        .items
        .iter()
        .filter_map(|item| {
            if let ValueExpression::Variable(name) = &item.expression {
                bindings
                    .get(&name.to_lowercase())
                    .cloned()
                    .map(|binding| (item.alias.as_ref().unwrap_or(name).to_lowercase(), binding))
            } else {
                None
            }
        })
        .collect();
}

fn collect_entities(
    kind: &DataType,
    value: &Value,
    source: &Source,
    nodes: &mut HashSet<String>,
    edges: &mut HashSet<String>,
) {
    match kind {
        DataType::Struct(fields) => {
            if let Some(entity_kind) = fields
                .first()
                .and_then(|f| f.metadata().get("lance_csr.entity"))
            {
                let label = value
                    .get("__lance_csr_identity")
                    .and_then(|v| v.get("label"))
                    .and_then(Value::as_str);
                let props = value.get("__lance_csr_properties");
                if let (Some(label), Some(props), Some(mapping)) = (label, props, &source.mapping) {
                    if entity_kind == "node" {
                        if let Some(n) = mapping
                            .nodes
                            .iter()
                            .find(|n| n.label.eq_ignore_ascii_case(label))
                        {
                            if let Some(key) = property(props, &n.key) {
                                nodes.insert(entity_id(&source.source_id, label, key));
                            }
                        }
                    }
                    if entity_kind == "relationship" {
                        if let Some(e) = mapping
                            .edges
                            .iter()
                            .find(|e| e.label.eq_ignore_ascii_case(label))
                        {
                            if let Some(key) = property(props, &e.key) {
                                edges.insert(entity_id(&source.source_id, label, key));
                            }
                        }
                    }
                }
            }
            for f in fields {
                collect_entities(
                    f.data_type(),
                    value.get(f.name()).unwrap_or(&Value::Null),
                    source,
                    nodes,
                    edges,
                );
            }
        }
        DataType::List(f) | DataType::LargeList(f) | DataType::FixedSizeList(f, _) => {
            if let Some(values) = value.as_array() {
                for v in values {
                    collect_entities(f.data_type(), v, source, nodes, edges);
                }
            }
        }
        _ => {}
    }
}

fn property<'a>(properties: &'a Value, key: &str) -> Option<&'a Value> {
    properties
        .as_object()?
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case(key))
        .map(|(_, value)| value)
}

/// Worker protocol writes exactly one JSON envelope to stdout.
pub async fn worker_main() -> Result<()> {
    use std::io::{Read, Write};
    let mut text = String::new();
    std::io::stdin()
        .take(1024 * 1024)
        .read_to_string(&mut text)?;
    let result = match serde_json::from_str::<QueryInput>(&text) {
        Ok(input) => execute(input).await,
        Err(e) => Err(e.into()),
    };
    let envelope = match result {
        Ok(result) => serde_json::json!({"ok":result}),
        Err(e) => serde_json::json!({"error":format!("{e:#}")}),
    };
    std::io::stdout().write_all(&serde_json::to_vec(&envelope)?)?;
    Ok(())
}
