//! Session lifecycle and durable appearance settings are identical in both hosts.
use crate::{model::*, query, source};
use anyhow::{bail, ensure, Context, Result};
use fs2::FileExt;
use serde_json::{json, Value};
use std::{collections::HashMap, path::PathBuf, sync::Arc, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    sync::{Mutex, Notify},
};

struct Session {
    source: Source,
    snapshot: Option<source::Snapshot>,
    result: Option<QueryResult>,
}
pub struct Service {
    pub root: PathBuf,
    config: PathBuf,
    session: Mutex<Option<Session>>,
    active: Mutex<HashMap<String, Arc<Notify>>>,
}

impl Service {
    /// The root is the only filesystem scope exposed to a browser host.
    pub fn new(root: PathBuf, config: PathBuf) -> Result<Self> {
        ensure!(root.is_dir(),"Configured data root does not exist. Run just start or choose an existing GRAPH_EXPLORER_ROOT.");
        std::fs::create_dir_all(&config)?;
        Ok(Self {
            root: root.canonicalize()?,
            config,
            session: Mutex::new(None),
            active: Mutex::new(HashMap::new()),
        })
    }

    /// Dispatch typed operations; every source-specific request carries its session ID.
    pub async fn dispatch(&self, request: Value) -> Result<Value> {
        let op = request["op"].as_str().context("Missing operation")?;
        if op == "mapping" {
            self.cancel_all().await;
        }
        match op {
            "settings" => {
                if let Some(value) = request.get("settings") {
                    let settings: Settings = serde_json::from_value(value.clone())?;
                    validate_settings(&settings)?;
                    write_json(&self.config.join("settings.json"), &settings)?;
                }
                Ok(json!(self.settings()?))
            }
            "sources" => {
                let mut entries = vec![
                    json!({"name":self.root.file_name().unwrap_or_default().to_string_lossy(),"path":self.root}),
                ];
                for e in std::fs::read_dir(&self.root)? {
                    let e = e?;
                    if e.path().is_dir() && !e.file_name().to_string_lossy().starts_with('.') {
                        if let Ok(path) = source::contained(&self.root, &e.path()) {
                            entries
                                .push(json!({"name":e.file_name().to_string_lossy(),"path":path}));
                        }
                    }
                }
                Ok(json!({"root":self.root,"sources":entries}))
            }
            "open" => {
                self.cancel_all().await;
                let path = request["path"].as_str().context("Missing source path")?;
                let opened = source::open(&self.root, &PathBuf::from(path), &self.config).await?;
                *self.session.lock().await = Some(Session {
                    source: opened.clone(),
                    snapshot: None,
                    result: None,
                });
                Ok(json!(opened))
            }
            "cancel" => {
                let id = request["requestId"]
                    .as_str()
                    .context("Missing request ID")?;
                let active = self.active.lock().await;
                if let Some(notify) = active.get(id) {
                    notify.notify_one();
                    return Ok(json!({"cancelled":true}));
                }
                Ok(json!({"cancelled":false}))
            }
            "close" => {
                self.cancel_all().await;
                *self.session.lock().await = None;
                Ok(Value::Null)
            }
            "query" => self.run_query(&request).await,
            _ => {
                let mut guard = self.session.lock().await;
                let session = guard.as_mut().context("Open a source first")?;
                ensure!(
                    request["sessionId"].as_str() == Some(&session.source.session_id),
                    "Source session changed; reopen this view"
                );
                match op {
                    "mapping" => {
                        let mapping: Mapping = serde_json::from_value(request["mapping"].clone())?;
                        source::validate_mapping(&mapping, &session.source.tables)?;
                        let mut candidate = session.source.clone();
                        candidate.mapping = Some(mapping.clone());
                        let snapshot = source::snapshot(&candidate).await?;
                        let mut workspace = session.source.workspace.clone();
                        workspace.mapping = Some(mapping);
                        let workspace = self.save_workspace(
                            &candidate,
                            &workspace,
                            session.source.workspace.revision,
                        )?;
                        candidate.workspace = workspace;
                        candidate.session_id = uuid::Uuid::new_v4().to_string();
                        candidate.diagnostic = None;
                        session.source = candidate;
                        session.snapshot = Some(snapshot);
                        session.result = None;
                        Ok(json!(session.source))
                    }
                    "sample" => {
                        if session.snapshot.is_none() {
                            session.snapshot = Some(source::snapshot(&session.source).await?);
                        }
                        Ok(json!(source::sample(
                            &session.snapshot.as_ref().unwrap().graph,
                            request["seed"].as_u64().unwrap_or(0) as usize,
                            self.settings()?.node_limit,
                        )))
                    }
                    "inspect" => {
                        let id = request["id"].as_str().context("Missing entity ID")?;
                        let graph = &session
                            .snapshot
                            .as_ref()
                            .context("Open the graph first")?
                            .graph;
                        Ok(json!(graph
                            .nodes
                            .iter()
                            .chain(&graph.edges)
                            .find(|n| n.id == id)
                            .context(
                                "Entity is no longer available in this snapshot"
                            )?))
                    }
                    "appearance" => {
                        let label = request["label"].as_str().context("Missing node type")?;
                        let mapping = session
                            .source
                            .mapping
                            .as_ref()
                            .context("No graph mapping")?;
                        let node = mapping
                            .nodes
                            .iter()
                            .find(|n| n.label == label)
                            .context("Unknown node type")?;
                        let mut workspace = session.source.workspace.clone();
                        if request["appearance"].is_null() {
                            workspace.appearance.remove(label);
                        } else {
                            let style: Appearance =
                                serde_json::from_value(request["appearance"].clone())?;
                            validate_appearance(&style)?;
                            if let Some(display) = &style.display {
                                ensure!(
                                    session
                                        .source
                                        .tables
                                        .iter()
                                        .find(|t| t.name == node.table)
                                        .unwrap()
                                        .fields
                                        .iter()
                                        .any(|f| &f.name == display),
                                    "Unknown display property"
                                );
                            }
                            workspace.appearance.insert(label.into(), style);
                        }
                        let expected = request["revision"]
                            .as_u64()
                            .context("Missing workspace revision")?;
                        session.source.workspace =
                            self.save_workspace(&session.source, &workspace, expected)?;
                        Ok(json!(session.source.workspace))
                    }
                    "page" => {
                        let result = session.result.as_ref().context("Run a query first")?;
                        ensure!(
                            request["requestId"].as_str() == Some(&result.request_id),
                            "Query results changed"
                        );
                        let offset = request["offset"].as_u64().unwrap_or(0) as usize;
                        Ok(
                            json!({"rows":result.rows.iter().skip(offset).take(100).collect::<Vec<_>>(),"totalRows":result.total_rows}),
                        )
                    }
                    _ => bail!("Unknown operation: {op}"),
                }
            }
        }
    }

