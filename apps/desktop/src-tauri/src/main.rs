//! Native host supplies only transport and source selection to the shared explorer.
use explorer_core::Service;
use std::path::PathBuf;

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

fn main() {
    if std::env::args().any(|a| a == "--query-worker") {
        let runtime = tokio::runtime::Runtime::new().expect("query runtime");
        if let Err(e) = runtime.block_on(explorer_core::query::worker_main()) {
            eprintln!("{e:#}");
            std::process::exit(1);
        }
        return;
    }
    let root = PathBuf::from(
        std::env::var("GRAPH_EXPLORER_ROOT")
            .unwrap_or_else(|_| std::env::var("HOME").unwrap_or(".".into())),
    );
    let config = PathBuf::from(std::env::var("GRAPH_EXPLORER_CONFIG").unwrap_or_else(|_| {
        format!(
            "{}/.config/hdc-graph-explorer",
            std::env::var("HOME").unwrap_or(".".into())
        )
    }));
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Service::new(root, config).expect("initialize graph workspace"))
        .invoke_handler(tauri::generate_handler![explorer_rpc])
        .on_page_load(|_, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                println!("GRAPH_EXPLORER_DESKTOP_READY");
            }
        })
        .run(tauri::generate_context!())
        .expect("run graph explorer");
}
