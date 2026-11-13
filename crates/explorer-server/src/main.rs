//! Same-origin loopback host for the shared React explorer.
use anyhow::Context;
use axum::{
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use explorer_core::Service;
use serde_json::{json, Value};
use std::{path::PathBuf, sync::Arc};
use tower_http::services::ServeDir;

struct App {
    service: Service,
    token: String,
    host: String,
    started: std::time::SystemTime,
}

/// A rebuilt executable on disk means this process is serving an older build than the checkout.
fn outdated(started: std::time::SystemTime) -> bool {
    std::env::current_exe()
        .and_then(std::fs::metadata)
        .and_then(|m| m.modified())
        .is_ok_and(|modified| modified > started)
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    explorer_core::apply_env_aliases();
    if std::env::args().any(|a| a == "--review-worker") {
        return explorer_core::discovery::worker_main().await;
    }
    if std::env::args().any(|a| a == "--query-worker") {
        return explorer_core::query::worker_main().await;
    }
    let args: Vec<String> = std::env::args().collect();
    if let Some(i) = args
        .iter()
        .position(|a| a == "--describe" || a == "--check")
    {
        let directory = PathBuf::from(
            args.get(i + 1)
                .with_context(|| format!("{} needs a directory of Lance tables", args[i]))?,
        );
        if args[i] == "--describe" {
            let (tables, descriptor) = explorer_core::source::describe(&directory).await?;
            let descriptor =
                descriptor.and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned()));
            println!(
                "{}",
                serde_json::to_string_pretty(&json!({"tables": tables, "descriptor": descriptor}))?
            );
        } else {
            let file = explorer_core::source::check_descriptor(&directory).await?;
            println!("{} is valid", file.display());
        }
        return Ok(());
    }
    let root =
        PathBuf::from(std::env::var("GRAPH_EXPLORER_ROOT").unwrap_or(".runtime/data".into()));
    if std::env::args().any(|a| a == "--generate-demo") {
        explorer_core::fixture::generate(&root.join("demo")).await?;
        explorer_core::fixture::interaction_demo(&root.join("interaction-demo")).await?;
        println!("Demo ready: {}", root.join("demo").display());
        return Ok(());
    }
    let config = std::env::var_os("GRAPH_EXPLORER_CONFIG")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            explorer_core::default_config_directory().expect("resolve user workspace directory")
        });
    let port = std::env::var("GRAPH_EXPLORER_PORT").unwrap_or("3917".into());
    let host = format!("127.0.0.1:{port}");
    let app = Arc::new(App {
        service: Service::new(root, config)?,
        token: uuid::Uuid::new_v4().to_string(),
        host: host.clone(),
        started: std::time::SystemTime::now(),
    });
    let routes = Router::new()
        .route(
            "/api/health",
            get(|| async { Json(json!({"status":"ok","version":env!("CARGO_PKG_VERSION")})) }),
        )
        .route("/api/session", get(session))
        .route("/api/rpc", post(rpc))
        .layer(DefaultBodyLimit::max(1024 * 1024))
        .fallback_service(ServeDir::new("dist").append_index_html_on_directories(true))
        .with_state(app);
    let listener = tokio::net::TcpListener::bind(&host).await?;
    println!("Probe ready at http://{host}");
    axum::serve(listener, routes)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}

fn allowed(headers: &HeaderMap, app: &App) -> bool {
    let host = headers.get("host").and_then(|v| v.to_str().ok());
    let origin = headers.get("origin").and_then(|v| v.to_str().ok());
    let expected = format!("http://{}", app.host);
    host == Some(app.host.as_str()) && origin.is_none_or(|o| o == expected)
}

async fn session(State(app): State<Arc<App>>, headers: HeaderMap) -> impl IntoResponse {
    if !allowed(&headers, &app) {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({"error":"Origin not allowed"})),
        );
    }
    (
        StatusCode::OK,
        Json(json!({"token":app.token,"root":app.service.root,"outdated":outdated(app.started)})),
    )
}

async fn rpc(
    State(app): State<Arc<App>>,
    headers: HeaderMap,
    Json(request): Json<Value>,
) -> impl IntoResponse {
    if !allowed(&headers, &app)
        || headers
            .get("x-explorer-token")
            .and_then(|v| v.to_str().ok())
            != Some(app.token.as_str())
    {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({"error":"Session credential or origin is invalid"})),
        );
    }
    match app.service.dispatch(request).await {
        Ok(value) => (StatusCode::OK, Json(value)),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(json!({"error":format!("{e:#}")})),
        ),
    }
}
