//! The Map layout's basemap: the bundled world map or one chosen local `.pmtiles` file.
//!
//! Hosts serve byte ranges of that one file and nothing else; the page never names a path to read.
use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Serialize};
use std::{
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
};

/// The largest range one request may read. PMTiles clients ask for 16 KiB headers and single tiles.
pub const MAX_RANGE: u64 = 16 * 1024 * 1024;
const MAGIC: &[u8; 7] = b"PMTiles";

/// The saved choice; no path means the bundled world map.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct MapChoice {
    pub path: Option<PathBuf>,
}

/// What the Settings dialog and the Map layout show about the current basemap.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MapFile {
    pub path: Option<String>,
    pub name: String,
    pub bundled: bool,
    pub available: bool,
    pub size: Option<u64>,
    pub modified: Option<u64>,
    pub error: Option<String>,
}

/// A readable PMTiles v3 archive: an absolute path to a regular `.pmtiles` file with the PMTiles magic.
pub fn check_pmtiles(path: &Path) -> Result<PathBuf> {
    ensure!(path.is_absolute(), "Choose the map file by its full path");
    ensure!(
        path.extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("pmtiles")),
        "Choose a .pmtiles map file"
    );
    let path = path
        .canonicalize()
        .with_context(|| format!("Map file {} does not exist", path.display()))?;
    ensure!(path.is_file(), "The map file must be a regular file");
    let mut header = [0u8; 8];
    std::fs::File::open(&path)
        .and_then(|mut f| f.read_exact(&mut header))
        .context("The map file is too short to be a PMTiles archive")?;
    ensure!(
        &header[..7] == MAGIC,
        "The map file is not a PMTiles archive"
    );
    ensure!(
        header[7] == 3,
        "The map file is PMTiles version {}; DataProbe reads version 3",
        header[7]
    );
    Ok(path)
}

/// Describe a basemap without failing: a missing or broken file is reported, not raised.
pub fn describe(path: Option<&Path>, bundled: bool) -> MapFile {
    let name = path
        .and_then(|p| p.file_name())
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "Bundled world map".into());
    let checked = path
        .context("This build has no bundled world map")
        .and_then(check_pmtiles);
    let metadata = checked
        .as_ref()
        .ok()
        .and_then(|p| std::fs::metadata(p).ok());
    MapFile {
        path: (!bundled)
            .then(|| path.map(|p| p.to_string_lossy().into_owned()))
            .flatten(),
        name,
        bundled,
        available: metadata.is_some(),
        size: metadata.as_ref().map(|m| m.len()),
        modified: metadata
            .as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64),
        error: checked.err().map(|e| format!("{e:#}")),
    }
}

/// Size and modification time in milliseconds, as `MapFile` reports them: `<size>-<modified>`.
/// A reader that opened one file sends it with every range, so it never gets bytes of another.
pub fn revision(metadata: &std::fs::Metadata) -> String {
    let modified = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64);
    format!("{}-{modified}", metadata.len())
}

/// The map file is no longer the one the reader opened.
#[derive(Debug)]
pub struct Changed;

impl std::fmt::Display for Changed {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("The map file changed after the map opened it")
    }
}

impl std::error::Error for Changed {}

/// Read `length` bytes from `offset`, shortened at the end of the file. With `revision`, the
/// read fails with [`Changed`] unless the file still has that revision.
pub fn read_range(
    path: &Path,
    offset: u64,
    length: u64,
    revision: Option<&str>,
) -> Result<Vec<u8>> {
    ensure!(
        (1..=MAX_RANGE).contains(&length),
        "A map range must be 1 byte to 16 MiB"
    );
    let mut file = std::fs::File::open(path).context("The map file cannot be opened")?;
    let metadata = file.metadata()?;
    if revision.is_some_and(|r| r != self::revision(&metadata)) {
        return Err(Changed.into());
    }
    let size = metadata.len();
    ensure!(
        offset < size,
        "The map range starts past the end of the file"
    );
    let length = length.min(size - offset);
    file.seek(SeekFrom::Start(offset))?;
    let mut bytes = vec![0; length as usize];
    file.read_exact(&mut bytes)?;
    Ok(bytes)
}

