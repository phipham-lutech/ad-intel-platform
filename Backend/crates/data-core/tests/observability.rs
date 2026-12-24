use std::io::{self, Write};
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::routing::get;
use data_core::http;
use data_core::http::export::DAILY_ROUTE;
use data_core::observability::logging::{RedactingMakeWriter, subscriber};
use data_core::observability::metrics::{COST_EXPORT_DURATION, COST_EXPORT_PATH, INGEST_MESSAGES};
use data_core::observability::{Metrics, redact};
use http_body_util::BodyExt;
use tower::ServiceExt;
use tracing_subscriber::EnvFilter;

const LEAKED: &str = "EAABsbCS1iHgBO-leaked-token-value";

struct Capture(Arc<Mutex<Vec<u8>>>);

impl Write for Capture {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn capture_logs(secrets: Vec<String>, emit: impl FnOnce()) -> String {
    let buffer = Arc::new(Mutex::new(Vec::new()));
    let sink = Arc::clone(&buffer);
    let writer = RedactingMakeWriter::new(secrets, Arc::new(move || Box::new(Capture(Arc::clone(&sink)))));
    let dispatch = subscriber(writer, EnvFilter::new("info"));
    tracing::subscriber::with_default(dispatch, emit);
    let bytes = buffer.lock().unwrap().clone();
    String::from_utf8(bytes).unwrap()
}

async fn get_body(router: Router, uri: &str, authorization: Option<&str>) -> (StatusCode, String) {
    let mut request = Request::get(uri);
    if let Some(value) = authorization {
        request = request.header("authorization", value);
    }
    let response = router.oneshot(request.body(Body::empty()).unwrap()).await.unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, String::from_utf8(bytes.to_vec()).unwrap())
}

#[test]
fn logs_are_json_lines_that_never_contain_tokens() {
    let output = capture_logs(vec![LEAKED.to_owned()], || {
        tracing::info!(access_token = LEAKED, user = "u-1", "token refreshed");
        let url = format!("https://graph.example/v1/ads?access_token={LEAKED}&fields=id");
        tracing::warn!(url = %url, "request failed");
        let (err, authorization) = (format!("401 with Bearer {LEAKED}"), format!("Bearer {LEAKED}"));
        tracing::error!(err = %err, authorization = %authorization, "pull failed");
        tracing::info!("plain message mentioning {LEAKED}");
    });
    assert!(!output.contains(LEAKED), "token leaked into logs: {output}");
    let lines: Vec<serde_json::Value> = output.lines().map(|line| serde_json::from_str(line).unwrap()).collect();
    assert_eq!(lines.len(), 4);
    for line in &lines {
        assert_eq!(line["service"], "data-core");
        assert!(line["timestamp"].is_string());
    }
    assert_eq!(lines[0]["fields"]["access_token"], redact::REDACTED);
    assert_eq!(lines[0]["fields"]["user"], "u-1");
    assert!(lines[1]["fields"]["url"].as_str().unwrap().contains("fields=id"));
}

#[tokio::test]
async fn metrics_endpoint_lists_every_data_core_metric() {
    let metrics = Arc::new(Metrics::new(None));
    let (status, body) = get_body(http::router_with(metrics), "/metrics", None).await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.contains(COST_EXPORT_DURATION));
    assert!(body.contains(INGEST_MESSAGES));
    assert!(body.contains("service=\"data-core\""));
}

#[tokio::test]
async fn cost_export_requests_are_timed_and_other_routes_are_not() {
    let metrics = Arc::new(Metrics::new(None));
    let routes = Router::new()
        .route(COST_EXPORT_PATH, get(|| async { "ok" }))
        .route(DAILY_ROUTE, get(|| async { "ok" }))
        .route("/other", get(|| async { "ok" }));
    let tracked = http::with_cost_export_tracking(routes, Arc::clone(&metrics));
    get_body(tracked.clone(), COST_EXPORT_PATH, None).await;
    get_body(tracked.clone(), DAILY_ROUTE, None).await;
    get_body(tracked.clone(), "/other", None).await;
    get_body(tracked, &format!("{COST_EXPORT_PATH}?app_id=com.x"), None).await;
    let (_, body) = get_body(http::router_with(Arc::clone(&metrics)), "/metrics", None).await;
    assert!(
        body.contains(&format!("{COST_EXPORT_DURATION}_count{{service=\"data-core\"}} 3")),
        "{body}"
    );
}

#[tokio::test]
async fn metrics_endpoint_requires_the_bearer_token_when_configured() {
    let metrics = Arc::new(Metrics::new(Some("scrape-token-value".to_owned())));
    let router = http::router_with(metrics);
    assert_eq!(
        get_body(router.clone(), "/metrics", None).await.0,
        StatusCode::UNAUTHORIZED
    );
    let ok = get_body(router.clone(), "/metrics", Some("Bearer scrape-token-value")).await;
    assert_eq!(ok.0, StatusCode::OK);
    assert_eq!(get_body(router, "/healthz", None).await.0, StatusCode::OK);
}