    async fn cancel_all(&self) {
        for notify in self.active.lock().await.values() {
            notify.notify_one();
        }
    }

    async fn run_query(&self, request: &Value) -> Result<Value> {
        let source = {
            let guard = self.session.lock().await;
            let s = guard.as_ref().context("Open a source first")?;
            ensure!(
                request["sessionId"].as_str() == Some(&s.source.session_id),
                "Source session changed"
            );
            s.source.clone()
        };
        let id = request["requestId"]
            .as_str()
            .context("Missing request ID")?
            .to_string();
        let query = request["query"]
            .as_str()
            .context("Missing Cypher query")?
            .to_string();
        ensure!(query.len() <= 16_384, "Query exceeds 16 KiB");
        let node_limit = self.settings()?.node_limit;
        let notify = Arc::new(Notify::new());
        {
            let mut active = self.active.lock().await;
            ensure!(
                active.is_empty(),
                "Cancel the running query before starting another"
            );
            active.insert(id.clone(), notify.clone());
        }
        let execution = async {
            let mut child = tokio::process::Command::new(std::env::current_exe()?)
                .arg("--query-worker")
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::null())
                .kill_on_drop(true)
                .spawn()?;
            let input = QueryInput {
                source: source.clone(),
                query,
                request_id: id.clone(),
                node_limit,
            };
            let mut stdin = child.stdin.take().unwrap();
            stdin.write_all(&serde_json::to_vec(&input)?).await?;
            drop(stdin);
            let mut output = vec![];
            child
                .stdout
                .take()
                .unwrap()
                .take((query::RESULT_BYTES + 1024) as u64)
                .read_to_end(&mut output)
                .await?;
            ensure!(
                output.len() <= query::RESULT_BYTES,
                "Query response exceeds 10 MiB"
            );
            ensure!(child.wait().await?.success(), "Query worker failed");
            let value: Value = serde_json::from_slice(&output)
                .context("Query worker returned an invalid response")?;
            if let Some(error) = value["error"].as_str() {
                bail!("{error}");
            }
            Ok::<QueryResult, anyhow::Error>(serde_json::from_value(value["ok"].clone())?)
        };
        let result = tokio::select! {_ = notify.notified()=>Err(anyhow::anyhow!("Query cancelled")),result=tokio::time::timeout(Duration::from_secs(10),execution)=>match result {Ok(value)=>value,Err(_)=>Err(anyhow::anyhow!("Query exceeded the 10-second execution limit"))}};
        self.active.lock().await.remove(&id);
        let result = result?;
        let mut guard = self.session.lock().await;
        let s = guard
            .as_mut()
            .context("Source closed while query was running")?;
        ensure!(
            s.source.session_id == source.session_id,
            "Source changed while query was running"
        );
        // Inspection uses the exact pinned source; it never trusts renderer-mutated records.
        if s.snapshot.is_none() {
            s.snapshot = Some(source::snapshot(&s.source).await?);
        }
        let mut first = result.clone();
        first.rows.truncate(100);
        s.result = Some(result);
        Ok(json!(first))
    }

    fn settings(&self) -> Result<Settings> {
        let path = self.config.join("settings.json");
        let settings = if path.exists() {
            source::read_json(&path)?
        } else {
            Settings::default()
        };
        validate_settings(&settings)?;
        Ok(settings)
    }

    fn save_workspace(
        &self,
        source: &Source,
        workspace: &Workspace,
        expected: u64,
    ) -> Result<Workspace> {
        let path = self.config.join(format!("{}.json", source.source_id));
        let lock = std::fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(path.with_extension("lock"))?;
        lock.lock_exclusive()?;
        let current: Workspace = if path.exists() {
            source::read_json(&path)?
        } else {
            Workspace::default()
        };
        ensure!(
            current.revision == expected,
            "Workspace changed in another window. Reopen the source and retry your edit."
        );
        let mut next = workspace.clone();
        next.revision = current.revision + 1;
        write_json(&path, &next)?;
        Ok(next)
    }
}

