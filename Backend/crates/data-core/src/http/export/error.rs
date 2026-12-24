use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};

#[derive(Debug)]
pub enum ExportError {
    Unauthenticated,
    IpNotAllowed,
    TimestampInvalid,
    SignatureInvalid,
    StoreIdRequired,
    StoreIdForbidden,
    PackageIdRequired,
    PackageIdForbidden,
    PackageIdAmbiguous,
    OsInvalid { value: String },
    NetworkInvalid { value: String },
    PlatformRequired,
    PlatformInvalid { value: String },
    RangeInvalid { from: String, to: String, max_days: i64 },
    Internal(String),
}

impl ExportError {
    pub fn internal(error: impl std::fmt::Display) -> Self {
        Self::Internal(error.to_string())
    }

    pub fn code(&self) -> &'static str {
        match self {
            Self::Unauthenticated => "UNAUTHENTICATED",
            Self::IpNotAllowed => "IP_NOT_ALLOWED",
            Self::TimestampInvalid => "TIMESTAMP_INVALID",
            Self::SignatureInvalid => "SIGNATURE_INVALID",
            Self::StoreIdRequired => "STORE_ID_REQUIRED",
            Self::StoreIdForbidden => "STORE_ID_FORBIDDEN",
            Self::PackageIdRequired => "PACKAGE_ID_REQUIRED",
            Self::PackageIdForbidden => "PACKAGE_ID_FORBIDDEN",
            Self::PackageIdAmbiguous => "PACKAGE_ID_AMBIGUOUS",
            Self::OsInvalid { .. } => "OS_INVALID",
            Self::NetworkInvalid { .. } => "NETWORK_INVALID",
            Self::PlatformRequired => "PLATFORM_REQUIRED",
            Self::PlatformInvalid { .. } => "PLATFORM_INVALID",
            Self::RangeInvalid { .. } => "EXPORT_RANGE_INVALID",
            Self::Internal(_) => "INTERNAL_ERROR",
        }
    }

    pub fn status(&self) -> StatusCode {
        match self {
            Self::Unauthenticated | Self::TimestampInvalid | Self::SignatureInvalid => StatusCode::UNAUTHORIZED,
            Self::IpNotAllowed | Self::StoreIdForbidden | Self::PackageIdForbidden => StatusCode::FORBIDDEN,
            Self::PackageIdAmbiguous => StatusCode::CONFLICT,
            Self::StoreIdRequired
            | Self::PackageIdRequired
            | Self::OsInvalid { .. }
            | Self::NetworkInvalid { .. }
            | Self::PlatformRequired
            | Self::PlatformInvalid { .. }
            | Self::RangeInvalid { .. } => StatusCode::BAD_REQUEST,
            Self::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }

    fn params(&self) -> Option<Value> {
        match self {
            Self::PlatformInvalid { value } | Self::NetworkInvalid { value } | Self::OsInvalid { value } => {
                Some(json!({ "value": value }))
            }
            Self::PackageIdAmbiguous => Some(json!({ "os": ["android", "ios"] })),
            Self::RangeInvalid { from, to, max_days } => Some(json!({ "from": from, "to": to, "max_days": max_days })),
            _ => None,
        }
    }
}

impl From<sqlx::Error> for ExportError {
    fn from(error: sqlx::Error) -> Self {
        Self::Internal(error.to_string())
    }
}

impl IntoResponse for ExportError {
    fn into_response(self) -> Response {
        if let Self::Internal(detail) = &self {
            tracing::error!(%detail, "cost export failed");
        }
        let mut body = json!({ "code": self.code() });
        if let (Some(params), Some(object)) = (self.params(), body.as_object_mut()) {
            object.insert("params".to_owned(), params);
        }
        (self.status(), Json(body)).into_response()
    }
}
