use std::sync::Arc;

use axum::extract::{Request, State};
use axum::http::{HeaderMap, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use sha2::{Digest, Sha256};

use super::error::ApiError;

// The internal token of data-core: api presents it as "Authorization: Bearer <token>" on every /internal call. Both
// sides are hashed first so the comparison takes the same time whatever the presented value is.
#[derive(Clone)]
pub struct InternalToken {
    digest: Arc<[u8; 32]>,
}

impl InternalToken {
    pub fn new(token: &str) -> Self {
        Self {
            digest: Arc::new(digest_of(token.as_bytes())),
        }
    }

    pub fn allows(&self, headers: &HeaderMap) -> bool {
        let presented = headers
            .get(header::AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.strip_prefix("Bearer "));
        let Some(presented) = presented else {
            return false;
        };
        let theirs = digest_of(presented.as_bytes());
        theirs
            .iter()
            .zip(self.digest.iter())
            .fold(0u8, |acc, (a, b)| acc | (a ^ b))
            == 0
    }
}

fn digest_of(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
}

pub async fn require_token(State(token): State<InternalToken>, request: Request, next: Next) -> Response {
    if token.allows(request.headers()) {
        next.run(request).await
    } else {
        ApiError::Unauthorized.into_response()
    }
}

#[cfg(test)]
mod tests {
    use axum::http::HeaderValue;

    use super::*;

    fn headers(value: Option<&str>) -> HeaderMap {
        let mut map = HeaderMap::new();
        if let Some(value) = value {
            map.insert(header::AUTHORIZATION, HeaderValue::from_str(value).unwrap());
        }
        map
    }

    #[test]
    fn only_the_exact_bearer_token_passes() {
        let token = InternalToken::new("internal-token-value");
        assert!(token.allows(&headers(Some("Bearer internal-token-value"))));
        assert!(!token.allows(&headers(None)));
        assert!(!token.allows(&headers(Some("internal-token-value"))));
        assert!(!token.allows(&headers(Some("Bearer internal-token-valu"))));
        assert!(!token.allows(&headers(Some("Bearer internal-token-value "))));
        assert!(!token.allows(&headers(Some("Basic internal-token-value"))));
    }
}
