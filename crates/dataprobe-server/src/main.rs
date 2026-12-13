//! Same-origin loopback host for the shared React app.
use anyhow::Context;
use axum::{
    extract::{DefaultBodyLimit, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use dataprobe_core::Service;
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
    if std::env::args().any(|a| a == "--review-worker") {
        return dataprobe_core::discovery::worker_main().await;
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
            let (tables, descriptor) = dataprobe_core::source::describe(&directory).await?;
            let descriptor =
                descriptor.and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned()));
            println!(
                "{}",
                serde_json::to_string_pretty(&json!({"tables": tables, "descriptor": descriptor}))?
            );
        } else {
            let file = dataprobe_core::source::check_descriptor(&directory).await?;
            println!("{} is valid", file.display());
        }
        return Ok(());
    }
    let root = PathBuf::from(std::env::var("PROBE_ROOT").unwrap_or(".runtime/data".into()));
    let config = std::env::var_os("PROBE_CONFIG")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            dataprobe_core::default_config_directory().expect("resolve user workspace directory")
        });
    if std::env::args().any(|a| a == "--generate-demo") {
        dataprobe_core::fixture::generate(&root.join("demo")).await?;
        dataprobe_core::service::refresh_interaction_demo(&root.join("interaction-demo"), &config)
            .await?;
        println!("Demo ready: {}", root.join("demo").display());
        return Ok(());
    }
    let port = std::env::var("PROBE_PORT").unwrap_or("3917".into());
    let host = format!("127.0.0.1:{port}");
    let service = Service::new(root, config)?;
    // The checkout's world map; PROBE_BASEMAP names another one, as an installer layout might.
    service.set_bundled_map(Some(
        std::env::var_os("PROBE_BASEMAP")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(DEFAULT_BASEMAP))
            .canonicalize()
            .unwrap_or_else(|_| PathBuf::from(DEFAULT_BASEMAP)),
    ));
    let app = Arc::new(App {
        service,
        token: uuid::Uuid::new_v4().to_string(),
        host: host.clone(),
        started: std::time::SystemTime::now(),
    });
    let routes = router(app);
    let listener = tokio::net::TcpListener::bind(&host).await?;
    println!("DataProbe ready at http://{host}");
    axum::serve(listener, routes)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}

/// The bundled low-detail world map, relative to the checkout the server runs from.
const DEFAULT_BASEMAP: &str = "assets/basemap/world.pmtiles";

fn router(app: Arc<App>) -> Router {
    Router::new()
        .route(
            "/api/health",
            get(|| async { Json(json!({"status":"ok","version":env!("CARGO_PKG_VERSION")})) }),
        )
        .route("/api/session", get(session))
        .route("/api/rpc", post(rpc))
        .route("/api/map-file", get(map_range))
        .layer(DefaultBodyLimit::max(1024 * 1024))
        .fallback_service(ServeDir::new("dist").append_index_html_on_directories(true))
        .with_state(app)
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

fn credentialed(headers: &HeaderMap, app: &App) -> bool {
    allowed(headers, app)
        && headers.get("x-probe-token").and_then(|v| v.to_str().ok()) == Some(app.token.as_str())
}

/// One byte range of the bundled or chosen basemap: the only file this route reads, under the
/// same loopback host, origin and session checks as `/api/rpc`.
async fn map_range(State(app): State<Arc<App>>, headers: HeaderMap) -> Response {
    if !credentialed(&headers, &app) {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({"error":"Session credential or origin is invalid"})),
        )
            .into_response();
    }
    let path = match app.service.map_path() {
        Ok(path) => path,
        Err(e) => {
            return (
                StatusCode::NOT_FOUND,
                Json(json!({"error": format!("{e:#}")})),
            )
                .into_response()
        }
    };
    let range = headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    let revision = headers
        .get(header::IF_MATCH)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.trim().trim_matches('"').to_owned());
    let read = tokio::task::spawn_blocking(move || -> anyhow::Result<_> {
        let size = std::fs::metadata(&path)?.len();
        let Some((start, end)) = range
            .as_deref()
            .and_then(|r| dataprobe_core::basemap::parse_range(r, size))
        else {
            return Ok(Err(size));
        };
        let bytes = dataprobe_core::basemap::read_range(
            &path,
            start,
            end - start + 1,
            revision.as_deref(),
        )?;
        Ok(Ok((start, end, size, bytes)))
    })
    .await;
    match read {
        Ok(Ok(Ok((start, end, size, bytes)))) => (
            StatusCode::PARTIAL_CONTENT,
            [
                (header::CONTENT_TYPE, "application/octet-stream".to_string()),
                (header::CONTENT_RANGE, format!("bytes {start}-{end}/{size}")),
                (header::CACHE_CONTROL, "no-store".to_string()),
            ],
            bytes,
        )
            .into_response(),
        // Whole-file reads are refused: a map file can be many gigabytes.
        Ok(Ok(Err(size))) => (
            StatusCode::RANGE_NOT_SATISFIABLE,
            [(header::CONTENT_RANGE, format!("bytes */{size}"))],
        )
            .into_response(),
        Ok(Err(e)) => (
            if e.downcast_ref::<dataprobe_core::basemap::Changed>()
                .is_some()
            {
                StatusCode::PRECONDITION_FAILED
            } else {
                StatusCode::INTERNAL_SERVER_ERROR
            },
            Json(json!({"error": format!("{e:#}")})),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({"error": e.to_string()})),
        )
            .into_response(),
    }
}

