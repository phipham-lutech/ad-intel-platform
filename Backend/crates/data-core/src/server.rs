use std::io;
use std::net::SocketAddr;
use std::sync::Arc;

use axum::Router;
use tokio::net::TcpListener;
use tokio::sync::watch;

use crate::config::Role;
use crate::consumer;
use crate::http;
use crate::http::export::ExportState;
use crate::observability::Metrics;

pub async fn bind_http(role: Role, addr: SocketAddr) -> io::Result<Option<TcpListener>> {
    if !role.serves_http() {
        return Ok(None);
    }
    TcpListener::bind(addr).await.map(Some)
}

pub async fn run(role: Role, addr: SocketAddr) -> io::Result<()> {
    run_with(role, addr, Arc::new(Metrics::new(None))).await
}

pub async fn run_with(role: Role, addr: SocketAddr, metrics: Arc<Metrics>) -> io::Result<()> {
    run_with_routes(role, addr, metrics, None, None).await
}

pub async fn run_with_routes(
    role: Role,
    addr: SocketAddr,
    metrics: Arc<Metrics>,
    export_state: Option<ExportState>,
    analytics: Option<Router>,
) -> io::Result<()> {
    let listener = bind_http(role, addr).await?;
    let (stop, stopped) = watch::channel(false);
    let consumer = role
        .runs_consumer()
        .then(|| tokio::spawn(consumer::run(metrics.clone(), stopped)));
    let outcome = match listener {
        Some(listener) => {
            tracing::info!(addr = %listener.local_addr()?, "http listening");
            let routes = http::router_with_export(metrics, export_state);
            let routes = match analytics {
                Some(analytics) => routes.merge(analytics),
                None => routes,
            };
            serve(listener, routes, shutdown_signal()).await
        }
        None => {
            shutdown_signal().await;
            Ok(())
        }
    };
    // The consumer finishes the batch it holds before the process exits; an unacknowledged message is claimed again.
    let _ = stop.send(true);
    if let Some(task) = consumer {
        let _ = task.await;
    }
    outcome
}

// Hands every request the address of its socket: the Cost Export checks it when no proxy named the client.
pub async fn serve(
    listener: TcpListener,
    routes: Router,
    shutdown: impl Future<Output = ()> + Send + 'static,
) -> io::Result<()> {
    axum::serve(listener, routes.into_make_service_with_connect_info::<SocketAddr>())
        .with_graceful_shutdown(shutdown)
        .await
}

async fn shutdown_signal() {
    if tokio::signal::ctrl_c().await.is_err() {
        std::future::pending::<()>().await;
    }
}
