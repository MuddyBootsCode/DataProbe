//! `--describe` and `--check`, the commands for writing `probe.json` without opening the app.
use std::{path::Path, process::Command};

fn server(args: &[&str], root: &Path) -> std::process::Output {
    Command::new(env!("CARGO_BIN_EXE_dataprobe-server"))
        .args(args)
        .env("PROBE_ROOT", root)
        .output()
        .unwrap()
}

#[test]
fn describe_and_check_the_demo_descriptor() {
    let temp = tempfile::tempdir().unwrap();
    assert!(server(&["--generate-demo"], temp.path()).status.success());
    let demo = temp.path().join("demo");
    let dir = demo.to_str().unwrap();

    let described = server(&["--describe", dir], temp.path());
    assert!(described.status.success());
    let value: serde_json::Value = serde_json::from_slice(&described.stdout).unwrap();
    assert_eq!(value["descriptor"], "probe.json");
    let knows = (value["tables"].as_array().unwrap().iter())
        .find(|t| t["name"] == "knows")
        .unwrap();
    assert!(knows["fields"]
        .as_array()
        .unwrap()
        .iter()
        .any(|f| f["name"] == "edge_id"));

    let checked = server(&["--check", dir], temp.path());
    assert!(checked.status.success());
    assert!(String::from_utf8_lossy(&checked.stdout).contains("probe.json is valid"));

    let descriptor = demo.join("probe.json");
    let text = std::fs::read_to_string(&descriptor).unwrap();
    // Both key columns are Int64, so only the data check notices papers pointing at projects.
    let wrong_type = text.replace("\"targetType\": \"Paper\"", "\"targetType\": \"Project\"");
    assert_ne!(wrong_type, text);
    std::fs::write(&descriptor, wrong_type).unwrap();
    let failed = server(&["--check", dir], temp.path());
    assert!(!failed.status.success());
    assert!(String::from_utf8_lossy(&failed.stderr)
        .contains("`authored.dst`: 16 of 16 values are not in `projects.id`"));

    std::fs::write(&descriptor, text.replacen("edge_id", "edge_uid", 1)).unwrap();
    let failed = server(&["--check", dir], temp.path());
    assert!(!failed.status.success());
    assert!(String::from_utf8_lossy(&failed.stderr).contains("knows has no column edge_uid"));

    std::fs::remove_file(&descriptor).unwrap();
    assert!(!server(&["--check", dir], temp.path()).status.success());
}
