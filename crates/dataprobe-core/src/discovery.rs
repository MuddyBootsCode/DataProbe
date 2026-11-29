//! Suggested graph roles and validation receipts over immutable Lance snapshots.
use crate::{model::*, query, source, values};
use anyhow::{ensure, Context, Result};
use futures::TryStreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AcceptedReview {
    pub inventory: BTreeMap<String, String>,
    pub checks: BTreeMap<String, String>,
    pub excluded: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<query::DataFinding>,
}

pub fn supported(field: &Field) -> bool {
    field.children.is_empty()
        && matches!(
            field.data_type.as_str(),
            "Int8"
                | "Int16"
                | "Int32"
                | "Int64"
                | "UInt8"
                | "UInt16"
                | "UInt32"
                | "UInt64"
                | "Utf8"
                | "LargeUtf8"
                | "Utf8View"
        )
}

pub async fn inventory(tables: &[Table]) -> Result<BTreeMap<String, String>> {
    let mut result = BTreeMap::new();
    for table in tables {
        let dataset =
            lance_csr::open_lance_dataset(&table.path, Some(table.version), &Default::default())
                .await?;
        let mut hash = Sha256::new();
        let store = dataset.object_store(None).await?;
        let reader = store.open(&dataset.manifest_location().path).await?;
        hash.update(reader.get_all().await?);
        hash.update(serde_json::to_vec(&table.fields)?);
        hash.update(table.version.to_le_bytes());
        result.insert(table.name.clone(), format!("{:x}", hash.finalize()));
    }
    Ok(result)
}

pub fn checks(
    mapping: &Mapping,
    inventory: &BTreeMap<String, String>,
) -> Result<BTreeMap<String, String>> {
    let mut result = BTreeMap::new();
    let stamp = |table: &str| {
        inventory
            .get(table)
            .with_context(|| format!("Mapped table {table} is missing"))
    };
    for (table, key) in mapping.nodes.iter().map(|n| (&n.table, &n.key)).chain(
        mapping
            .edges
            .iter()
            .filter_map(|e| e.key.as_ref().map(|k| (&e.table, k))),
    ) {
        result.insert(format!("key:{table}:{key}"), stamp(table)?.clone());
    }
    for edge in &mapping.edges {
        for (column, label) in [
            (&edge.source, &edge.source_type),
            (&edge.target, &edge.target_type),
        ] {
            let node = mapping
                .nodes
                .iter()
                .find(|n| n.label.eq_ignore_ascii_case(label))
                .context("Endpoint type missing")?;
            result.insert(
                format!("end:{}:{column}:{label}", edge.table),
                format!(
                    "{}:{}:{}",
                    stamp(&edge.table)?,
                    stamp(&node.table)?,
                    node.key
                ),
            );
        }
    }
    for (table, column) in
        mapping
            .nodes
            .iter()
            .map(|n| (&n.table, &n.key))
            .chain(mapping.edges.iter().flat_map(|e| {
                e.key
                    .iter()
                    .chain([&e.source, &e.target])
                    .map(|c| (&e.table, c))
            }))
    {
        result.insert(format!("range:{table}:{column}"), stamp(table)?.clone());
    }
    Ok(result)
}

pub async fn status(source: &Source) -> Result<Value> {
    let inventory = inventory(&source.tables).await?;
    let accepted = source.workspace.review.as_ref();
    let mapped: HashSet<_> = source
        .mapping
        .iter()
        .flat_map(|m| {
            m.nodes
                .iter()
                .map(|n| &n.table)
                .chain(m.edges.iter().map(|e| &e.table))
        })
        .collect();
    let new_tables: Vec<_> = inventory
        .keys()
        .filter(|name| {
            !mapped.contains(name) && !accepted.is_some_and(|a| a.inventory.contains_key(*name))
        })
        .cloned()
        .collect();
    let valid = if let (Some(mapping), Some(accepted)) = (&source.mapping, accepted) {
        checks(mapping, &inventory)?
            .iter()
            .all(|(k, v)| accepted.checks.get(k) == Some(v))
    } else {
        false
    };
    Ok(
        json!({"inventory":inventory,"newTables":new_tables,"validated":valid,"excluded":accepted.map(|a| &a.excluded)}),
    )
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub table: String,
    pub column: String,
    pub rows: usize,
    pub distinct: usize,
    pub nulls: usize,
    pub key_candidate: bool,
    #[serde(skip)]
    values: HashSet<String>,
}

