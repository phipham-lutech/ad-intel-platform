use std::process::ExitCode;
use std::sync::Arc;

use data_core::config::{Config, Role};
use data_core::observability::{Metrics, logging};
use data_core::server;

#[tokio::main]
async fn main() -> ExitCode {
    logging::init();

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
    match server::run_with(role, config.http_addr, Arc::new(Metrics::new(config.metrics_token))).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            tracing::error!(%err, "data-core stopped with error");
            ExitCode::FAILURE
        }
    }
}
