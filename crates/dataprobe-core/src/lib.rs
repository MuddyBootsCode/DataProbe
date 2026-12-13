//! Read-only Lance exploration shared by desktop and HTTP hosts.
pub mod basemap;
pub mod embedding;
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

/// `~/.config/dataprobe` on Unix; the user's local application-data directory on Windows.
pub fn default_config_directory() -> anyhow::Result<std::path::PathBuf> {
    if cfg!(target_os = "windows") {
        Ok(dirs::data_local_dir()
            .ok_or_else(|| anyhow::anyhow!("Local application-data directory is unavailable"))?
            .join("HDC Labs/DataProbe"))
    } else {
        Ok(default_data_root()?.join(".config/dataprobe"))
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
            assert_eq!(config, home.join(".config/dataprobe"));
        }
    }
}

pub mod visual;

pub mod discovery;