pub async fn suggest(source: &Source) -> Result<Value> {
    let mut profiles = vec![];
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(10);
    let mut complete = true;
    let mut sampled_bytes = 0usize;
    for table in &source.tables {
        let fields: Vec<_> = table.fields.iter().filter(|f| supported(f)).collect();
        if fields.is_empty() {
            continue;
        }
        let scan = async {
            let dataset = lance_csr::open_lance_dataset(
                &table.path,
                Some(table.version),
                &Default::default(),
            )
            .await?;
            let columns: Vec<_> = fields.iter().map(|f| f.name.as_str()).collect();
            let mut scan = dataset.scan();
            scan.project(&columns)?
                .limit(Some(SAMPLE_ROWS as i64), None)?
                .batch_size(128);
            let mut stream = scan.try_into_stream().await?;
            let mut rows = vec![];
            while let Some(batch) = stream.try_next().await? {
                sampled_bytes += batch.get_array_memory_size();
                ensure!(
                    sampled_bytes <= 32 * 1024 * 1024,
                    "Discovery sample exceeds 32 MiB"
                );
                rows.extend(values::rows(&batch));
            }
            anyhow::Ok(rows)
        };
        let rows = match tokio::time::timeout_at(deadline, scan).await {
            Ok(Ok(rows)) => rows,
            Ok(Err(_)) => {
                complete = false;
                continue;
            }
            Err(_) => {
                complete = false;
                break;
            }
        };
        for field in fields {
            let nulls = rows
                .iter()
                .filter(|r| r.get(&field.name).is_none_or(Value::is_null))
                .count();
            let values: HashSet<_> = rows
                .iter()
                .filter_map(|r| r.get(&field.name))
                .filter(|v| !v.is_null())
                .map(Value::to_string)
                .collect();
            profiles.push(Profile {
                table: table.name.clone(),
                column: field.name.clone(),
                rows: rows.len(),
                distinct: values.len(),
                nulls,
                key_candidate: !rows.is_empty() && nulls == 0 && values.len() == rows.len(),
                values,
            });
        }
    }
    let mut nodes = vec![];
    for table in &source.tables {
        let mut candidates: Vec<_> = profiles
            .iter()
            .filter(|p| p.table == table.name && p.key_candidate)
            .collect();
        candidates.sort_by_key(|p| {
            (
                p.column != "id",
                !p.column.to_lowercase().ends_with("id"),
                p.column.clone(),
            )
        });
        if let Some(key) = candidates.first() {
            nodes.push(NodeMapping {
                label: label(&table.name),
                table: table.name.clone(),
                key: key.column.clone(),
                display: ["name", "title", "label"].iter().find_map(|d| {
                    table
                        .fields
                        .iter()
                        .find(|f| f.name.eq_ignore_ascii_case(d) && f.data_type.contains("Utf8"))
                        .map(|f| f.name.clone())
                }),
            });
        }
    }
    let mut references = vec![];
    for column in &profiles {
        if tokio::time::Instant::now() >= deadline {
            complete = false;
            break;
        }
        if column.values.is_empty() {
            continue;
        }
        for key in profiles
            .iter()
            .filter(|p| p.key_candidate && p.table != column.table)
        {
            let from = source
                .tables
                .iter()
                .find(|t| t.name == column.table)
                .unwrap()
                .fields
                .iter()
                .find(|f| f.name == column.column)
                .unwrap();
            let to = source
                .tables
                .iter()
                .find(|t| t.name == key.table)
                .unwrap()
                .fields
                .iter()
                .find(|f| f.name == key.column)
                .unwrap();
            if from.data_type != to.data_type {
                continue;
            }
            let matched = column.values.intersection(&key.values).count();
            if matched > 0 {
                // A partial match only counts against a key table the sample cut short.
                let fits = matched == column.distinct || key.rows >= SAMPLE_ROWS;
                references.push(json!({"table":column.table,"column":column.column,"nodeTable":key.table,"nodeKey":key.column,"matched":matched,"sampledDistinct":column.distinct,"nodeComplete":key.rows < SAMPLE_ROWS,"nodeDistinct":key.distinct,"fits":fits,"status":"sampled"}));
            }
        }
    }
    let mut edges = vec![];
    for table in &source.tables {
        let fields = |names: &[&str]| {
            table
                .fields
                .iter()
                .find(|f| names.contains(&f.name.to_lowercase().as_str()))
        };
        let conventional = fields(&["src", "source", "from", "payer"]).zip(fields(&[
            "dst",
            "dest",
            "destination",
            "target",
            "to",
            "payee",
        ]));
        let ref_columns: Vec<_> = table
            .fields
            .iter()
            .filter(|f| {
                references
                    .iter()
                    .any(|r| r["table"] == table.name && r["column"] == f.name && r["fits"] == true)
            })
            .collect();
        let pair = conventional
            .or_else(|| (ref_columns.len() == 2).then(|| (ref_columns[0], ref_columns[1])));
        if let Some((a, b)) = pair {
            edges.push(EdgeMapping {
                label: label(&table.name),
                table: table.name.clone(),
                key: None,
                source: a.name.clone(),
                target: b.name.clone(),
                source_type: String::new(),
                target_type: String::new(),
            });
        }
    }
    nodes.retain(|n| !edges.iter().any(|e| e.table == n.table));
    // Endpoints where several node types fit; the review asks the user to confirm these.
    let mut guesses = vec![];
    for e in &mut edges {
        let target = |column: &str| {
            let fits: Vec<_> = nodes
                .iter()
                .filter_map(|n| {
                    references
                        .iter()
                        .find(|r| {
                            r["table"] == e.table
                                && r["column"] == column
                                && r["nodeTable"] == n.table
                                && r["nodeKey"] == n.key
                                && r["fits"] == true
                        })
                        .map(|r| (n, r))
                })
                .collect();
            let (chosen, reason) = endpoint(&e.table, column, &fits);
            let guess = (fits.len() > 1).then(|| {
                let candidates: Vec<_> = fits.iter().map(|(n, _)| &n.label).collect();
                json!({"table":e.table,"column":column,"nodeType":chosen,"candidates":candidates,"reason":reason})
            });
            (chosen, guess)
        };
        let (source_type, source_guess) = target(&e.source);
        let (target_type, target_guess) = target(&e.target);
        (e.source_type, e.target_type) = (source_type, target_type);
        guesses.extend(source_guess.into_iter().chain(target_guess));
    }
    let mut mapping = Mapping {
        version: 1,
        nodes,
        edges,
    };
    if let Some(saved) = source
        .mapping
        .as_ref()
        .or(source.workspace.mapping.as_ref())
    {
        let existing: HashSet<_> = saved
            .nodes
            .iter()
            .map(|n| &n.table)
            .chain(saved.edges.iter().map(|e| &e.table))
            .collect();
        mapping.nodes.retain(|n| !existing.contains(&n.table));
        mapping.edges.retain(|e| !existing.contains(&e.table));
        mapping.nodes.extend(saved.nodes.clone());
        mapping.edges.extend(saved.edges.clone());
        guesses.retain(|g| !existing.iter().any(|t| g["table"] == **t));
    }
    Ok(
        json!({"mapping":mapping,"profiles":profiles,"references":references,"guesses":guesses,"complete":complete,"sampleLimit":SAMPLE_ROWS}),
    )
}

