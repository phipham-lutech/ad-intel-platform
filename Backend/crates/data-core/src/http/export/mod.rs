mod auth;
mod build;
mod error;
mod params;
mod runtime;
mod signing;
mod store;

use std::net::SocketAddr;
use std::time::Instant;

use axum::Router;
use axum::extract::{ConnectInfo, Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use chrono::{DateTime, NaiveDate, Utc};
use chrono_tz::Asia::Ho_Chi_Minh;
use sqlx::PgPool;
use sqlx::types::Uuid;

pub use auth::{API_KEY_HEADER, SecretKey, hash_api_key};
pub use build::{CostExport, money};
pub use error::ExportError;
pub use params::{ExportParams, MAX_RANGE_DAYS, PLATFORMS};
pub use runtime::{ExportConfig, start};

use crate::observability::metrics::COST_EXPORT_PATH;

pub const ROUTE: &str = "/api/export/cost";

#[derive(Clone)]
pub struct ExportState {
    pool: PgPool,
    key: SecretKey,
}

impl ExportState {
    pub fn new(pool: PgPool, key: SecretKey) -> Self {
        Self { pool, key }
    }
}

pub fn router(state: ExportState) -> Router {
    Router::new().route(ROUTE, get(handle)).with_state(state)
}

// What the call log needs. Fields stay empty when the call was refused before they were known.
#[derive(Default)]
struct Attempt {
    consumer_id: Option<Uuid>,
    store_id: Option<String>,
    platforms: Option<Vec<String>>,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
}

fn today_in_ho_chi_minh(now: DateTime<Utc>) -> NaiveDate {
    now.with_timezone(&Ho_Chi_Minh).date_naive()
}

async fn handle(State(state): State<ExportState>, request: Request) -> Response {
    let started = Instant::now();
    let socket_ip = request
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|info| info.0.ip());
    let client_ip = auth::client_ip(request.headers(), socket_ip);
    let headers: HeaderMap = request.headers().clone();
    let path = request.uri().path().to_owned();
    let raw_query = request.uri().query().unwrap_or("").to_owned();
    let mut attempt = Attempt::default();

    let outcome = serve(&state, &headers, client_ip, &path, &raw_query, Utc::now(), &mut attempt).await;
    let (status, error_code, response) = match outcome {
        Ok(export) => (StatusCode::OK, None, json_response(StatusCode::OK, &export)),
        Err(error) => (error.status(), Some(error.code()), error.into_response()),
    };
    record_call(
        &state.pool,
        attempt,
        client_ip,
        status,
        error_code,
        started.elapsed().as_millis(),
    );
    response
}

async fn serve(
    state: &ExportState,
    headers: &HeaderMap,
    client_ip: Option<std::net::IpAddr>,
    path: &str,
    raw_query: &str,
    now: DateTime<Utc>,
    attempt: &mut Attempt,
) -> Result<CostExport, ExportError> {
    let caller = auth::Caller {
        headers,
        client_ip,
        path,
        raw_query,
    };
    let consumer = auth::authenticate(&state.pool, &state.key, &caller, now.timestamp()).await?;
    attempt.consumer_id = Some(consumer.id);

    let pairs: Vec<(String, String)> = form_urlencoded::parse(raw_query.as_bytes()).into_owned().collect();
    let params = ExportParams::parse(&pairs, today_in_ho_chi_minh(now))?;
    attempt.store_id = Some(params.store_id.clone());
    attempt.platforms = Some(params.platforms.clone());
    attempt.from = Some(params.from);
    attempt.to = Some(params.to);

    if !consumer.store_ids.iter().any(|id| id == &params.store_id) {
        return Err(ExportError::StoreIdForbidden);
    }
    let rows = store::read_campaign_costs(&state.pool, &params.store_id, &params.platforms, params.from, params.to)
        .await?;
    let data_as_of = store::read_data_as_of(&state.pool, &params.store_id, &params.platforms, params.from, params.to)
        .await?;
    Ok(build::build(&params, rows, data_as_of))
}

fn json_response(status: StatusCode, export: &CostExport) -> Response {
    let body = serde_json::to_string(export).unwrap_or_else(|_| "{}".to_owned());
    (
        status,
        [
            (header::CONTENT_TYPE, HeaderValue::from_static("application/json")),
            (header::CACHE_CONTROL, HeaderValue::from_static("no-store")),
        ],
        body,
    )
        .into_response()
}

// Every call is recorded, refused ones included. The insert runs off the request path; a failed insert is logged and
// never changes the response.
fn record_call(
    pool: &PgPool,
    attempt: Attempt,
    client_ip: Option<std::net::IpAddr>,
    status: StatusCode,
    error_code: Option<&'static str>,
    duration_ms: u128,
) {
    let pool = pool.clone();
    tokio::spawn(async move {
        let result = sqlx::query(
            "INSERT INTO export_call_log \
             (consumer_id, client_ip, store_id, platform_filter, from_date, to_date, status_code, error_code, duration_ms) \
             VALUES ($1, $2::text::inet, $3, $4, $5, $6, $7, $8, $9)",
        )
        .bind(attempt.consumer_id)
        .bind(client_ip.map(|ip| ip.to_string()))
        .bind(attempt.store_id)
        .bind(attempt.platforms)
        .bind(attempt.from)
        .bind(attempt.to)
        .bind(status.as_u16() as i16)
        .bind(error_code)
        .bind(duration_ms.min(i32::MAX as u128) as i32)
        .execute(&pool)
        .await;
        if let Err(error) = result {
            tracing::warn!(%error, "could not record cost export call");
        }
    });
}

#[allow(dead_code)]
const _: &str = COST_EXPORT_PATH;
