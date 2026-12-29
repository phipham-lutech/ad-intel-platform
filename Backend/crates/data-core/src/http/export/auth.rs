use std::net::IpAddr;

use aes_gcm::aead::{Aead, AeadCore, KeyInit, OsRng};
use aes_gcm::{Aes256Gcm, Nonce};
use axum::http::HeaderMap;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use ipnet::IpNet;
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use sqlx::types::Uuid;
use subtle::ConstantTimeEq;

use super::consumers::parse_network;
use super::error::ExportError;
use super::signing::{self, SIGNATURE_HEADER, SignatureError, TIMESTAMP_HEADER};

pub const API_KEY_HEADER: &str = "x-api-key";
const LAST_USED_THROTTLE: &str = "1 minute";
const NONCE_LEN: usize = 12;
const MIN_ENV_SECRET_LEN: usize = 32;

// The 32-byte key that opens the encrypted signing secrets. It comes from EXPORT_SECRET_KEY (base64) and never from
// the database.
#[derive(Clone)]
pub struct SecretKey([u8; 32]);

impl SecretKey {
    pub fn from_base64(value: &str) -> Result<Self, String> {
        let bytes = STANDARD
            .decode(value.trim())
            .map_err(|error| format!("EXPORT_SECRET_KEY is not valid base64: {error}"))?;
        let key: [u8; 32] = bytes
            .try_into()
            .map_err(|_| "EXPORT_SECRET_KEY must decode to exactly 32 bytes".to_owned())?;
        Ok(Self(key))
    }

    // Stored form is base64(nonce || AES-256-GCM ciphertext), with a new random nonce for every secret.
    pub fn seal(&self, secret: &[u8]) -> Result<String, String> {
        let cipher = Aes256Gcm::new_from_slice(&self.0).map_err(|error| error.to_string())?;
        let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
        let sealed = cipher
            .encrypt(&nonce, secret)
            .map_err(|_| "the signing secret cannot be encrypted".to_owned())?;
        Ok(STANDARD.encode([nonce.as_slice(), &sealed].concat()))
    }

    fn open(&self, sealed_b64: &str) -> Result<Vec<u8>, ExportError> {
        let bytes = STANDARD.decode(sealed_b64).map_err(ExportError::internal)?;
        if bytes.len() <= NONCE_LEN {
            return Err(ExportError::internal("signing secret ciphertext is too short"));
        }
        let (nonce, sealed) = bytes.split_at(NONCE_LEN);
        let cipher = Aes256Gcm::new_from_slice(&self.0).map_err(ExportError::internal)?;
        cipher
            .decrypt(Nonce::from_slice(nonce), sealed)
            .map_err(|_| ExportError::internal("signing secret cannot be decrypted"))
    }
}

// The request as the authentication step sees it. `path` and `raw_query` are exactly what the Cost Consumer signed.
pub struct Caller<'a> {
    pub headers: &'a HeaderMap,
    pub client_ip: Option<IpAddr>,
    pub path: &'a str,
    pub raw_query: &'a str,
}

// `id` is None for the consumer set in the environment, which has no database row. `store_ids` None means every App.
#[derive(Debug, Clone)]
pub struct Consumer {
    pub id: Option<Uuid>,
    pub store_ids: Option<Vec<String>>,
}

// The consumer set by EXPORT_API_KEY, EXPORT_SIGNING_SECRET and EXPORT_ALLOWED_IPS. It may read every App.
#[derive(Clone)]
pub struct EnvConsumer {
    key_hash: String,
    signing_secret: Vec<u8>,
    networks: Vec<IpNet>,
}

impl EnvConsumer {
    pub fn new(api_key: &str, signing_secret: &str, allowed_ips: &str) -> Result<Self, String> {
        for (name, value) in [("EXPORT_API_KEY", api_key), ("EXPORT_SIGNING_SECRET", signing_secret)] {
            if value.len() < MIN_ENV_SECRET_LEN {
                return Err(format!("{name} must be at least {MIN_ENV_SECRET_LEN} characters"));
            }
        }
        let networks = allowed_ips
            .split(',')
            .map(str::trim)
            .filter(|item| !item.is_empty())
            .map(parse_network)
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| format!("EXPORT_ALLOWED_IPS: {error}"))?;
        if networks.is_empty() {
            return Err("EXPORT_ALLOWED_IPS needs at least one IP address".to_owned());
        }
        Ok(Self {
            key_hash: hash_api_key(api_key),
            signing_secret: signing_secret.as_bytes().to_vec(),
            networks,
        })
    }

    fn owns(&self, key_hash: &str) -> bool {
        self.key_hash.as_bytes().ct_eq(key_hash.as_bytes()).into()
    }
}

