//! Read-only Lance exploration shared by desktop and HTTP hosts.
pub mod etl;
pub mod expand;
pub mod fixture;
pub mod inspection;
pub mod model;
pub mod query;
pub mod service;
pub mod source;
pub mod values;

pub use service::Service;

/// Preserve existing Unix workspaces and use the user's platform data directory on Windows.
pub fn default_config_directory() -> anyhow::Result<std::path::PathBuf> {
    if cfg!(target_os = "windows") {
        let legacy = default_data_root()?.join(".config/hdc-graph-explorer");
        if legacy.is_dir() {
            return Ok(legacy);
        }
        Ok(dirs::data_local_dir()
            .ok_or_else(|| anyhow::anyhow!("Local application-data directory is unavailable"))?
            .join("HDC Labs/Graph Explorer"))
    } else {
        Ok(default_data_root()?.join(".config/hdc-graph-explorer"))
    }
}

/// Native installs must never use the read-only installation directory as a data root.
pub fn default_data_root() -> anyhow::Result<std::path::PathBuf> {
    dirs::home_dir().ok_or_else(|| anyhow::anyhow!("User home directory is unavailable"))
}

#[cfg(test)]
mod platform_defaults {
    #[test]
    fn defaults_are_absolute_and_user_scoped() {
        let home = super::default_data_root().unwrap();
        let config = super::default_config_directory().unwrap();
        assert!(home.is_absolute() && config.is_absolute());
        if !cfg!(target_os = "windows") {
            assert_eq!(config, home.join(".config/hdc-graph-explorer"));
        }
    }
}

pub mod visual;