const SAMPLE_ROWS: usize = 1024;

/// Chooses an endpoint's node type when node keys overlap, as when every table numbers from 0.
/// Order: the only fitting type, then a type named in the table or column name, then the
/// smallest fully sampled type that covers every sampled value. Ties stay unresolved.
/// Also returns which rule decided: "only", "name", "smallest" or "tie".
fn endpoint(table: &str, column: &str, fits: &[(&NodeMapping, &Value)]) -> (String, &'static str) {
    let unique = |found: Vec<&NodeMapping>| match found.as_slice() {
        [one] => Some(one.label.clone()),
        _ => None,
    };
    let words: HashSet<String> = [table, column]
        .iter()
        .flat_map(|s| s.split(|c: char| !c.is_ascii_alphanumeric()))
        .map(str::to_lowercase)
        .collect();
    // shortcut: matches whole snake_case words only, so CamelCase names like WorksAtCompany get no hint.
    let named = |n: &NodeMapping| {
        let label = n.label.to_lowercase();
        words.contains(&label) || words.contains(&format!("{label}s"))
    };
    let covering: Vec<_> = fits
        .iter()
        .filter(|(_, r)| r["matched"] == r["sampledDistinct"] && r["nodeComplete"] == true)
        .collect();
    let smallest = covering
        .iter()
        .filter_map(|(_, r)| r["nodeDistinct"].as_u64())
        .min();
    unique(fits.iter().map(|(n, _)| *n).collect())
        .map(|l| (l, "only"))
        .or_else(|| {
            unique(fits.iter().map(|(n, _)| *n).filter(|n| named(n)).collect()).map(|l| (l, "name"))
        })
        .or_else(|| {
            unique(
                covering
                    .iter()
                    .filter(|(_, r)| r["nodeDistinct"].as_u64() == smallest)
                    .map(|(n, _)| *n)
                    .collect(),
            )
            .map(|l| (l, "smallest"))
        })
        .unwrap_or((String::new(), "tie"))
}

