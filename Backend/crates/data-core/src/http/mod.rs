use std::sync::Arc;
use std::time::Instant;

use axum::extract::{Request, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::{Json, Router, routing::get};
use serde::Serialize;

use crate::observability::Metrics;
use crate::observability::metrics::{CONTENT_TYPE, COST_EXPORT_PATH};

pub mod analytics;
pub mod evidence;
pub mod export;

#[derive(Serialize)]
struct Health {
    status: &'static str,
}

async fn healthz() -> Json<Health> {
    Json(Health { status: "ok" })
}

async fn metrics_endpoint(State(metrics): State<Arc<Metrics>>, headers: HeaderMap) -> Response {
    let authorization = headers.get(header::AUTHORIZATION).and_then(|value| value.to_str().ok());
    if !metrics.authorizes(authorization) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    match metrics.render() {
        Ok(body) => (
            [
                (header::CONTENT_TYPE, CONTENT_TYPE),
                (header::CACHE_CONTROL, "no-store"),
            ],
            body,
        )
            .into_response(),
        Err(err) => {
            tracing::error!(%err, "could not encode metrics");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

// Times every Cost Export request, whatever its status, so slow failures show up in the p95 as well.
async fn track_cost_export(State(metrics): State<Arc<Metrics>>, request: Request, next: Next) -> Response {
    if ![COST_EXPORT_PATH, export::DAILY_ROUTE].contains(&request.uri().path()) {
        return next.run(request).await;
    }
    let started = Instant::now();
    let response = next.run(request).await;
    metrics.observe_cost_export(started.elapsed());
    response
}

pub fn with_cost_export_tracking(routes: Router, metrics: Arc<Metrics>) -> Router {
    routes.layer(middleware::from_fn_with_state(metrics, track_cost_export))
}

pub fn router_with(metrics: Arc<Metrics>) -> Router {
    router_with_export(metrics, None)
}

pub fn router_with_export(metrics: Arc<Metrics>, export_state: Option<export::ExportState>) -> Router {
    let scrape = Router::new()
        .route("/metrics", get(metrics_endpoint))
        .with_state(Arc::clone(&metrics));
    let mut routes = Router::new().route("/healthz", get(healthz)).merge(evidence::router());
    if let Some(state) = export_state {
        routes = routes.merge(export::router(state));
    }
    with_cost_export_tracking(routes, metrics).merge(scrape)
}

pub fn router() -> Router {
    router_with(Arc::new(Metrics::new(None)))
}
