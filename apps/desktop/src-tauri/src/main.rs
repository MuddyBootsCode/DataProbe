#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]
//! Native host supplies only transport and source selection to the shared explorer.
use explorer_core::Service;
use std::{io::Write, path::PathBuf, sync::Mutex};
use tauri::{Emitter, Manager};
use tauri_plugin_deep_link::DeepLinkExt;

/// probe:// links from Bind, held until the window drains them so a link that launched the app is not lost.
#[derive(Default)]
struct Links(Mutex<Vec<String>>);

#[tauri::command]
fn take_links(links: tauri::State<Links>) -> Vec<String> {
    std::mem::take(&mut *links.0.lock().unwrap())
}

#[tauri::command]
fn read_project_json_file(path: String) -> Result<String, String> {
    let path = PathBuf::from(path);
    if path.extension().is_none_or(|extension| extension != "json") {
        return Err("Choose a .json project file".into());
    }
    if std::fs::metadata(&path)
        .map_err(|error| error.to_string())?
        .len()
        > 1_048_576
    {
        return Err("Project JSON exceeds 1 MiB".into());
    }
    std::fs::read_to_string(path).map_err(|error| error.to_string())
}

#[tauri::command]
fn write_project_json_file(path: String, contents: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    if path.extension().is_none_or(|extension| extension != "json") {
        return Err("Choose a .json project file".into());
    }
    if contents.len() > 1_048_576 {
        return Err("Project JSON exceeds 1 MiB".into());
    }
    let temp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| -> std::io::Result<()> {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        file.write_all(contents.as_bytes())?;
        file.sync_all()?;
        std::fs::rename(&temp, path)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(temp);
    }
    result.map_err(|error| error.to_string())
}

/// Export only inert local document formats selected through the native save dialog.
#[tauri::command]
fn write_local_document(path: String, contents: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    if !path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| matches!(e, "html" | "svg" | "csv" | "json"))
    {
        return Err("Choose HTML, SVG, CSV or JSON".into());
    }
    if contents.len() > 16 * 1024 * 1024 {
        return Err("Document exceeds 16 MiB".into());
    }
    let temporary = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| -> std::io::Result<()> {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)?;
        file.write_all(contents.as_bytes())?;
        file.sync_all()?;
        std::fs::rename(&temporary, path)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(temporary);
    }
    result.map_err(|e| e.to_string())
}

#[tauri::command]
async fn explorer_rpc(
    service: tauri::State<'_, Service>,
    request: serde_json::Value,
) -> Result<serde_json::Value, String> {
    service
        .dispatch(request)
        .await
        .map_err(|e| format!("{e:#}"))
}

/// Smoke-test the built native executable against real temporary Lance data without a window.
fn desktop_self_test() -> Result<(), Box<dyn std::error::Error>> {
    for directory in [
        explorer_core::default_data_root()?,
        explorer_core::default_config_directory()?,
        explorer_core::etl::discovery_directory()?,
    ] {
        if !directory.is_absolute() {
            return Err("Packaged platform paths must be absolute".into());
        }
    }
    let scratch =
        std::env::temp_dir().join(format!("graph-explorer-self-test-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&scratch)?;
    let exported = scratch.join("local-output.html");
    write_local_document(
        exported.to_string_lossy().into_owned(),
        "<!doctype html><title>Local output</title>".into(),
    )?;
    if !std::fs::read_to_string(&exported)?.contains("Local output")
        || write_local_document(
            scratch.join("bad.exe").to_string_lossy().into_owned(),
            "rejected".into(),
        )
        .is_ok()
    {
        return Err("Native document export validation failed".into());
    }
    let result = tokio::runtime::Runtime::new()?.block_on(async {
        explorer_core::fixture::generate(&scratch.join("demo")).await?;
        let service = Service::new(scratch.clone(), scratch.join("config"))?;
        let opened = service
            .dispatch(serde_json::json!({"op":"open","path":scratch.join("demo")}))
            .await?;
        let graph = service
            .dispatch(serde_json::json!({"op":"sample","sessionId":opened["sessionId"]}))
            .await?;
        if graph["nodes"].as_array().is_none_or(Vec::is_empty) {
            return Err(anyhow::anyhow!("Packaged graph sample is empty"));
        }
        let queried = service
            .dispatch(
                serde_json::json!({"op":"query","sessionId":opened["sessionId"],
                "requestId":"installer-self-test","query":"MATCH (n:Person) RETURN n LIMIT 1"}),
            )
            .await?;
        if queried["graph"]["nodes"]
            .as_array()
            .is_none_or(Vec::is_empty)
        {
            return Err(anyhow::anyhow!("Packaged query worker returned no nodes"));
        }
        Ok::<_, anyhow::Error>(())
    });
    // Windows can retain mmap handles until runtime shutdown; the runner owns this temporary tree.
    let _ = std::fs::remove_dir_all(&scratch);
    result?;
    println!(
        "DESKTOP_SELF_TEST_OK Probe {} {}",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::ARCH
    );
    Ok(())
}

fn main() {
    explorer_core::apply_env_aliases();
    if std::env::args().any(|a| a == "--self-test") {
        if let Err(error) = desktop_self_test() {
            eprintln!("{error}");
            std::process::exit(1);
        }
        return;
    }
    if std::env::args().any(|a| a == "--review-worker") {
        if let Err(e) = tokio::runtime::Runtime::new()
            .expect("review runtime")
            .block_on(explorer_core::discovery::worker_main())
        {
            eprintln!("{e:#}");
            std::process::exit(1);
        }
        return;
    }
    if std::env::args().any(|a| a == "--query-worker") {
        let runtime = tokio::runtime::Runtime::new().expect("query runtime");
        if let Err(e) = runtime.block_on(explorer_core::query::worker_main()) {
            eprintln!("{e:#}");
            std::process::exit(1);
        }
        return;
    }
    let root = std::env::var_os("GRAPH_EXPLORER_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            explorer_core::default_data_root().expect("resolve user home directory")
        });
    let config = std::env::var_os("GRAPH_EXPLORER_CONFIG")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            explorer_core::default_config_directory().expect("resolve user workspace directory")
        });
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_deep_link::init())
        .manage(Service::new(root, config).expect("initialize graph workspace"))
        .manage(Links::default())
        .setup(|app| {
            let queue = |app: &tauri::AppHandle, urls: Vec<String>| {
                if urls.is_empty() {
                    return;
                }
                app.state::<Links>().0.lock().unwrap().extend(urls);
                let _ = app.emit("probe-link", ());
            };
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                queue(app.handle(), urls.iter().map(|u| u.to_string()).collect());
            }
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                queue(
                    &handle,
                    event.urls().iter().map(|u| u.to_string()).collect(),
                );
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            explorer_rpc,
            take_links,
            read_project_json_file,
            write_project_json_file,
            write_local_document
        ])
        .on_page_load(|_, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                println!("GRAPH_EXPLORER_DESKTOP_READY");
            }
        })
        .run(tauri::generate_context!())
        .expect("run Probe");
}