fn label(name: &str) -> String {
    let mut result: String = name
        .chars()
        .take(75)
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if result.is_empty() || result.starts_with(|c: char| c.is_ascii_digit()) {
        result.insert(0, '_');
    }
    result
}

/// Page original relationship rows in pinned fragment order, retaining duplicate records.
pub async fn records(source: &Source, id: &str, offset: usize) -> Result<Value> {
    let (namespace, label, pair): (String, String, Value) = serde_json::from_str(id)?;
    ensure!(
        namespace == source.source_id,
        "Relationship belongs to another source"
    );
    let mapping = source.mapping.as_ref().context("Mapping missing")?;
    let edge = mapping
        .edges
        .iter()
        .find(|e| e.label.eq_ignore_ascii_case(&label) && e.key.is_none())
        .context("Select a relationship without a record key")?;
    let pair = pair
        .as_array()
        .filter(|p| p.len() == 2)
        .context("Invalid endpoints")?;
    let table = source
        .tables
        .iter()
        .find(|t| t.name == edge.table)
        .context("Relationship table missing")?;
    let literal = |column: &str, value: &Value| -> Result<String> {
        let f = table
            .fields
            .iter()
            .find(|f| f.name == column)
            .context("Endpoint column missing")?;
        let text = value
            .as_str()
            .map(str::to_string)
            .unwrap_or_else(|| value.to_string());
        if f.data_type.contains("Utf8") {
            Ok(format!("'{}'", text.replace('\'', "''")))
        } else {
            text.parse::<i128>().context("Endpoint is not an integer")?;
            Ok(text)
        }
    };
    let ident = |s: &str| format!("`{}`", s.replace('`', "``"));
    let filter = format!(
        "{} = {} AND {} = {}",
        ident(&edge.source),
        literal(&edge.source, &pair[0])?,
        ident(&edge.target),
        literal(&edge.target, &pair[1])?
    );
    let dataset =
        lance_csr::open_lance_dataset(&table.path, Some(table.version), &Default::default())
            .await?;
    let total = dataset.count_rows(Some(filter.clone())).await?;
    let mut scan = dataset.scan();
    scan.filter(&filter)?
        .limit(Some(100), Some(offset.try_into()?))?
        .scan_in_order(true);
    let mut stream = scan.try_into_stream().await?;
    let mut rows = vec![];
    while let Some(batch) = stream.try_next().await? {
        rows.extend(values::rows(&batch));
        ensure!(
            serde_json::to_vec(&rows)?.len() <= query::RESULT_BYTES,
            "Record page exceeds 10 MiB"
        );
    }
    Ok(json!({"rows":rows,"totalRows":total,"offset":offset,"fields":table.fields}))
}

