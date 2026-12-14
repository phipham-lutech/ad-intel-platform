use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::Serialize;

#[derive(Debug)]
pub enum ApiError {
    Unauthorized,
    Malformed(StatusCode, String),
    Invalid(String),
    NotFound,
    Unavailable,
    Internal,
}

#[derive(Serialize)]
struct ErrorBody {
    error: &'static str,
    message: String,
}

impl ApiError {
    pub fn invalid(message: impl Into<String>) -> Self {
        Self::Invalid(message.into())
    }

    // A value this service built that the contract refuses is a bug here, not a bad request: the caller gets a 500.
    pub fn contract(error: impl std::fmt::Display) -> Self {
        tracing::error!(%error, "analytics answer breaks the contract");
        Self::Internal
    }
}

// SQLSTATE classes that mean the database cannot answer right now (connection trouble, operator intervention such as
// a statement timeout, insufficient resources) rather than that the query is wrong.
const UNAVAILABLE_CLASSES: [&str; 3] = ["08", "53", "57"];

fn database_is_unavailable(error: &sqlx::Error) -> bool {
    match error {
        sqlx::Error::PoolTimedOut | sqlx::Error::PoolClosed | sqlx::Error::Io(_) | sqlx::Error::Tls(_) => true,
        sqlx::Error::Database(failure) => failure
            .code()
            .is_some_and(|code| UNAVAILABLE_CLASSES.iter().any(|class| code.starts_with(class))),
        _ => false,
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(error: sqlx::Error) -> Self {
        let unavailable = database_is_unavailable(&error);
        tracing::error!(%error, unavailable, "analytics query failed");
        if unavailable { Self::Unavailable } else { Self::Internal }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, error, message) = match self {
            Self::Unauthorized => (
                StatusCode::UNAUTHORIZED,
                "unauthorized",
                "missing or wrong internal token".to_owned(),
            ),
            Self::Malformed(status, message) => (status, "invalid_request", message),
            Self::Invalid(message) => (StatusCode::UNPROCESSABLE_ENTITY, "invalid_request", message),
            Self::NotFound => (
                StatusCode::NOT_FOUND,
                "not_found",
                "no such record inside the App Scope".to_owned(),
            ),
            Self::Unavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                "unavailable",
                "the database cannot answer right now".to_owned(),
            ),
            Self::Internal => (
                StatusCode::INTERNAL_SERVER_ERROR,
                "internal",
                "the query failed".to_owned(),
            ),
        };
        (status, Json(ErrorBody { error, message })).into_response()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn status_of(error: ApiError) -> StatusCode {
        error.into_response().status()
    }

    #[test]
    fn a_database_that_cannot_answer_is_a_503_and_a_broken_query_a_500() {
        assert_eq!(
            status_of(sqlx::Error::PoolTimedOut.into()),
            StatusCode::SERVICE_UNAVAILABLE
        );
        assert_eq!(
            status_of(sqlx::Error::PoolClosed.into()),
            StatusCode::SERVICE_UNAVAILABLE
        );
        assert_eq!(
            status_of(sqlx::Error::RowNotFound.into()),
            StatusCode::INTERNAL_SERVER_ERROR
        );
    }

    #[test]
    fn each_kind_of_refusal_has_its_status() {
        assert_eq!(status_of(ApiError::Unauthorized), StatusCode::UNAUTHORIZED);
        assert_eq!(status_of(ApiError::invalid("x")), StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(status_of(ApiError::NotFound), StatusCode::NOT_FOUND);
        assert_eq!(
            status_of(ApiError::Malformed(StatusCode::UNSUPPORTED_MEDIA_TYPE, "x".to_owned())),
            StatusCode::UNSUPPORTED_MEDIA_TYPE
        );
    }
}
