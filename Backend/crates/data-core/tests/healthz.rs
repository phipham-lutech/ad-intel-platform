use axum::body::Body;
use axum::http::{Request, StatusCode};
use data_core::config::Role;
use data_core::{http, server};
use http_body_util::BodyExt;
use tower::ServiceExt;

#[tokio::test]
async fn healthz_returns_ok() {
    let res = http::router()
        .oneshot(Request::get("/healthz").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let body = res.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(&body[..], br#"{"status":"ok"}"#);
}

#[tokio::test]
async fn unknown_route_is_not_found() {
    let res = http::router()
        .oneshot(Request::get("/nope").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn http_and_all_roles_bind_a_port() {
    for role in [Role::Http, Role::All] {
        let listener = server::bind_http(role, "127.0.0.1:0".parse().unwrap()).await.unwrap();
        assert!(listener.is_some(), "{role:?} must open the http port");
    }
}

#[tokio::test]
async fn consumer_role_opens_no_port() {
    let listener = server::bind_http(Role::Consumer, "127.0.0.1:0".parse().unwrap())
        .await
        .unwrap();
    assert!(listener.is_none());
}