pub async fn worker_main() -> Result<()> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut input = vec![];
    tokio::io::stdin()
        .take(2 * 1024 * 1024 + 1)
        .read_to_end(&mut input)
        .await?;
    ensure!(input.len() <= 2 * 1024 * 1024, "Review input exceeds 2 MiB");
    let input: Value = serde_json::from_slice(&input)?;
    let result = async {
        let source: Source = serde_json::from_value(input["source"].clone())?;
        let request = &input["request"];
        match request["op"].as_str() {
            Some("review-discover") => suggest(&source).await,
            Some("review-prepare") => {
                let mut value = if let Some(mapping) = &source.mapping {
                    json!({"mapping":mapping})
                } else {
                    suggest(&source).await?
                };
                let mut mapping: Mapping = serde_json::from_value(value["mapping"].clone())?;
                let excluded = source
                    .workspace
                    .review
                    .as_ref()
                    .map(|r| r.excluded.as_slice())
                    .unwrap_or_default();
                mapping.nodes.retain(|n| !excluded.contains(&n.table));
                mapping.edges.retain(|e| !excluded.contains(&e.table));
                value["mapping"] = json!(mapping);
                let complete = value["complete"] != false
                    && source.tables.iter().all(|t| {
                        excluded.contains(&t.name)
                            || mapping.nodes.iter().any(|n| n.table == t.name)
                            || mapping.edges.iter().any(|e| e.table == t.name)
                    });
                if complete {
                    match validate(&source, &mapping).await {
                        Ok((findings, receipt)) => {
                            value["findings"] =
                                json!(finding_details(&source, &mapping, &findings).await?);
                            value["receipt"] = json!(receipt);
                        }
                        Err(error) => value["error"] = json!(format!("{error:#}")),
                    }
                }
                Ok(value)
            }
            Some("review-validate") => {
                let mapping: Mapping = serde_json::from_value(request["mapping"].clone())?;
                let (findings, receipt) = validate(&source, &mapping).await?;
                let findings = finding_details(&source, &mapping, &findings).await?;
                Ok(json!({"findings":findings,"receipt":receipt}))
            }
            _ => anyhow::bail!("Unknown review operation"),
        }
    }
    .await;
    let value = match result {
        Ok(value) => json!({"ok":value}),
        Err(e) => json!({"error":format!("{e:#}")}),
    };
    let bytes = serde_json::to_vec(&value)?;
    ensure!(
        bytes.len() <= query::RESULT_BYTES,
        "Review response exceeds 10 MiB"
    );
    tokio::io::stdout().write_all(&bytes).await?;
    Ok(())
}

/// A few exact offending values make failures actionable without exposing full rows.
pub async fn finding_details(
    source: &Source,
    mapping: &Mapping,
    findings: &[query::DataFinding],
) -> Result<Vec<query::DataFinding>> {
    use lance_csr::{EngineSource, SqlEngine};
    use std::collections::HashMap;
    if findings.is_empty() {
        return Ok(vec![]);
    }
    let ident = |s: &str| format!("\"{}\"", s.replace('"', "\"\""));
    let mut sources = HashMap::new();
    let mut aliases = HashMap::new();
    for (i, table) in source.tables.iter().enumerate() {
        let alias = format!("t{i}");
        sources.insert(
            alias.clone(),
            EngineSource::open_lance(&table.path, Some(table.version), HashMap::new()).await?,
        );
        aliases.insert(table.name.as_str(), alias);
    }
    let sql = SqlEngine::new(sources).await?;
    let mut details = vec![];
    for finding in findings {
        let (table, column) = (&finding.table, &finding.column);
        let (t, c) = (&aliases[table.as_str()], ident(column));
        let text = if matches!(
            finding.kind,
            query::FindingKind::NullKey | query::FindingKind::NullEndpoint
        ) {
            format!("SELECT {c} AS value FROM {t} WHERE {c} IS NULL LIMIT 3")
        } else if finding.kind == query::FindingKind::DuplicateKey {
            format!("SELECT {c} AS value FROM {t} GROUP BY {c} HAVING COUNT(*) > 1 LIMIT 3")
        } else {
            let label = finding
                .node_type
                .as_ref()
                .context("Endpoint node type missing from finding")?;
            let node = mapping
                .nodes
                .iter()
                .find(|n| n.label.eq_ignore_ascii_case(label))
                .context("Endpoint node type missing")?;
            let n = &aliases[node.table.as_str()];
            let k = ident(&node.key);
            format!("SELECT DISTINCT e.{c} AS value FROM {t} e WHERE e.{c} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM {n} n WHERE n.{k} = e.{c}) LIMIT 3")
        };
        let batch = sql.execute(&text, HashMap::new()).await?;
        let examples: Vec<_> = values::rows(&batch)
            .into_iter()
            .filter_map(|mut r| r.remove("value"))
            .collect();
        let mut detail = finding.clone();
        detail.examples = examples;
        details.push(detail);
    }
    Ok(details)
}