/// One HTTP byte range (`bytes=a-b`, `bytes=a-` or `bytes=-n`) as an inclusive span within `size`.
/// Multiple ranges and anything malformed are refused.
pub fn parse_range(header: &str, size: u64) -> Option<(u64, u64)> {
    let spec = header.trim().strip_prefix("bytes=")?;
    if spec.contains(',') || size == 0 {
        return None;
    }
    let (start, end) = spec.split_once('-')?;
    let (start, end) = match (start.trim(), end.trim()) {
        ("", suffix) => {
            let n: u64 = suffix.parse().ok()?;
            if n == 0 {
                return None;
            }
            (size.saturating_sub(n), size - 1)
        }
        (start, "") => (start.parse().ok()?, size - 1),
        (start, end) => (start.parse().ok()?, end.parse::<u64>().ok()?.min(size - 1)),
    };
    (start <= end && start < size && end - start < MAX_RANGE).then_some((start, end))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn archive(dir: &Path, name: &str, version: u8) -> PathBuf {
        let path = dir.join(name);
        let mut bytes = b"PMTiles".to_vec();
        bytes.push(version);
        bytes.extend((0..120u8).collect::<Vec<_>>());
        std::fs::write(&path, bytes).unwrap();
        path
    }

    #[test]
    fn accepts_only_pmtiles_version_3_files() {
        let dir = tempfile::tempdir().unwrap();
        assert!(check_pmtiles(&archive(dir.path(), "world.pmtiles", 3)).is_ok());
        assert!(check_pmtiles(&archive(dir.path(), "WORLD.PMTILES", 3)).is_ok());
        let old = check_pmtiles(&archive(dir.path(), "old.pmtiles", 2)).unwrap_err();
        assert!(old.to_string().contains("version 2"));
        let named = archive(dir.path(), "world.mbtiles", 3);
        assert!(check_pmtiles(&named).is_err());
        let text = dir.path().join("notes.pmtiles");
        std::fs::write(&text, "not a map at all").unwrap();
        assert!(check_pmtiles(&text).is_err());
        assert!(check_pmtiles(Path::new("relative.pmtiles")).is_err());
        assert!(check_pmtiles(&dir.path().join("missing.pmtiles")).is_err());
        std::fs::create_dir(dir.path().join("folder.pmtiles")).unwrap();
        assert!(check_pmtiles(&dir.path().join("folder.pmtiles")).is_err());
    }

    #[test]
    fn describes_missing_and_present_files() {
        let dir = tempfile::tempdir().unwrap();
        let none = describe(None, true);
        assert!(!none.available && none.bundled && none.error.is_some());
        let path = archive(dir.path(), "region.pmtiles", 3);
        let found = describe(Some(&path), false);
        assert!(found.available && !found.bundled);
        assert_eq!(found.size, Some(128));
        assert_eq!(found.name, "region.pmtiles");
        assert_eq!(found.path.as_deref(), path.to_str());
        let bundled = describe(Some(&path), true);
        assert_eq!(bundled.path, None, "the bundled path is not shown");
    }

    #[test]
    fn reads_ranges_inside_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = archive(dir.path(), "a.pmtiles", 3);
        assert_eq!(read_range(&path, 0, 7, None).unwrap(), b"PMTiles");
        assert_eq!(read_range(&path, 8, 3, None).unwrap(), vec![0, 1, 2]);
        assert_eq!(read_range(&path, 126, 50, None).unwrap(), vec![118, 119]);
        assert!(read_range(&path, 128, 1, None).is_err());
        assert!(read_range(&path, 0, 0, None).is_err());
        assert!(read_range(&path, 0, MAX_RANGE + 1, None).is_err());
        let current = revision(&std::fs::metadata(&path).unwrap());
        assert_eq!(read_range(&path, 0, 7, Some(&current)).unwrap(), b"PMTiles");
        let stale = read_range(&path, 0, 7, Some("1-2")).unwrap_err();
        assert!(stale.downcast_ref::<Changed>().is_some());
    }

    #[test]
    fn parses_single_byte_ranges() {
        assert_eq!(parse_range("bytes=0-16383", 1000), Some((0, 999)));
        assert_eq!(parse_range("bytes=10-19", 1000), Some((10, 19)));
        assert_eq!(parse_range("bytes=990-", 1000), Some((990, 999)));
        assert_eq!(parse_range("bytes=-10", 1000), Some((990, 999)));
        assert_eq!(parse_range("bytes=-5000", 1000), Some((0, 999)));
        assert_eq!(parse_range("bytes=1000-1001", 1000), None);
        assert_eq!(parse_range("bytes=20-10", 1000), None);
        assert_eq!(parse_range("bytes=0-1,5-6", 1000), None);
        assert_eq!(parse_range("bytes=-0", 1000), None);
        assert_eq!(parse_range("items=0-1", 1000), None);
        assert_eq!(parse_range("bytes=a-b", 1000), None);
        assert_eq!(parse_range("bytes=0-1", 0), None);
        assert_eq!(
            parse_range(&format!("bytes=0-{}", MAX_RANGE), u64::MAX),
            None,
            "a range over 16 MiB is refused"
        );
    }
}
