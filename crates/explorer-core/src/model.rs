//! Wire contracts preserve Arrow types and exact integer identifiers.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NodeMapping {
    pub label: String,
    pub table: String,
    pub key: String,
    pub display: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EdgeMapping {
    pub label: String,
    pub table: String,
    pub key: String,
    pub source: String,
    pub target: String,
    pub source_type: String,
    pub target_type: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Mapping {
    pub version: u32,
    pub nodes: Vec<NodeMapping>,
    pub edges: Vec<EdgeMapping>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Field {
    pub name: String,
    pub data_type: String,
    pub nullable: bool,
    pub children: Vec<Field>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Table {
    pub name: String,
    pub path: String,
    pub version: u64,
    pub rows: Option<usize>,
    pub fields: Vec<Field>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Appearance {
    pub icon: String,
    pub color: String,
    pub size: u32,
    pub display: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Workspace {
    pub revision: u64,
    pub mapping: Option<Mapping>,
    pub appearance: BTreeMap<String, Appearance>,
    #[serde(default)]
    pub settings: Option<Settings>,
    #[serde(default)]
    pub query: Option<String>,
    #[serde(default)]
    pub layouts: BTreeMap<String, String>,
}

/// Named local configuration; deleting it never deletes the referenced database.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectInfo {
    pub id: String,
    pub name: String,
    pub path: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Project {
    pub info: ProjectInfo,
    pub workspace: Workspace,
}

/// Application preferences shared by desktop and the local browser host.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct Settings {
    pub theme: String,
    pub node_limit: usize,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: "dark".into(),
            node_limit: 500,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub session_id: String,
    pub source_id: String,
    pub name: String,
    pub path: String,
    pub tables: Vec<Table>,
    pub mapping: Option<Mapping>,
    pub workspace: Workspace,
    pub diagnostic: Option<String>,
    #[serde(default)]
    pub project: Option<ProjectInfo>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entity {
    pub id: String,
    pub label: String,
    pub table: String,
    pub key: Value,
    pub properties: BTreeMap<String, Value>,
    pub source: Option<String>,
    pub target: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Graph {
    pub nodes: Vec<Entity>,
    pub edges: Vec<Entity>,
    pub truncated: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryResult {
    pub request_id: String,
    pub fields: Vec<Field>,
    pub rows: Vec<BTreeMap<String, Value>>,
    pub graph: Graph,
    pub truncated: bool,
    pub elapsed_ms: u128,
    pub total_rows: usize,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryInput {
    pub source: Source,
    pub query: String,
    pub request_id: String,
    pub node_limit: usize,
}

/// Namespaced exact keys keep types and overlapping table IDs distinct.
pub fn entity_id(source: &str, label: &str, key: &Value) -> String {
    serde_json::to_string(&(source, label.to_lowercase(), key)).expect("JSON value serialization")
}