pub async fn validate(
    source: &Source,
    mapping: &Mapping,
) -> Result<(Vec<query::DataFinding>, AcceptedReview)> {
    source::validate_mapping(mapping, &source.tables)?;
    let inventory = inventory(&source.tables).await?;
    let checks = checks(mapping, &inventory)?;
    for (table, column) in
        mapping
            .nodes
            .iter()
            .map(|n| (&n.table, &n.key))
            .chain(mapping.edges.iter().flat_map(|e| {
                e.key
                    .iter()
                    .chain([&e.source, &e.target])
                    .map(|c| (&e.table, c))
            }))
    {
        let field = source
            .tables
            .iter()
            .find(|t| &t.name == table)
            .and_then(|t| t.fields.iter().find(|f| &f.name == column))
            .context("Mapped field missing")?;
        ensure!(supported(field), "{table}.{column}: graph keys support integers and text; binary UUID identities are not supported yet");
        if field.data_type == "UInt64"
            && !source.workspace.review.as_ref().is_some_and(|r| {
                r.checks.get(&format!("range:{table}:{column}"))
                    == checks.get(&format!("range:{table}:{column}"))
            })
        {
            let t = source.tables.iter().find(|t| &t.name == table).unwrap();
            let dataset =
                lance_csr::open_lance_dataset(&t.path, Some(t.version), &Default::default())
                    .await?;
            let filter = format!("`{}` > 9223372036854775807", column.replace('`', "``"));
            ensure!(dataset.count_rows(Some(filter)).await? == 0, "{table}.{column}: unsigned graph identities above signed 64-bit range must be represented as text");
        }
    }
    let skip: HashSet<_> = checks
        .iter()
        .filter(|(k, v)| {
            source
                .workspace
                .review
                .as_ref()
                .is_some_and(|r| r.checks.get(*k) == Some(*v))
        })
        .map(|(k, _)| k.clone())
        .collect();
    let mut findings = query::data_findings_skipping(mapping, &source.tables, &skip).await?;
    if let Some(accepted) = &source.workspace.review {
        findings.extend(
            accepted
                .warnings
                .iter()
                .filter(|f| {
                    mapping.edges.iter().any(|e| {
                        e.table == f.table
                            && [(&e.source, &e.source_type), (&e.target, &e.target_type)]
                                .iter()
                                .any(|(column, label)| {
                                    *column == &f.column
                                        && f.node_type.as_ref() == Some(*label)
                                        && skip
                                            .contains(&format!("end:{}:{column}:{label}", e.table))
                                })
                    })
                })
                .cloned(),
        );
    }
    let used: HashSet<_> = mapping
        .nodes
        .iter()
        .map(|n| &n.table)
        .chain(mapping.edges.iter().map(|e| &e.table))
        .collect();
    let excluded = source
        .tables
        .iter()
        .filter(|t| !used.contains(&t.name))
        .map(|t| t.name.clone())
        .collect();
    let warnings = findings
        .iter()
        .filter(|f| {
            matches!(
                f.kind,
                query::FindingKind::NullEndpoint | query::FindingKind::MissingEndpoint
            )
        })
        .cloned()
        .collect();
    Ok((
        findings,
        AcceptedReview {
            inventory,
            checks,
            excluded,
            warnings,
        },
    ))
}
