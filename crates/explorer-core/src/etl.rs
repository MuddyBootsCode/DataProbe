//! Optional local Bind discovery; standalone Lance sources never depend on this module.
use crate::{model::*, source};
use anyhow::{ensure, Context, Result};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    io::Write,
    path::{Component, Path, PathBuf},
};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Installation {
    pub version: u32,
    pub installation_id: String,
    pub name: String,
    pub api_url: Option<String>,
    pub temporal_ui_url: Option<String>,
    pub data_root: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EtlLink {
    #[serde(default = "link_version")]
    pub version: u32,
    pub installation_id: String,
    pub project_id: String,
    pub publication_id: String,
    #[serde(default)]
    pub published_at: Option<String>,
    pub data_root: String,
    pub manifest_path: String,
    #[serde(default = "follow_default")]
    pub follow: bool,
}
fn follow_default() -> bool {
    true
}
fn link_version() -> u32 {
    1
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PublishedTable {
    pub name: String,
    pub path: String,
    pub version: u64,
    pub rows: u64,
    pub fields: Vec<Field>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PublishedSample {
    pub tables: Vec<PublishedTable>,
    pub description: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PublishedProject {
    pub format: String,
    pub version: u32,
    pub installation_id: String,
    pub project_id: String,
    pub publication_id: String,
    pub name: String,
    pub schema_revision: i64,
    pub published_at: String,
    pub tables: Vec<PublishedTable>,
    pub mapping: Option<Mapping>,
    pub sample: Option<PublishedSample>,
}

/// Use platform data locations, not the Probe bundle's private configuration directory.
pub fn discovery_directory() -> Result<PathBuf> {
    let base =
        dirs::data_local_dir().context("Platform application-data directory is unavailable")?;
    Ok(if cfg!(target_os = "linux") {
        base.join("hdclabs/ingest/instances")
    } else {
        base.join("HDC Labs/Ingest/instances")
    })
}

pub fn local_url(value: &str) -> Result<Url> {
    let url = Url::parse(value)?;
    let local = url
        .host_str()
        .and_then(|host| {
            host.trim_matches(['[', ']'])
                .parse::<std::net::IpAddr>()
                .ok()
        })
        .is_some_and(|ip| ip.is_loopback());
    ensure!(
        url.scheme() == "http"
            && local
            && url.path() == "/"
            && url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none(),
        "Choose an http:// literal loopback origin, such as http://127.0.0.1:49173"
    );
    Ok(url)
}

impl Installation {
    pub fn validate(&self) -> Result<()> {
        ensure!(self.version == 1, "Unsupported Bind descriptor version");
        uuid::Uuid::parse_str(&self.installation_id)?;
        ensure!(
            !self.name.trim().is_empty() && self.name.len() <= 120,
            "Invalid Bind installation name"
        );
        ensure!(
            Path::new(&self.data_root).is_absolute(),
            "Bind data root must be absolute"
        );
        for url in [&self.api_url, &self.temporal_ui_url].into_iter().flatten() {
            local_url(url)?;
        }
        Ok(())
    }
}

fn credential(id: &str) -> Result<keyring::Entry> {
    uuid::Uuid::parse_str(id)?;
    Ok(keyring::Entry::new("ai.hdclabs.graph-explorer.ingest", id)?)
}
fn client() -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(3))
        .build()?)
}

pub(crate) async fn response_bytes(
    mut response: reqwest::Response,
    limit: usize,
) -> Result<Vec<u8>> {
    ensure!(
        response.content_length().unwrap_or(0) <= limit as u64,
        "Bind response exceeds its size limit"
    );
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        ensure!(
            bytes.len() + chunk.len() <= limit,
            "Bind response exceeds its size limit"
        );
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

/// Verify protocol and stable identity before sending any pairing credential.
pub async fn health(installation: &Installation) -> Result<Value> {
    installation.validate()?;
    let url = installation
        .api_url
        .as_deref()
        .context("Bind is registered but has not started a backend")?;
    let response = client()?
        .get(format!("{url}/api/v1/health"))
        .send()
        .await?
        .error_for_status()?;
    ensure!(
        response.content_length().unwrap_or(0) <= 65536,
        "Unexpected Bind health response"
    );
    let bytes = response_bytes(response, 65536).await?;
    let value: Value = serde_json::from_slice(&bytes)?;
    ensure!(
        value["installationId"].as_str() == Some(&installation.installation_id)
            && value["version"] == 1
            && value["status"] == "ready",
        "Bind identity or protocol mismatch"
    );
    Ok(value)
}

pub fn read_installation(path: &Path) -> Result<Installation> {
    let installation: Installation = source::read_json(path)?;
    installation.validate()?;
    Ok(installation)
}

/// Resolve the saved registry independently of data roots and project presentation settings.
pub fn registry_directory(config: &Path) -> Result<PathBuf> {
    let file = config.join("etl-registry.json");
    if !file.exists() {
        return discovery_directory();
    }
    let settings: Value = source::read_json(&file)?;
    ensure!(
        settings["version"] == 1,
        "Unsupported registry setting version"
    );
    if settings["directory"].is_null() {
        return discovery_directory();
    }
    let directory = PathBuf::from(
        settings["directory"]
            .as_str()
            .context("Invalid registry directory setting")?,
    );
    ensure!(
        directory.is_absolute(),
        "Enter an absolute registry directory path"
    );
    Ok(directory)
}

/// A missing directory may be selected before Bind is installed; Probe never creates it.
pub fn set_registry_directory(config: &Path, directory: Option<&str>) -> Result<()> {
    let directory = directory
        .map(|value| -> Result<PathBuf> {
            ensure!(
                !value.trim().is_empty(),
                "Enter an absolute registry directory path"
            );
            let path = PathBuf::from(value);
            ensure!(
                path.is_absolute(),
                "Enter an absolute registry directory path"
            );
            if path.exists() {
                ensure!(path.is_dir(), "Choose a directory, not a registry file");
                Ok(path.canonicalize()?)
            } else {
                Ok(path)
            }
        })
        .transpose()?;
    write_json(
        &config.join("etl-registry.json"),
        &json!({"version":1,"directory":directory}),
    )
}

/// Missing, malformed, offline and unpaired installations are visible without blocking ordinary use.
pub async fn discover(config: &Path) -> Result<Value> {
    let directory = registry_directory(config)?;
    let mut result = discover_in(config, &directory).await?;
    result["defaultDirectory"] = json!(discovery_directory()?);
    Ok(result)
}

async fn discover_in(config: &Path, directory: &Path) -> Result<Value> {
    let mut installations = BTreeMap::<String, (Installation, String)>::new();
    let mut diagnostics = Vec::new();
    for root in [directory, config.join("etl-connections").as_path()] {
        if !root.is_dir() {
            continue;
        }
        for entry in std::fs::read_dir(root)? {
            let path = entry?.path();
            if path.extension().is_none_or(|e| e != "json") {
                continue;
            }
            let parsed = read_installation(&path).and_then(|value| {
                ensure!(
                    path.file_stem().and_then(|s| s.to_str())
                        == Some(value.installation_id.as_str()),
                    "Registry filename and installation identity differ"
                );
                Ok(value)
            });
            match parsed {
                Ok(value) => {
                    if !installations.contains_key(&value.installation_id) {
                        installations.insert(
                            value.installation_id.clone(),
                            (value, path.to_string_lossy().into()),
                        );
                    }
                }
                Err(e) => diagnostics.push(json!({"path":path,"error":e.to_string()})),
            }
        }
    }
    let mut values = Vec::new();
    for (_, (installation, path)) in installations {
        let status = health(&installation).await;
        let paired = credential(&installation.installation_id)
            .and_then(|c| Ok(c.get_password()?))
            .is_ok();
        values.push(json!({"installation":installation,"registryPath":path,"online":status.is_ok(),"paired":paired,"error":status.err().map(|e|e.to_string())}));
    }
    Ok(json!({"directory":directory,"installations":values,"diagnostics":diagnostics}))
}

pub fn installation(config: &Path, id: &str) -> Result<Installation> {
    uuid::Uuid::parse_str(id)?;
    let file = format!("{id}.json");
    let automatic = registry_directory(config)?.join(&file);
    if automatic.is_file() {
        let installation = read_installation(&automatic)?;
        ensure!(
            installation.installation_id == id,
            "Registry filename and installation identity differ"
        );
        return Ok(installation);
    }
    let installation = read_installation(&config.join("etl-connections").join(file))?;
    ensure!(
        installation.installation_id == id,
        "Saved connection identity differs"
    );
    Ok(installation)
}

pub fn save_connection(config: &Path, value: &Installation) -> Result<()> {
    value.validate()?;
    write_json(
        &config
            .join("etl-connections")
            .join(format!("{}.json", value.installation_id)),
        value,
    )
}

pub async fn pair(config: &Path, id: &str, token: &str) -> Result<()> {
    ensure!(
        (32..=512).contains(&token.len()) && !token.chars().any(char::is_control),
        "Invalid pairing credential"
    );
    let connection = installation(config, id)?;
    health(&connection).await?;
    let result = client()?
        .get(format!(
            "{}/api/v1/projects",
            connection.api_url.as_deref().unwrap()
        ))
        .bearer_auth(token)
        .send()
        .await?
        .error_for_status()?;
    ensure!(
        result.content_length().unwrap_or(0) <= 1024 * 1024,
        "Unexpected project catalog size"
    );
    credential(id)?.set_password(token)?;
    save_connection(config, &connection)?;
    Ok(())
}

/// Same-machine pairing: Bind shows a code, its user approves, and the credential goes straight to the keychain.
pub fn pairing_secret() -> (String, String) {
    // Two v4 UUIDs give 244 random bits from the OS generator without another dependency.
    let secret = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let hash = format!("{:x}", Sha256::digest(secret.as_bytes()));
    (secret, hash)
}

#[derive(Debug, PartialEq)]
pub enum Claim {
    Pending,
    Approved(String),
    Denied,
    Expired,
}

pub fn claim_status(value: &Value) -> Result<Claim> {
    Ok(match value["status"].as_str() {
        Some("pending") => Claim::Pending,
        Some("approved") => Claim::Approved(
            value["token"]
                .as_str()
                .context("Bind approved without a credential")?
                .into(),
        ),
        Some("denied") => Claim::Denied,
        Some("expired") => Claim::Expired,
        _ => anyhow::bail!("Unexpected pairing response from Bind"),
    })
}

/// Start a pairing request; the secret stays with the caller and only its hash reaches Bind.
pub async fn connect_start(config: &Path, id: &str) -> Result<(Value, String)> {
    let connection = installation(config, id)?;
    health(&connection).await?;
    let (secret, hash) = pairing_secret();
    let response = client()?
        .post(format!(
            "{}/api/v1/pairing-requests",
            connection.api_url.as_deref().unwrap()
        ))
        .json(&json!({"client":"Probe","secretHash":hash}))
        .send()
        .await?
        .error_for_status()
        .context("This Bind version can't pair automatically; use a credential instead")?;
    let value: Value = serde_json::from_slice(&response_bytes(response, 65536).await?)?;
    uuid::Uuid::parse_str(value["id"].as_str().context("Missing pairing request id")?)?;
    ensure!(
        value["code"]
            .as_str()
            .is_some_and(|c| c.len() == 4 && c.chars().all(|c| c.is_ascii_digit())),
        "Unexpected pairing code from Bind"
    );
    Ok((
        json!({"id":value["id"],"code":value["code"],"expiresAt":value["expiresAt"]}),
        secret,
    ))
}

pub async fn connect_claim(config: &Path, id: &str, request: &str, secret: &str) -> Result<Claim> {
    let connection = installation(config, id)?;
    let request = uuid::Uuid::parse_str(request)?;
    let response = client()?
        .post(format!(
            "{}/api/v1/pairing-requests/{request}/claim",
            connection
                .api_url
                .as_deref()
                .context("Bind is not running")?
        ))
        .json(&json!({"secret":secret}))
        .send()
        .await?;
    ensure!(
        response.status() != reqwest::StatusCode::FORBIDDEN,
        "Bind rejected this pairing request"
    );
    let response = response.error_for_status()?;
    claim_status(&serde_json::from_slice(
        &response_bytes(response, 65536).await?,
    )?)
}

pub fn disconnect(config: &Path, id: &str) -> Result<()> {
    match credential(id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => {}
        Err(error) => return Err(error.into()),
    }
    let path = config.join("etl-connections").join(format!("{id}.json"));
    if path.exists() {
        std::fs::remove_file(path)?;
    }
    Ok(())
}

pub async fn get(config: &Path, id: &str, path: &str) -> Result<Value> {
    let connection = installation(config, id)?;
    health(&connection).await?;
    ensure!(
        path == "/api/v1/projects"
            || (path.starts_with("/api/v1/projects/") && path.ends_with("/publications/latest")),
        "Unsupported integration request"
    );
    let token = credential(id)?
        .get_password()
        .context("Pair Probe with this Bind installation first")?;
    let response = client()?
        .get(format!("{}{path}", connection.api_url.as_deref().unwrap()))
        .bearer_auth(token)
        .send()
        .await?
        .error_for_status()?;
    let bytes = response_bytes(response, 1024 * 1024).await?;
    Ok(serde_json::from_slice(&bytes)?)
}

pub fn cache(
    config: &Path,
    connection: &Installation,
    manifest: &PublishedProject,
) -> Result<EtlLink> {
    ensure!(
        manifest.format == "hdc-ingest-project"
            && manifest.version == 1
            && manifest.installation_id == connection.installation_id,
        "Unsupported publication or installation mismatch"
    );
    uuid::Uuid::parse_str(&manifest.project_id)?;
    uuid::Uuid::parse_str(&manifest.publication_id)?;
    ensure!(
        manifest.tables.len() <= 64,
        "Publication exceeds 64-table limit"
    );
    let path = config
        .join("etl-publications")
        .join(&manifest.installation_id)
        .join(&manifest.project_id)
        .join(format!("{}.json", manifest.publication_id));
    write_json(&path, manifest)?;
    Ok(EtlLink {
        version: 1,
        installation_id: manifest.installation_id.clone(),
        project_id: manifest.project_id.clone(),
        publication_id: manifest.publication_id.clone(),
        published_at: Some(manifest.published_at.clone()),
        data_root: connection.data_root.clone(),
        manifest_path: path.to_string_lossy().into(),
        follow: true,
    })
}

/// Open exact published versions even offline; never replace missing metadata with latest table heads.
pub async fn open_linked(config: &Path, mut workspace: Workspace) -> Result<Source> {
    let link = workspace
        .etl_link
        .as_ref()
        .context("Missing Bind link")?
        .clone();
    ensure!(link.version == 1, "Unsupported Probe link version");
    let cache_root = config
        .join("etl-publications")
        .canonicalize()
        .context("Cached publication is missing; reconnect to Bind")?;
    let path = PathBuf::from(&link.manifest_path)
        .canonicalize()
        .context("Cached publication is missing; reconnect to Bind")?;
    ensure!(
        path.starts_with(cache_root),
        "Publication cache escapes the application workspace"
    );
    let manifest: PublishedProject = source::read_json(&path)?;
    ensure!(
        manifest.version == 1
            && manifest.format == "hdc-ingest-project"
            && manifest.installation_id == link.installation_id
            && manifest.project_id == link.project_id
            && manifest.publication_id == link.publication_id,
        "Cached publication identity mismatch"
    );
    let root = PathBuf::from(&link.data_root)
        .canonicalize()
        .context("Bind data directory is unavailable")?;
    async fn tables(root: &Path, values: &[PublishedTable]) -> Result<Vec<Table>> {
        let mut result = Vec::new();
        for table in values {
            let relative = Path::new(&table.path);
            ensure!(
                !relative.is_absolute()
                    && relative
                        .components()
                        .all(|c| matches!(c, Component::Normal(_))),
                "Invalid publication table path"
            );
            let path = source::contained(root, &root.join(relative))?;
            let dataset = lance_csr::open_lance_dataset(
                path.to_str().context("Data path must be UTF-8")?,
                Some(table.version),
                &Default::default(),
            )
            .await?;
            let schema: arrow::datatypes::Schema = dataset.schema().into();
            result.push(Table {
                name: table.name.clone(),
                path: path.to_string_lossy().into(),
                version: table.version,
                rows: Some(dataset.count_rows(None).await?),
                fields: schema
                    .fields()
                    .iter()
                    .map(|f| crate::values::field(f))
                    .collect(),
            });
        }
        Ok(result)
    }
    let full = tables(&root, &manifest.tables).await?;
    let selected = if let Some(sample) = &manifest.sample {
        tables(&root, &sample.tables).await?
    } else {
        full.clone()
    };
    let mapping = if link.follow {
        manifest.mapping.clone()
    } else {
        workspace.mapping.clone().or(manifest.mapping.clone())
    };
    if let Some(mapping) = &mapping {
        source::validate_mapping(mapping, &selected)?;
    }
    workspace.mapping = mapping.clone();
    Ok(Source {
        session_id: uuid::Uuid::new_v4().to_string(),
        source_id: format!(
            "{:x}",
            Sha256::digest(
                format!(
                    "{}:{}:{}",
                    link.installation_id, link.project_id, link.publication_id
                )
                .as_bytes()
            )
        ),
        name: manifest.name,
        path: root
            .join("projects")
            .join(&link.project_id)
            .to_string_lossy()
            .into(),
        tables: selected,
        mapping,
        workspace,
        diagnostic: None,
        project: None,
        published_tables: Some(full),
        sample_scope: manifest.sample.map(|s| s.description),
        mapping_file: None,
    })
}

fn write_json(path: &Path, value: &impl Serialize) -> Result<()> {
    let parent = path.parent().context("Invalid metadata path")?;
    std::fs::create_dir_all(parent)?;
    let temporary = parent.join(format!(".{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| -> Result<()> {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)?;
        file.write_all(&serde_json::to_vec_pretty(value)?)?;
        file.sync_all()?;
        std::fs::rename(&temporary, path)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(temporary);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pairing_secret_is_random_hex_and_hash_matches() {
        let (secret, hash) = pairing_secret();
        let (other, _) = pairing_secret();
        assert_eq!(secret.len(), 64);
        assert!(secret.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(secret, other);
        assert_eq!(hash, format!("{:x}", Sha256::digest(secret.as_bytes())));
        assert_eq!(hash.len(), 64);
    }

    #[test]
    fn claim_responses_map_to_states() {
        assert_eq!(
            claim_status(&json!({"status":"pending"})).unwrap(),
            Claim::Pending
        );
        assert_eq!(
            claim_status(&json!({"status":"approved","token":"t"})).unwrap(),
            Claim::Approved("t".into())
        );
        assert_eq!(
            claim_status(&json!({"status":"denied"})).unwrap(),
            Claim::Denied
        );
        assert_eq!(
            claim_status(&json!({"status":"expired"})).unwrap(),
            Claim::Expired
        );
        assert!(claim_status(&json!({"status":"approved"})).is_err());
        assert!(claim_status(&json!({})).is_err());
    }

    #[tokio::test]
    async fn discovery_handles_absence_late_installs_multiple_offline_and_invalid_files(
    ) -> Result<()> {
        let temp = tempfile::tempdir()?;
        let config = temp.path().join("config");
        let directory = temp.path().join("instances");
        assert_eq!(
            discover_in(&config, &directory).await?["installations"]
                .as_array()
                .unwrap()
                .len(),
            0
        );
        std::fs::create_dir_all(&directory)?;
        for name in ["First", "Second"] {
            let installation = Installation {
                version: 1,
                installation_id: uuid::Uuid::new_v4().to_string(),
                name: name.into(),
                api_url: None,
                temporal_ui_url: None,
                data_root: temp.path().to_string_lossy().into(),
            };
            write_json(
                &directory.join(format!("{}.json", installation.installation_id)),
                &installation,
            )?;
        }
        std::fs::write(directory.join("malformed.json"), "{")?;
        std::fs::write(directory.join("future.json"), r#"{"version":2}"#)?;
        let result = discover_in(&config, &directory).await?;
        assert_eq!(result["installations"].as_array().unwrap().len(), 2);
        assert!(result["installations"]
            .as_array()
            .unwrap()
            .iter()
            .all(|i| i["online"] == false));
        assert_eq!(result["diagnostics"].as_array().unwrap().len(), 2);
        Ok(())
    }
    #[tokio::test]
    async fn selected_registry_persists_resolves_current_ports_and_resets() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let root = temp.path().canonicalize()?;
        let config = root.join("config");
        let directory = root.join("Registry with spaces · Δ");
        let service = crate::Service::new(root.clone(), config.clone())?;
        let selected = service
            .dispatch(json!({"op":"etl-registry-directory","directory":directory}))
            .await?;
        assert_eq!(selected["directory"], json!(directory));
        assert_eq!(selected["defaultDirectory"], json!(discovery_directory()?));
        assert!(!directory.exists());
        assert!(selected["installations"].as_array().unwrap().is_empty());
        std::fs::create_dir(&directory)?;
        let mut descriptor = Installation {
            version: 1,
            installation_id: uuid::Uuid::new_v4().to_string(),
            name: "Chosen installation".into(),
            api_url: None,
            temporal_ui_url: None,
            data_root: root.to_string_lossy().into(),
        };
        let file = directory.join(format!("{}.json", descriptor.installation_id));
        write_json(&file, &descriptor)?;
        write_json(&directory.join("wrong-name.json"), &descriptor)?;
        let reopened = crate::Service::new(root, config.clone())?;
        let result = reopened.dispatch(json!({"op":"etl-discover"})).await?;
        assert_eq!(result["directory"], json!(directory));
        assert_eq!(result["installations"].as_array().unwrap().len(), 1);
        assert_eq!(result["diagnostics"].as_array().unwrap().len(), 1);
        let mut fallback = descriptor.clone();
        fallback.name = "Stale imported descriptor".into();
        save_connection(&config, &fallback)?;
        descriptor.api_url = Some("http://127.0.0.1:49173".into());
        write_json(&file, &descriptor)?;
        assert_eq!(
            installation(&config, &descriptor.installation_id)?.api_url,
            descriptor.api_url
        );
        descriptor.api_url = Some("http://127.0.0.1:49174".into());
        write_json(&file, &descriptor)?;
        assert_eq!(
            installation(&config, &descriptor.installation_id)?.api_url,
            descriptor.api_url
        );
        for invalid in [
            json!("relative/registry"),
            json!(file),
            json!(123),
            json!(""),
        ] {
            assert!(reopened
                .dispatch(json!({"op":"etl-registry-directory","directory":invalid}))
                .await
                .is_err());
            assert_eq!(registry_directory(&config)?, directory);
        }
        let reset = reopened
            .dispatch(json!({"op":"etl-registry-directory","directory":null}))
            .await?;
        assert_eq!(reset["directory"], json!(discovery_directory()?));
        assert_eq!(registry_directory(&config)?, discovery_directory()?);
        Ok(())
    }

    #[test]
    fn only_literal_loopback_origins_can_receive_credentials() {
        for url in ["http://127.0.0.1:49173", "http://[::1]:49173/"] {
            assert!(local_url(url).is_ok())
        }
        for url in [
            "http://example.com",
            "http://localhost:8000",
            "http://user@127.0.0.1",
            "http://127.0.0.1/api",
            "file:///tmp/config",
        ] {
            assert!(local_url(url).is_err())
        }
    }
    #[test]
    fn imported_descriptors_are_versioned_and_non_secret() {
        let directory = tempfile::tempdir().unwrap();
        let installation = Installation {
            version: 1,
            installation_id: uuid::Uuid::new_v4().to_string(),
            name: "Test installation".into(),
            api_url: None,
            temporal_ui_url: None,
            data_root: directory.path().to_string_lossy().into(),
        };
        save_connection(directory.path(), &installation).unwrap();
        assert_eq!(
            read_installation(
                &directory
                    .path()
                    .join("etl-connections")
                    .join(format!("{}.json", installation.installation_id))
            )
            .unwrap()
            .installation_id,
            installation.installation_id
        );
        let mut invalid = installation;
        invalid.version = 2;
        assert!(invalid.validate().is_err());
    }
}
