use std::process::ExitCode;

use data_core::config::{Config, Role};
use data_core::server;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> ExitCode {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")))
        .init();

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
    match server::run(role, config.http_addr).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            tracing::error!(%err, "data-core stopped with error");
            ExitCode::FAILURE
        }
    }
}
