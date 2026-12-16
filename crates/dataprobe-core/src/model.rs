//! Wire contracts preserve Arrow types and exact integer identifiers.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

pub use lance_csr::{
    EdgeTableMapping as EdgeMapping, GraphMapping as Mapping, NodeTableMapping as NodeMapping,
};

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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_template: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subtitle_template: Option<String>,
    /// Numeric WGS84 columns that place this node type on the Map layout.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub latitude: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub longitude: Option<String>,
}

/// A named graph appearance preset shared between local hosts and source projects.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GraphStyle {
    pub version: u32,
    pub id: String,
    pub name: String,
    pub palette: Vec<String>,
    pub appearance: BTreeMap<String, Appearance>,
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
    pub query_parameters: BTreeMap<String, QueryParameter>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sql_query: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub sql_query_parameters: BTreeMap<String, QueryParameter>,
    #[serde(default)]
    pub saved_queries: Vec<SavedQuery>,
    #[serde(default)]
    pub layouts: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workbench: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visual: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub review: Option<crate::discovery::AcceptedReview>,
}

/// String-encoded scalar preserves integer precision across both JavaScript hosts.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QueryParameter {
    #[serde(rename = "type")]
    pub kind: String,
    pub value: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum QueryLanguage {
    #[default]
    Cypher,
    Sql,
}

fn is_default_language(language: &QueryLanguage) -> bool {
    *language == QueryLanguage::Cypher
}

/// A named query belongs to one durable project workspace.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavedQuery {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "is_default_language")]
    pub language: QueryLanguage,
    pub query: String,
    pub parameters: BTreeMap<String, QueryParameter>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub node_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt: Option<Value>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExpansionNode {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub entity_id: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExpansionEdge {
    pub id: String,
    pub from: String,
    pub to: String,
    pub label: String,
    pub direction: String,
    #[serde(default)]
    pub entity_id: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExpansionFilter {
    pub target_id: String,
    pub property: String,
    pub operator: String,
    #[serde(default)]
    pub value: Option<QueryParameter>,
}

/// Pattern IDs refer to nodes and edges within one expansion request.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExpansionPattern {
    pub nodes: Vec<ExpansionNode>,
    pub edges: Vec<ExpansionEdge>,
    pub filters: Vec<ExpansionFilter>,
    pub limit: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompiledExpansion {
    pub query: String,
    pub parameters: BTreeMap<String, QueryParameter>,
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
    pub node_distance: usize,
    /// Memory for one embedding space's vectors, in MiB; bounds how many rows the viewer loads.
    pub embedding_budget_mib: usize,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            // No settings file yet: the app follows the OS until the user picks a theme.
            theme: "system".into(),
            node_limit: 500,
            node_distance: 30,
            embedding_budget_mib: 512,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub published_tables: Option<Vec<Table>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sample_scope: Option<String>,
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
    #[serde(default)]
    pub parameters: BTreeMap<String, QueryParameter>,
}

/// Find path between two nodes, searched across every mapped relationship type.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PathRequest {
    pub from: String,
    pub to: String,
    pub steps: usize,
    /// Follow relationship direction from `from` to `to`; otherwise either way.
    #[serde(default)]
    pub outgoing: bool,
    /// All shortest routes (capped) rather than one.
    #[serde(default)]
    pub all: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PathResult {
    /// The routes' nodes and relationships; empty when no route exists within the limit.
    /// `truncated` means parallel relationships along the routes were left out.
    pub graph: Graph,
    /// Routes returned, at most the cap.
    pub paths: usize,
    /// More shortest routes exist than were returned, or may exist because a read was capped.
    pub more: bool,
    /// Length of the shortest route, when one was found.
    pub steps: Option<usize>,
    pub elapsed_ms: u128,
}

/// Namespaced exact keys keep types and overlapping table IDs distinct.
pub fn entity_id(source: &str, label: &str, key: &Value) -> String {
    serde_json::to_string(&(source, label.to_lowercase(), key)).expect("JSON value serialization")
}
