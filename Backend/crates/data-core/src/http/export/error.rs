use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};

#[derive(Debug)]
pub enum ExportError {
    Unauthenticated,
    PermissionDenied { app_id: String },
    AppNotFound,
    Validation { field: &'static str },
    RangeInvalid { from: String, to: String, max_days: i64 },
    FxRateUnavailable,
    Internal(String),
}

impl ExportError {
    pub fn internal(error: impl std::fmt::Display) -> Self {
        Self::Internal(error.to_string())
    }

    pub fn code(&self) -> &'static str {
        match self {
            Self::Unauthenticated => "UNAUTHENTICATED",
            Self::PermissionDenied { .. } => "PERMISSION_DENIED",
            Self::AppNotFound => "APP_NOT_FOUND",
            Self::Validation { .. } => "VALIDATION_FAILED",
            Self::RangeInvalid { .. } => "EXPORT_RANGE_INVALID",
            Self::FxRateUnavailable => "FX_RATE_UNAVAILABLE",
            Self::Internal(_) => "INTERNAL_ERROR",
        }
    }

    pub fn status(&self) -> StatusCode {
        match self {
            Self::Unauthenticated => StatusCode::UNAUTHORIZED,
            Self::PermissionDenied { .. } => StatusCode::FORBIDDEN,
            Self::AppNotFound => StatusCode::NOT_FOUND,
            Self::Validation { .. } | Self::RangeInvalid { .. } => StatusCode::BAD_REQUEST,
            Self::FxRateUnavailable => StatusCode::SERVICE_UNAVAILABLE,
            Self::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }

    fn params(&self) -> Option<Value> {
        match self {
            Self::PermissionDenied { app_id } => Some(json!({ "app_id": app_id })),
            Self::Validation { field } => Some(json!({ "field": field })),
            Self::RangeInvalid { from, to, max_days } => Some(json!({ "from": from, "to": to, "max_days": max_days })),
            _ => None,
        }
    }
}

impl IntoResponse for ExportError {
    fn into_response(self) -> Response {
        if let Self::Internal(detail) = &self {
            tracing::error!(%detail, "cost export failed");
        }
        let mut body = json!({ "code": self.code() });
        if let Some(params) = self.params() {
            body["params"] = params;
        }
        (self.status(), Json(body)).into_response()
    }
}

impl From<sqlx::Error> for ExportError {
    fn from(error: sqlx::Error) -> Self {
        Self::internal(error)
    }
}
