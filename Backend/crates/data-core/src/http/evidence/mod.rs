mod build;
mod canonical;
mod request;

use axum::extract::rejection::JsonRejection;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::{Json, Router};
use serde::Serialize;

pub use build::{BuildError, MAX_INSIGHTS, MAX_PACK_TOKENS, build_pack, build_pack_within, estimate_tokens, hash_of};
pub use canonical::{canonical_json, sha256_hex};
pub use request::{EvidenceRequest, GateInputsRequest, InsightRequest, InsightStatus, MetricRequest, Monetization};

#[derive(Serialize)]
struct ErrorBody {
    error: &'static str,
    message: String,
}

fn rejected(status: StatusCode, message: String) -> Response {
    (
        status,
        Json(ErrorBody {
            error: "invalid_request",
            message,
        }),
    )
        .into_response()
}

async fn evidence_pack(payload: Result<Json<EvidenceRequest>, JsonRejection>) -> Response {
    let request = match payload {
        Ok(Json(request)) => request,
        Err(rejection) => return rejected(rejection.status(), rejection.body_text()),
    };
    match build_pack(&request) {
        Ok(pack) => Json(pack).into_response(),
        Err(error) => rejected(StatusCode::UNPROCESSABLE_ENTITY, error.to_string()),
    }
}

pub fn router() -> Router {
    Router::new().route("/internal/evidence-pack", post(evidence_pack))
}