/// Replace complete configuration files atomically so readers never see partial JSON.
fn write_json(path: &std::path::Path, value: &impl serde::Serialize) -> Result<()> {
    let temp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let mut file = std::fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&temp)?;
    std::io::Write::write_all(&mut file, &serde_json::to_vec_pretty(value)?)?;
    file.sync_all()?;
    std::fs::rename(&temp, path)?;
    Ok(())
}

fn validate_settings(settings: &Settings) -> Result<()> {
    ensure!(
        matches!(settings.theme.as_str(), "light" | "dark"),
        "Choose light or dark mode"
    );
    ensure!(
        (1..=5000).contains(&settings.node_limit),
        "Graph node limit must be between 1 and 5000"
    );
    Ok(())
}

fn validate_appearance(style: &Appearance) -> Result<()> {
    static ICONS: std::sync::OnceLock<Vec<String>> = std::sync::OnceLock::new();
    let names = ICONS.get_or_init(|| {
        serde_json::from_str(include_str!("free-icons.json"))
            .expect("valid bundled Font Awesome icon manifest")
    });
    ensure!(
        [
            "circle", "person", "building", "flask", "database", "file", "globe", "code", "book",
            "bolt", "users", "folder"
        ]
        .contains(&style.icon.as_str())
            || names
                .binary_search_by(|name| name
                    .as_str()
                    .cmp(style.icon.strip_prefix("solid:").unwrap_or(&style.icon)))
                .is_ok(),
        "Choose an available Font Awesome Free icon"
    );
    ensure!(
        style.color.len() == 7
            && style.color.starts_with('#')
            && style.color[1..].bytes().all(|b| b.is_ascii_hexdigit()),
        "Use a color in #RRGGBB form"
    );
    ensure!(
        (5..=24).contains(&style.size),
        "Node radius must be between 5 and 24"
    );
    Ok(())
}