async fn rpc(
    State(app): State<Arc<App>>,
    headers: HeaderMap,
    Json(request): Json<Value>,
) -> impl IntoResponse {
    if !credentialed(&headers, &app) {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({"error":"Session credential or origin is invalid"})),
        );
    }
    match app.service.dispatch(request).await {
        Ok(value) => (StatusCode::OK, Json(value)),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(dataprobe_core::query::error_body(&e)),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{body::Body, http::Request};
    use tower::ServiceExt;

    struct Fixture {
        _dir: tempfile::TempDir,
        app: Arc<App>,
        map: PathBuf,
    }

    fn fixture() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("root");
        std::fs::create_dir(&root).unwrap();
        let map = dir.path().join("world.pmtiles");
        let mut bytes = b"PMTiles\x03".to_vec();
        bytes.extend(0..=255u8);
        std::fs::write(&map, bytes).unwrap();
        std::fs::write(root.join("secret.txt"), "not served").unwrap();
        let service = Service::new(root, dir.path().join("config")).unwrap();
        service.set_bundled_map(Some(map.clone()));
        let app = Arc::new(App {
            service,
            token: "token".into(),
            host: "127.0.0.1:3917".into(),
            started: std::time::SystemTime::now(),
        });
        Fixture {
            _dir: dir,
            app,
            map,
        }
    }

    fn request(range: Option<&str>, token: Option<&str>, origin: Option<&str>) -> Request<Body> {
        let mut builder = Request::get("/api/map-file").header("host", "127.0.0.1:3917");
        if let Some(range) = range {
            builder = builder.header("range", range);
        }
        if let Some(token) = token {
            builder = builder.header("x-probe-token", token);
        }
        if let Some(origin) = origin {
            builder = builder.header("origin", origin);
        }
        builder.body(Body::empty()).unwrap()
    }

    async fn send(app: &Arc<App>, request: Request<Body>) -> (StatusCode, HeaderMap, Vec<u8>) {
        let response = router(app.clone()).oneshot(request).await.unwrap();
        let status = response.status();
        let headers = response.headers().clone();
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        (status, headers, body.to_vec())
    }

    #[tokio::test]
    async fn serves_byte_ranges_of_the_map_file() {
        let f = fixture();
        let (status, headers, body) =
            send(&f.app, request(Some("bytes=0-7"), Some("token"), None)).await;
        assert_eq!(status, StatusCode::PARTIAL_CONTENT);
        assert_eq!(body, b"PMTiles\x03");
        assert_eq!(headers[header::CONTENT_RANGE], "bytes 0-7/264");
        let (status, _, body) = send(
            &f.app,
            request(
                Some("bytes=260-"),
                Some("token"),
                Some("http://127.0.0.1:3917"),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::PARTIAL_CONTENT);
        assert_eq!(body, vec![252, 253, 254, 255]);
    }

    #[tokio::test]
    async fn refuses_requests_without_the_session_or_from_other_origins() {
        let f = fixture();
        for request in [
            request(Some("bytes=0-7"), None, None),
            request(Some("bytes=0-7"), Some("wrong"), None),
            request(
                Some("bytes=0-7"),
                Some("token"),
                Some("http://evil.example"),
            ),
            Request::get("/api/map-file")
                .header("host", "evil.example:3917")
                .header("x-probe-token", "token")
                .header("range", "bytes=0-7")
                .body(Body::empty())
                .unwrap(),
        ] {
            let (status, _, body) = send(&f.app, request).await;
            assert_eq!(status, StatusCode::FORBIDDEN);
            assert!(!body.starts_with(b"PMTiles"));
        }
    }

    #[tokio::test]
    async fn refuses_reads_of_a_file_that_changed_since_the_map_opened_it() {
        let f = fixture();
        let opened = dataprobe_core::basemap::revision(&std::fs::metadata(&f.map).unwrap());
        let mut fresh = request(Some("bytes=0-7"), Some("token"), None);
        fresh
            .headers_mut()
            .insert(header::IF_MATCH, format!("\"{opened}\"").parse().unwrap());
        let (status, _, body) = send(&f.app, fresh).await;
        assert_eq!(status, StatusCode::PARTIAL_CONTENT);
        assert_eq!(body, b"PMTiles\x03");
        let mut stale = request(Some("bytes=0-7"), Some("token"), None);
        stale
            .headers_mut()
            .insert(header::IF_MATCH, "\"1-2\"".parse().unwrap());
        let (status, _, body) = send(&f.app, stale).await;
        assert_eq!(status, StatusCode::PRECONDITION_FAILED);
        assert!(!body.starts_with(b"PMTiles"));
    }

    #[tokio::test]
    async fn refuses_whole_file_and_malformed_ranges() {
        let f = fixture();
        for range in [
            None,
            Some("bytes=0-1,4-5"),
            Some("bytes=9000-"),
            Some("lines=1-2"),
        ] {
            let (status, headers, _) = send(&f.app, request(range, Some("token"), None)).await;
            assert_eq!(status, StatusCode::RANGE_NOT_SATISFIABLE, "{range:?}");
            assert_eq!(headers[header::CONTENT_RANGE], "bytes */264");
        }
    }

    #[tokio::test]
    async fn serves_only_the_chosen_or_bundled_file() {
        let f = fixture();
        // The query string cannot name another file.
        let (status, _, body) = send(
            &f.app,
            Request::get("/api/map-file?path=root/secret.txt")
                .header("host", "127.0.0.1:3917")
                .header("x-probe-token", "token")
                .header("range", "bytes=0-7")
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::PARTIAL_CONTENT);
        assert_eq!(body, b"PMTiles\x03");
        // A chosen file replaces the bundled one; a file that is not PMTiles cannot be chosen.
        let region = f.map.with_file_name("region.pmtiles");
        std::fs::write(&region, b"PMTiles\x03region").unwrap();
        f.app
            .service
            .dispatch(json!({"op":"map-file","path":region}))
            .await
            .unwrap();
        let (_, _, body) = send(&f.app, request(Some("bytes=8-13"), Some("token"), None)).await;
        assert_eq!(body, b"region");
        let secret = f.map.with_file_name("root/secret.txt");
        assert!(f
            .app
            .service
            .dispatch(json!({"op":"map-file","path":secret}))
            .await
            .is_err());
        f.app
            .service
            .dispatch(json!({"op":"map-file","path":null}))
            .await
            .unwrap();
        let (_, _, body) = send(&f.app, request(Some("bytes=8-9"), Some("token"), None)).await;
        assert_eq!(body, vec![0, 1]);
        // With neither file present the route says so instead of reading anything else.
        std::fs::remove_file(&f.map).unwrap();
        let (status, _, _) = send(&f.app, request(Some("bytes=0-7"), Some("token"), None)).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }
}
