// Request signing for the Cost Export. The Cost Consumer signs the canonical string
// `method\npath\nsorted_query\ntimestamp` with its signing secret, and the server recomputes it. A timestamp more than
// MAX_SKEW_SECONDS away from the server clock is refused, which bounds how long a captured request stays usable.

use hmac::{Hmac, Mac};
use sha2::Sha256;
use subtle::ConstantTimeEq;

pub const TIMESTAMP_HEADER: &str = "x-timestamp";
pub const SIGNATURE_HEADER: &str = "x-signature";
pub const MAX_SKEW_SECONDS: i64 = 300;

#[derive(Debug, PartialEq, Eq)]
pub enum SignatureError {
    TimestampInvalid,
    SignatureInvalid,
}

// Query segments are sorted so the order a client sends them in does not change the signature.
pub fn sorted_query(raw: &str) -> String {
    let mut segments: Vec<&str> = raw.split('&').filter(|segment| !segment.is_empty()).collect();
    segments.sort_unstable();
    segments.join("&")
}

pub fn canonical_string(method: &str, path: &str, raw_query: &str, timestamp: &str) -> String {
    format!("{method}\n{path}\n{}\n{timestamp}", sorted_query(raw_query))
}

pub fn sign(secret: &[u8], canonical: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret).expect("HMAC accepts keys of any length");
    mac.update(canonical.as_bytes());
    mac.finalize()
        .into_bytes()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

// Compares the hex digests in constant time, so a wrong signature does not reveal how many leading characters matched.
pub fn verify(secret: &[u8], canonical: &str, provided_hex: &str) -> Result<(), SignatureError> {
    let expected = sign(secret, canonical);
    if bool::from(expected.as_bytes().ct_eq(provided_hex.trim().as_bytes())) {
        Ok(())
    } else {
        Err(SignatureError::SignatureInvalid)
    }
}

pub fn check_timestamp(timestamp: &str, now_unix: i64) -> Result<(), SignatureError> {
    let sent: i64 = timestamp.parse().map_err(|_| SignatureError::TimestampInvalid)?;
    if (now_unix - sent).abs() <= MAX_SKEW_SECONDS {
        Ok(())
    } else {
        Err(SignatureError::TimestampInvalid)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &[u8] = b"test-signing-secret";
    const NOW: i64 = 1_800_000_000;

    fn signed(query: &str) -> (String, String) {
        let canonical = canonical_string("GET", "/api/export/cost", query, &NOW.to_string());
        let signature = sign(SECRET, &canonical);
        (canonical, signature)
    }

    #[test]
    fn valid_signature_verifies() {
        let (canonical, signature) = signed("store_id=com.x&platform=meta");
        assert_eq!(verify(SECRET, &canonical, &signature), Ok(()));
    }

    #[test]
    fn query_order_does_not_change_the_signature() {
        let (_, signature) = signed("store_id=com.x&platform=meta,tiktok");
        let reordered = canonical_string(
            "GET",
            "/api/export/cost",
            "platform=meta,tiktok&store_id=com.x",
            &NOW.to_string(),
        );
        assert_eq!(verify(SECRET, &reordered, &signature), Ok(()));
    }

    #[test]
    fn tampered_query_fails() {
        let (_, signature) = signed("store_id=com.x&platform=meta");
        let tampered = canonical_string(
            "GET",
            "/api/export/cost",
            "store_id=com.y&platform=meta",
            &NOW.to_string(),
        );
        assert_eq!(
            verify(SECRET, &tampered, &signature),
            Err(SignatureError::SignatureInvalid)
        );
    }

    #[test]
    fn wrong_secret_fails() {
        let (canonical, signature) = signed("store_id=com.x&platform=meta");
        assert_eq!(
            verify(b"another-secret", &canonical, &signature),
            Err(SignatureError::SignatureInvalid)
        );
    }

    #[test]
    fn empty_or_truncated_signature_fails() {
        let (canonical, signature) = signed("store_id=com.x&platform=meta");
        assert!(verify(SECRET, &canonical, "").is_err());
        assert!(verify(SECRET, &canonical, &signature[..10]).is_err());
    }

    #[test]
    fn timestamp_window_is_five_minutes_each_side() {
        assert_eq!(check_timestamp(&(NOW - 300).to_string(), NOW), Ok(()));
        assert_eq!(check_timestamp(&(NOW + 300).to_string(), NOW), Ok(()));
        assert_eq!(
            check_timestamp(&(NOW - 301).to_string(), NOW),
            Err(SignatureError::TimestampInvalid)
        );
        assert_eq!(
            check_timestamp(&(NOW + 301).to_string(), NOW),
            Err(SignatureError::TimestampInvalid)
        );
    }

    #[test]
    fn non_numeric_timestamp_is_refused() {
        assert_eq!(check_timestamp("yesterday", NOW), Err(SignatureError::TimestampInvalid));
        assert_eq!(check_timestamp("", NOW), Err(SignatureError::TimestampInvalid));
    }

    #[test]
    fn sorted_query_ignores_empty_segments_and_order() {
        assert_eq!(sorted_query("b=2&a=1&&c=3"), "a=1&b=2&c=3");
        assert_eq!(sorted_query(""), "");
    }
}
