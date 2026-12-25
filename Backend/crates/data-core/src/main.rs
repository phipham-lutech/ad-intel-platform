use std::process::ExitCode;
use std::sync::Arc;

use axum::Router;
use data_core::config::{Config, Role};
use data_core::http::analytics::{self, AnalyticsConfig, Availability};
use data_core::http::export::{self, ExportConfig, consumers};
use data_core::observability::{Metrics, logging};
use data_core::rollup::repair;
use data_core::server;

#[tokio::main]
async fn main() -> ExitCode {
    logging::init();

    let mut args = std::env::args().skip(1);
    match args.next().as_deref() {
        Some(repair::REBUILD_CREATIVE_COMMAND) => return rebuild_creative_rollup(args).await,
        Some(data_core::eval::job::EVALUATE_COMMAND) => return evaluate_once(args).await,
        Some(consumers::COST_CONSUMER_COMMAND) => return manage_cost_consumers(args).await,
        _ => {}
    }
    let role = match Role::from_args(std::env::args().skip(1)) {
        Ok(role) => role,
        Err(err) => {
            eprintln!("{err}");
            return ExitCode::from(2);
        }
    };
    let config = match Config::from_env() {
        Ok(config) => config,
        Err(err) => {
            eprintln!("{err}");
            return ExitCode::from(2);
        }
    };
    tracing::info!(?role, "data-core starting");
    let analytics = match analytics_routes(role) {
        Ok(routes) => routes,
        Err(message) => {
            eprintln!("{message}");
            return ExitCode::from(2);
        }
    };
    let export_state = if role.serves_http() {
        match export::start(&ExportConfig::from_env()).await {
            Ok(state) => state,
            Err(err) => {
                eprintln!("{err}");
                return ExitCode::FAILURE;
            }
        }
    } else {
        None
    };
    let (stop, stopped) = tokio::sync::watch::channel(false);
    let evaluation = role
        .runs_consumer()
        .then(|| tokio::spawn(data_core::eval::job::run_evaluation_job(stopped.clone())));
    let health_sweep = role
        .runs_consumer()
        .then(|| tokio::spawn(data_core::health::sweep::run_data_health_sweep(stopped)));
    let metrics = Arc::new(Metrics::new(config.metrics_token));
    let outcome = server::run_with_routes(role, config.http_addr, metrics, export_state, analytics).await;
    let _ = stop.send(true);
    for task in [evaluation, health_sweep].into_iter().flatten() {
        let _ = task.await;
    }
    match outcome {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            tracing::error!(%err, "data-core stopped with error");
            ExitCode::FAILURE
        }
    }
}

// The internal analytics routes serve only when the role serves HTTP and both the internal token and the database are
// configured; otherwise they answer 503, so api never mistakes a data-core without them for an empty answer. A token
// that is set but too short stops the start.
fn analytics_routes(role: Role) -> Result<Option<Router>, String> {
    if !role.serves_http() {
        return Ok(None);
    }
    match AnalyticsConfig::from_env().map_err(|err| err.to_string())? {
        Availability::Ready(config) => {
            let routes = analytics::router_for(&config).map_err(|err| format!("DATABASE_URL is not usable: {err}"))?;
            tracing::info!("internal analytics routes mounted");
            Ok(Some(routes))
        }
        Availability::Disabled(missing) => {
            tracing::warn!(%missing, "internal analytics routes answer 503");
            Ok(Some(analytics::unavailable_router()))
        }
    }
}

// One-off repair of agg_creative_daily; it needs only DATABASE_URL.
async fn rebuild_creative_rollup(args: impl Iterator<Item = String>) -> ExitCode {
    let range = match repair::parse_range(args) {
        Ok(range) => range,
        Err(message) => {
            eprintln!("{message}");
            return ExitCode::from(2);
        }
    };
    let Some(database_url) = std::env::var("DATABASE_URL").ok().filter(|value| !value.is_empty()) else {
        eprintln!("DATABASE_URL is required");
        return ExitCode::from(2);
    };
    match repair::run_rebuild_creative(&database_url, range).await {
        Ok(summary) => {
            println!("{summary}");
            ExitCode::SUCCESS
        }
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    }
}

async fn evaluate_once(args: impl Iterator<Item = String>) -> ExitCode {
    let args = match data_core::eval::job::parse_evaluate_args(args) {
        Ok(args) => args,
        Err(message) => {
            eprintln!("{message}");
            return ExitCode::from(2);
        }
    };
    let Some(database_url) = std::env::var("DATABASE_URL").ok().filter(|value| !value.is_empty()) else {
        eprintln!("DATABASE_URL is required");
        return ExitCode::from(2);
    };
    match data_core::eval::job::run_evaluate(&database_url, args).await {
        Ok(summary) => {
            println!("{summary}");
            ExitCode::SUCCESS
        }
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    }
}

// Issues, lists and revokes the keys of the teams that read the Cost Export.
async fn manage_cost_consumers(args: impl Iterator<Item = String>) -> ExitCode {
    let command = match consumers::parse_args(args) {
        Ok(command) => command,
        Err(message) => {
            eprintln!("{message}");
            return ExitCode::from(2);
        }
    };
    let config = ExportConfig::from_env();
    let Some(database_url) = config.database_url else {
        eprintln!("DATABASE_URL is required");
        return ExitCode::from(2);
    };
    match consumers::run(&database_url, config.secret_key.as_deref(), command).await {
        Ok(text) => {
            println!("{text}");
            ExitCode::SUCCESS
        }
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    }
}
