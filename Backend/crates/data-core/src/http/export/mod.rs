mod auth;
mod build;
pub mod consumers;
mod daily;
mod error;
mod params;
mod quality;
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
use serde::Serialize;
use sqlx::PgPool;
use sqlx::types::Uuid;

pub use auth::{API_KEY_HEADER, EnvConsumer, SecretKey, hash_api_key};
pub use build::{CostExport, money};
pub use daily::DailyCost;
pub use error::ExportError;
pub use params::{ExportParams, MAX_RANGE_DAYS, PLATFORMS};
pub use runtime::{ExportConfig, start};

use crate::observability::metrics::COST_EXPORT_PATH;

pub const ROUTE: &str = "/api/export/cost";
pub const DAILY_ROUTE: &str = "/api/export/cost/daily";

#[derive(Clone)]
pub struct ExportState {
    pool: PgPool,
    key: Option<SecretKey>,
    env_consumer: Option<EnvConsumer>,
}

impl ExportState {
    pub fn new(pool: PgPool, key: Option<SecretKey>, env_consumer: Option<EnvConsumer>) -> Self {
        Self {
            pool,
            key,
            env_consumer,
        }
    }
}

pub fn router(state: ExportState) -> Router {
    Router::new()
        .route(ROUTE, get(handle_campaigns))
        .route(DAILY_ROUTE, get(handle_daily))
        .with_state(state)
}

#[derive(Clone, Copy)]
enum Report {
    Campaigns,
    Daily,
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

async fn handle_campaigns(State(state): State<ExportState>, request: Request) -> Response {
    handle(state, request, Report::Campaigns).await
}

async fn handle_daily(State(state): State<ExportState>, request: Request) -> Response {
    handle(state, request, Report::Daily).await
}

async fn handle(state: ExportState, request: Request, report: Report) -> Response {
    let started = Instant::now();
    let socket_ip = request
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|info| info.0.ip().to_canonical());
    let client_ip = auth::client_ip(request.headers(), socket_ip);
    let headers: HeaderMap = request.headers().clone();
    let path = request.uri().path().to_owned();
    let raw_query = request.uri().query().unwrap_or("").to_owned();
    let mut attempt = Attempt::default();

    let caller = auth::Caller {
        headers: &headers,
        client_ip,
        path: &path,
        raw_query: &raw_query,
    };
    let outcome = serve(&state, &caller, report, Utc::now(), &mut attempt).await;
    let (status, error_code, response) = match outcome {
        Ok(response) => (StatusCode::OK, None, response),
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
    caller: &auth::Caller<'_>,
    report: Report,
    now: DateTime<Utc>,
    attempt: &mut Attempt,
) -> Result<Response, ExportError> {
    let consumer = auth::authenticate(
        &state.pool,
        state.key.as_ref(),
        state.env_consumer.as_ref(),
        caller,
        now.timestamp(),
    )
    .await?;
    attempt.consumer_id = consumer.id;

    let pairs: Vec<(String, String)> = form_urlencoded::parse(caller.raw_query.as_bytes())
        .into_owned()
        .collect();
    let today = today_in_ho_chi_minh(now);
    match report {
        Report::Campaigns => campaign_costs(&state.pool, &consumer, &pairs, today, attempt).await,
        Report::Daily => daily_costs(&state.pool, &consumer, &pairs, now, attempt).await,
    }
}

async fn campaign_costs(
    pool: &PgPool,
    consumer: &auth::Consumer,
    pairs: &[(String, String)],
    today: NaiveDate,
    attempt: &mut Attempt,
) -> Result<Response, ExportError> {
    let params = ExportParams::parse(pairs, today)?;
    attempt.store_id = Some(params.store_id.clone());
    attempt.platforms = Some(params.platforms.clone());
    attempt.from = Some(params.from);
    attempt.to = Some(params.to);

    if consumer
        .store_ids
        .as_ref()
        .is_some_and(|ids| !ids.contains(&params.store_id))
    {
        return Err(ExportError::StoreIdForbidden);
    }
    let rows = store::read_campaign_costs(pool, &params.store_id, &params.platforms, params.from, params.to).await?;
    Ok(json_response(&build::build(&params, rows)))
}

async fn daily_costs(
    pool: &PgPool,
    consumer: &auth::Consumer,
    pairs: &[(String, String)],
    now: DateTime<Utc>,
    attempt: &mut Attempt,
) -> Result<Response, ExportError> {
    let params = daily::DailyParams::parse(pairs, today_in_ho_chi_minh(now))?;
    attempt.store_id = Some(params.package_id.clone());
    attempt.platforms = Some(params.platforms.clone());
    attempt.from = Some(params.range.from);
    attempt.to = Some(params.range.to);

    let app = daily::find_app(pool, &params, consumer.store_ids.as_deref()).await?;
    attempt.store_id = Some(app.store_id.clone());
    // Read before the rows: a pull that lands in between gives a warning too many, never one too few.
    let quality = quality::read(pool, app.id, &params.platforms, params.range, now).await?;
    let data = daily::read(pool, &app, &params).await?;
    Ok(json_response(&daily::DailyExport { quality, data }))
}

fn json_response(export: &impl Serialize) -> Response {
    let body = serde_json::to_string(export).unwrap_or_else(|_| "{}".to_owned());
    (
        StatusCode::OK,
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
