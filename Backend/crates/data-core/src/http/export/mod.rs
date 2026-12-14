mod auth;
mod build;
mod cache;
mod error;
mod params;
mod runtime;
mod store;

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use chrono::Utc;
use sqlx::PgPool;

pub use auth::{API_KEY_HEADER, ApiKeyScope, hash_api_key};
pub use build::{CostExport, CostRow, money};
pub use cache::{CACHE_TTL_SECONDS, DEFAULT_KEY_PREFIX, ExportCache, MemoryCache, NoCache, RedisCache, fx_identity};
pub use error::ExportError;
pub use params::{Currency, ExportParams, Granularity, MAX_RANGE_DAYS, OsFilter};
pub use runtime::{ExportConfig, start};

use crate::observability::metrics::COST_EXPORT_PATH;

pub const CACHE_HEADER: &str = "x-cache";

#[derive(Clone)]
pub struct ExportState {
    pool: PgPool,
    cache: Arc<dyn ExportCache>,
}

impl ExportState {
    pub fn new(pool: PgPool, cache: Arc<dyn ExportCache>) -> Self {
        Self { pool, cache }
    }
}

fn json_response(status: StatusCode, body: String, cache_status: &'static str) -> Response {
    (
        status,
        [
            (header::CONTENT_TYPE, HeaderValue::from_static("application/json")),
            (header::CACHE_CONTROL, HeaderValue::from_static("no-store")),
            (
                axum::http::HeaderName::from_static(CACHE_HEADER),
                HeaderValue::from_static(cache_status),
            ),
        ],
        body,
    )
        .into_response()
}

async fn serve(
    state: &ExportState,
    headers: &HeaderMap,
    query: &HashMap<String, String>,
) -> Result<Response, ExportError> {
    let scope = auth::authenticate(&state.pool, headers).await?;
    let params = ExportParams::parse(query)?;
    let apps = store::find_apps(&state.pool, &params.app_id, params.os).await?;
    if apps.is_empty() {
        return Err(ExportError::AppNotFound);
    }
    if apps.iter().any(|app| !scope.allows(*app)) {
        return Err(ExportError::PermissionDenied {
            app_id: params.app_id.clone(),
        });
    }
    let rates = match params.currency {
        Currency::Usd => Default::default(),
        Currency::Vnd => store::read_vnd_rates(&state.pool, params.from, params.to).await?,
    };
    let identity = match params.currency {
        Currency::Usd => params.cache_identity(),
        Currency::Vnd => format!("{}|fx={}", params.cache_identity(), fx_identity(&rates)),
    };
    let bundle_id = params.app_id.as_str();
    let generation = state.cache.generation(bundle_id).await;
    if let Some(generation) = generation
        && let Some(body) = state.cache.get(bundle_id, generation, &identity).await
    {
        return Ok(json_response(StatusCode::OK, body, "HIT"));
    }
    let app_ids: Vec<_> = apps.clone();
    let spend = store::read_spend(&state.pool, &app_ids, params.from, params.to, params.granularity).await?;
    let pending = store::count_pending_hours(&state.pool, &app_ids, params.from, params.to).await?;
    let export = build::assemble(&params, &spend, &rates, pending, Utc::now())?;
    let body = serde_json::to_string(&export).map_err(ExportError::internal)?;
    if let Some(generation) = generation {
        state.cache.put(bundle_id, generation, &identity, &body).await;
    }
    Ok(json_response(StatusCode::OK, body, "MISS"))
}

async fn cost_export(
    State(state): State<ExportState>,
    headers: HeaderMap,
    query: Result<Query<HashMap<String, String>>, QueryRejection>,
) -> Response {
    let Ok(Query(query)) = query else {
        return ExportError::Validation { field: "query" }.into_response();
    };
    serve(&state, &headers, &query)
        .await
        .unwrap_or_else(IntoResponse::into_response)
}

pub fn router(state: ExportState) -> Router {
    Router::new()
        .route(COST_EXPORT_PATH, get(cost_export))
        .with_state(state)
}
