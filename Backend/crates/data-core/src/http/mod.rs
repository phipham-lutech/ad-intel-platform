use axum::{Json, Router, routing::get};
use serde::Serialize;

pub mod evidence;

#[derive(Serialize)]
struct Health {
    status: &'static str,
}

async fn healthz() -> Json<Health> {
    Json(Health { status: "ok" })
}

pub fn router() -> Router {
    Router::new().route("/healthz", get(healthz)).merge(evidence::router())
}
