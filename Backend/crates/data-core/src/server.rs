use std::io;
use std::net::SocketAddr;
use std::sync::Arc;

use axum::Router;
use tokio::net::TcpListener;

use crate::config::Role;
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
    let http_task = async {
        match listener {
            Some(listener) => {
                tracing::info!(addr = %listener.local_addr()?, "http listening");
                let routes = http::router_with_export(metrics, export_state);
                let routes = match analytics {
                    Some(analytics) => routes.merge(analytics),
                    None => routes,
                };
                axum::serve(listener, routes)
                    .with_graceful_shutdown(shutdown_signal())
                    .await
            }
            None => std::future::pending().await,
        }
    };
    let consumer_task = async {
        if role.runs_consumer() {
            tracing::info!("consumer role started");
        }
        shutdown_signal().await;
        Ok::<(), io::Error>(())
    };
    if role.serves_http() {
        tokio::select! {
            res = http_task => res,
            res = consumer_task => res,
        }
    } else {
        consumer_task.await
    }
}

async fn shutdown_signal() {
    if tokio::signal::ctrl_c().await.is_err() {
        std::future::pending::<()>().await;
    }
}
