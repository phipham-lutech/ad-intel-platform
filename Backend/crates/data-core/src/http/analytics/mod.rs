// The read side of data-core (ADR 0001, spec 8.1): every number the dashboard shows is worked out here, from the
// rollup and the Cohort facts, and served to api as POST /internal/analytics/*. api checks the user and the App Scope
// and sends the Apps the user may see; this module never widens that list, and an empty list answers no rows.
//
// Every call needs the internal token (Authorization: Bearer). The routes serve only when DATA_CORE_INTERNAL_TOKEN and
// DATABASE_URL are both set; without them they answer 503, so a data-core without a token never serves a number.

use std::time::Duration;

use axum::http::StatusCode;
use axum::middleware;
use axum::routing::{any, post};
use axum::{Json, Router};
use sqlx::PgPool;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};

use crate::writer::{Clock, system_clock};

mod attribute_performance;
mod attributes;
pub mod auth;
mod campaign_detail;
mod campaign_list;
mod cohort;
mod cohort_curve;
pub mod config;
mod creative_cost;
mod creative_detail;
mod creative_list;
mod creative_summary;
mod delivery;
mod error;
mod evaluation;
mod evidence_pack;
mod figures;
mod in_flight;
mod input;
mod output;
mod overview;
mod paging;
mod report;
mod thumbnails;
mod winning_pattern;

pub use auth::InternalToken;
pub use config::{AnalyticsConfig, Availability, ConfigError, Missing};
pub use error::ApiError;
use in_flight::InFlight;

#[derive(Clone)]
pub struct AnalyticsState {
    pub pool: PgPool,
    pub clock: Clock,
    // Days of the Evaluation job's lookback (COHORT_MAX_WINDOW_DAYS), for the observed values of Gates G1-G3.
    pub lookback_days: u32,
}

pub fn router(state: AnalyticsState, token: &str) -> Router {
    Router::new()
        .route("/internal/analytics/overview", post(overview::handle))
        .route("/internal/analytics/campaign-list", post(campaign_list::handle))
        .route("/internal/analytics/campaign-detail", post(campaign_detail::handle))
        .route("/internal/analytics/creative-list", post(creative_list::handle))
        .route("/internal/analytics/creative-summary", post(creative_summary::handle))
        .route("/internal/analytics/cohort-curve", post(cohort_curve::handle))
        .route("/internal/analytics/daily-report", post(report::daily::handle))
        .route("/internal/analytics/country-report", post(report::country::handle))
        .route("/internal/analytics/creative-detail", post(creative_detail::handle))
        .route(
            "/internal/analytics/attribute-performance",
            post(attribute_performance::handle),
        )
        .route("/internal/analytics/winning-pattern", post(winning_pattern::handle))
        .route("/internal/analytics/creative-cost", post(creative_cost::handle))
        .route("/internal/analytics/evidence-pack", post(evidence_pack::handle))
        .with_state(state)
        .layer(middleware::from_fn_with_state(InFlight::default(), in_flight::share))
        .layer(middleware::from_fn_with_state(
            InternalToken::new(token),
            auth::require_token,
        ))
}

// A lazily connected pool: data-core starts even when Postgres is a moment late, and a call made while it is down
// answers 503 instead of keeping the process from booting. This side only reads: a read-only session makes sure no
// statement of it can ever write, and the statement timeout stops a runaway query from holding a connection. JIT is off
// because compiling a statement costs these sums more than it saves, and the default 4 MB of work_mem sends the hashes
// of a month of Cohorts to disk. Every run is planned for its own values: from the sixth run of a statement on a
// connection Postgres may keep one plan for all values, and for "no filter or this filter" over any number of Apps that
// plan expects a handful of rows. The same read then took 100 ms five times and ran into the statement timeout after.
pub fn connect_pool(config: &AnalyticsConfig) -> Result<PgPool, sqlx::Error> {
    let options: PgConnectOptions = config.database_url.parse()?;
    let options = options.options([
        ("statement_timeout", config.statement_timeout_ms.to_string()),
        ("default_transaction_read_only", "on".to_owned()),
        ("jit", "off".to_owned()),
        ("work_mem", "16MB".to_owned()),
        ("plan_cache_mode", "force_custom_plan".to_owned()),
    ]);
    Ok(PgPoolOptions::new()
        .max_connections(config.max_connections)
        .acquire_timeout(Duration::from_millis(config.acquire_timeout_ms))
        .connect_lazy_with(options))
}

pub fn router_for(config: &AnalyticsConfig) -> Result<Router, sqlx::Error> {
    let state = AnalyticsState {
        pool: connect_pool(config)?,
        clock: system_clock(),
        lookback_days: config.lookback_days,
    };
    Ok(router(state, &config.token))
}

// What /internal/analytics/* answers while the routes are off for lack of a token or a database: 503, so api reports
// the analytics as unavailable instead of reading a 404 as "no such Campaign".
pub fn unavailable_router() -> Router {
    async fn unavailable() -> (StatusCode, Json<serde_json::Value>) {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({
                "error": "unavailable",
                "message": "internal analytics needs DATA_CORE_INTERNAL_TOKEN and DATABASE_URL",
            })),
        )
    }
    Router::new().route("/internal/analytics/{*path}", any(unavailable))
}