// The api service stores the lowercase hex SHA-256 of the whole key string, so one indexed lookup authenticates.
pub fn hash_api_key(plain: &str) -> String {
    Sha256::digest(plain.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

// The host nginx sets X-Forwarded-For to the address it received from, and the web nginx passes it on unchanged, so the
// last entry is the client. The socket address is used only when no proxy header is present (direct connections).
pub fn client_ip(headers: &HeaderMap, socket: Option<IpAddr>) -> Option<IpAddr> {
    let forwarded = headers
        .get("x-forwarded-for")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.rsplit(',').next())
        .and_then(|last| last.trim().parse::<IpAddr>().ok());
    forwarded.or(socket)
}

fn header<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

// Checks run in this order: key, client IP, timestamp, signature. A refused call is still logged by the caller.
pub async fn authenticate(
    pool: &PgPool,
    key: Option<&SecretKey>,
    env_consumer: Option<&EnvConsumer>,
    caller: &Caller<'_>,
    now_unix: i64,
) -> Result<Consumer, ExportError> {
    let plain = header(caller.headers, API_KEY_HEADER).ok_or(ExportError::Unauthenticated)?;
    let key_hash = hash_api_key(plain);
    if let Some(consumer) = env_consumer.filter(|consumer| consumer.owns(&key_hash)) {
        check_ip(&consumer.networks, caller.client_ip)?;
        check_signature(caller, now_unix, || Ok(consumer.signing_secret.clone()))?;
        return Ok(Consumer {
            id: None,
            store_ids: None,
        });
    }
    let key = key.ok_or(ExportError::Unauthenticated)?;
    let row: Option<(Uuid, String, Vec<String>, Vec<String>)> = sqlx::query_as(
        "SELECT id, signing_secret_ciphertext, ip_allowlist::text[], store_ids FROM cost_consumers \
         WHERE key_hash = $1 AND status = 'active'",
    )
    .bind(key_hash)
    .fetch_optional(pool)
    .await?;
    let (id, sealed_secret, allowlist, store_ids) = row.ok_or(ExportError::Unauthenticated)?;

    let networks: Vec<IpNet> = allowlist
        .iter()
        .map(|cidr| cidr.parse::<IpNet>())
        .collect::<Result<_, _>>()
        .map_err(ExportError::internal)?;
    check_ip(&networks, caller.client_ip)?;
    check_signature(caller, now_unix, || key.open(&sealed_secret))?;

    touch_last_used(pool.clone(), id);
    Ok(Consumer {
        id: Some(id),
        store_ids: Some(store_ids),
    })
}

fn check_ip(networks: &[IpNet], client_ip: Option<IpAddr>) -> Result<(), ExportError> {
    let ip = client_ip.ok_or(ExportError::IpNotAllowed)?;
    if networks.iter().any(|network| network.contains(&ip)) {
        Ok(())
    } else {
        Err(ExportError::IpNotAllowed)
    }
}

// The secret is opened only after the headers are known to be there.
fn check_signature(
    caller: &Caller<'_>,
    now_unix: i64,
    secret: impl FnOnce() -> Result<Vec<u8>, ExportError>,
) -> Result<(), ExportError> {
    let timestamp = header(caller.headers, TIMESTAMP_HEADER).ok_or(ExportError::TimestampInvalid)?;
    signing::check_timestamp(timestamp, now_unix).map_err(|_| ExportError::TimestampInvalid)?;

    let signature = header(caller.headers, SIGNATURE_HEADER).ok_or(ExportError::SignatureInvalid)?;
    let canonical = signing::canonical_string("GET", caller.path, caller.raw_query, timestamp);
    signing::verify(&secret()?, &canonical, signature).map_err(|error| match error {
        SignatureError::SignatureInvalid | SignatureError::TimestampInvalid => ExportError::SignatureInvalid,
    })
}

// Off the request path and at most once a minute per consumer, so a busy consumer never waits on a write.
fn touch_last_used(pool: PgPool, consumer_id: Uuid) {
    tokio::spawn(async move {
        let sql = format!(
            "UPDATE cost_consumers SET last_used_at = now() \
             WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '{LAST_USED_THROTTLE}')"
        );
        if let Err(error) = sqlx::query(&sql).bind(consumer_id).execute(&pool).await {
            tracing::warn!(%error, "could not record cost consumer use");
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_is_sha256_hex_of_the_whole_key() {
        assert_eq!(
            hash_api_key("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn secret_key_must_be_32_bytes_of_base64() {
        assert!(SecretKey::from_base64(&STANDARD.encode([7u8; 32])).is_ok());
        assert!(SecretKey::from_base64(&STANDARD.encode([7u8; 16])).is_err());
        assert!(SecretKey::from_base64("not base64!!").is_err());
    }

    #[test]
    fn env_consumer_refuses_weak_or_missing_values() {
        let long = "x".repeat(MIN_ENV_SECRET_LEN);
        let error = |key: &str, secret: &str, ips: &str| EnvConsumer::new(key, secret, ips).err().unwrap();
        assert!(EnvConsumer::new(&long, &long, "203.0.113.10, 198.51.100.0/24").is_ok());
        assert!(error("CHANGE_ME", &long, "203.0.113.10").contains("EXPORT_API_KEY"));
        assert!(error(&long, "CHANGE_ME", "203.0.113.10").contains("EXPORT_SIGNING_SECRET"));
        assert!(error(&long, &long, " , ").contains("EXPORT_ALLOWED_IPS"));
        assert!(error(&long, &long, "0.0.0.0/0").contains("every address"));
    }

    #[test]
    fn sealed_secret_round_trips_and_rejects_tampering() {
        let key = SecretKey([9u8; 32]);
        let encoded = key.seal(b"the-secret").unwrap();
        assert_eq!(key.open(&encoded).unwrap(), b"the-secret");
        assert_ne!(key.seal(b"the-secret").unwrap(), encoded);

        let mut corrupted = STANDARD.decode(&encoded).unwrap();
        let last = corrupted.len() - 1;
        corrupted[last] ^= 1;
        assert!(key.open(&STANDARD.encode(&corrupted)).is_err());
        assert!(SecretKey([8u8; 32]).open(&encoded).is_err());
    }

    #[test]
    fn client_ip_prefers_the_last_forwarded_hop() {
        let mut headers = HeaderMap::new();
        headers.insert("x-forwarded-for", "203.0.113.9, 10.0.0.2".parse().unwrap());
        assert_eq!(client_ip(&headers, None), Some("10.0.0.2".parse().unwrap()));
        assert_eq!(
            client_ip(&HeaderMap::new(), Some("192.0.2.1".parse().unwrap())),
            Some("192.0.2.1".parse().unwrap())
        );
    }
}
