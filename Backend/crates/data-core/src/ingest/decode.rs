use std::io::Read;

use contracts::ingest_raw_v1::IngestRaw;
use sha2::{Digest, Sha256};

use super::error::{Rejection, reason};

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|byte| format!("{byte:02x}")).collect()
}

// The key the worker writes (FR-ING-04). A message whose key points anywhere else is not trusted: data-core only reads
// the one object the message is about.
pub fn expected_r2_key(message: &IngestRaw) -> String {
    format!(
        "raw/{}/{}/{}_{}.json.zst",
        message.source, message.reporting_date, message.account_id, message.sha256
    )
}

pub fn check_r2_key(message: &IngestRaw) -> Result<(), Rejection> {
    let expected = expected_r2_key(message);
    if message.r2_key.as_str() == expected {
        return Ok(());
    }
    Err(Rejection::new(
        reason::R2_KEY_MISMATCH,
        format!("r2_key {} does not match {expected}", message.r2_key),
    ))
}

pub fn decompress(compressed: &[u8], max_bytes: usize) -> Result<Vec<u8>, Rejection> {
    let corrupt = |err: std::io::Error| Rejection::new(reason::CORRUPT_PAYLOAD, format!("zstd decode failed: {err}"));
    let decoder = zstd::stream::read::Decoder::new(compressed).map_err(corrupt)?;
    let mut bytes = Vec::new();
    decoder
        .take(max_bytes as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(corrupt)?;
    if bytes.len() > max_bytes {
        return Err(Rejection::new(
            reason::PAYLOAD_TOO_LARGE,
            format!("payload is larger than {max_bytes} bytes once decompressed"),
        ));
    }
    Ok(bytes)
}

// Decompresses, checks the SHA-256 of the uncompressed bytes against the message (the worker hashes before it
// compresses) and parses the JSON.
pub fn decode_payload(
    message: &IngestRaw,
    compressed: &[u8],
    max_bytes: usize,
) -> Result<serde_json::Value, Rejection> {
    let bytes = decompress(compressed, max_bytes)?;
    let digest = sha256_hex(&bytes);
    if digest != message.sha256.as_str() {
        return Err(Rejection::new(
            reason::SHA256_MISMATCH,
            format!("payload hashes to {digest}, the message says {}", message.sha256),
        ));
    }
    serde_json::from_slice(&bytes)
        .map_err(|err| Rejection::new(reason::CORRUPT_PAYLOAD, format!("payload is not JSON: {err}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ingest::testing::{compress, message_for_payload};

    fn message(payload: &[u8]) -> IngestRaw {
        message_for_payload("meta", "act_1", "delivery", "2026-12-12", false, payload)
    }

    #[test]
    fn decodes_a_valid_payload() {
        let payload = br#"{"data":[1,2]}"#;
        let value = decode_payload(&message(payload), &compress(payload), 1024).unwrap();
        assert_eq!(value["data"][1], 2);
    }

    #[test]
    fn the_key_the_worker_writes_is_accepted_and_any_other_is_not() {
        let good = message(b"{}");
        assert!(check_r2_key(&good).is_ok());
        let mut value = serde_json::to_value(&good).unwrap();
        value["r2_key"] = serde_json::json!(format!("raw/meta/2026-12-12/act_other_{}.json.zst", good.sha256));
        let moved: IngestRaw = serde_json::from_value(value).unwrap();
        assert_eq!(check_r2_key(&moved).unwrap_err().code, reason::R2_KEY_MISMATCH);
    }

    #[test]
    fn garbage_bytes_are_a_corrupt_payload() {
        let err = decode_payload(&message(b"{}"), b"definitely not zstd", 1024).unwrap_err();
        assert_eq!(err.code, reason::CORRUPT_PAYLOAD);
    }

    #[test]
    fn a_digest_that_does_not_match_is_rejected() {
        let err = decode_payload(&message(b"{}"), &compress(br#"{"a":1}"#), 1024).unwrap_err();
        assert_eq!(err.code, reason::SHA256_MISMATCH);
    }

    #[test]
    fn valid_zstd_holding_non_json_is_a_corrupt_payload() {
        let payload = b"not json at all";
        let err = decode_payload(&message(payload), &compress(payload), 1024).unwrap_err();
        assert_eq!(err.code, reason::CORRUPT_PAYLOAD);
    }

    #[test]
    fn a_decompression_bomb_is_stopped_at_the_limit() {
        let payload = vec![b' '; 10_000];
        let err = decode_payload(&message(&payload), &compress(&payload), 1_000).unwrap_err();
        assert_eq!(err.code, reason::PAYLOAD_TOO_LARGE);
    }
}
