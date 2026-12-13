use async_trait::async_trait;
use aws_sdk_s3::config::{
    BehaviorVersion, Credentials, Region, RequestChecksumCalculation, ResponseChecksumValidation,
};

use super::config::R2Config;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ObjectStoreError {
    NotFound,
    TooLarge { limit: usize },
    Unavailable(String),
}

impl std::fmt::Display for ObjectStoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotFound => f.write_str("object not found"),
            Self::TooLarge { limit } => write!(f, "object is larger than {limit} bytes"),
            Self::Unavailable(detail) => write!(f, "object store unavailable: {detail}"),
        }
    }
}

impl std::error::Error for ObjectStoreError {}

#[async_trait]
pub trait RawObjectStore: Send + Sync {
    // Reads one object, refusing to buffer more than `max_bytes` so a hostile or corrupt object cannot exhaust memory.
    async fn get(&self, key: &str, max_bytes: usize) -> Result<Vec<u8>, ObjectStoreError>;
}

pub struct R2ObjectStore {
    client: aws_sdk_s3::Client,
    bucket: String,
}

impl R2ObjectStore {
    pub fn new(config: &R2Config) -> Self {
        let credentials = Credentials::new(
            &config.access_key_id,
            &config.secret_access_key,
            None,
            None,
            "adintel-r2",
        );
        let settings = aws_sdk_s3::Config::builder()
            .behavior_version(BehaviorVersion::latest())
            .region(Region::new(config.region.clone()))
            .endpoint_url(&config.endpoint)
            .force_path_style(true)
            .credentials_provider(credentials)
            .request_checksum_calculation(RequestChecksumCalculation::WhenRequired)
            .response_checksum_validation(ResponseChecksumValidation::WhenRequired)
            .build();
        Self {
            client: aws_sdk_s3::Client::from_conf(settings),
            bucket: config.bucket.clone(),
        }
    }
}

#[async_trait]
impl RawObjectStore for R2ObjectStore {
    async fn get(&self, key: &str, max_bytes: usize) -> Result<Vec<u8>, ObjectStoreError> {
        let output = self
            .client
            .get_object()
            .bucket(&self.bucket)
            .key(key)
            .send()
            .await
            .map_err(|err| {
                if err.as_service_error().is_some_and(|service| service.is_no_such_key()) {
                    ObjectStoreError::NotFound
                } else {
                    ObjectStoreError::Unavailable(aws_sdk_s3::error::DisplayErrorContext(&err).to_string())
                }
            })?;
        if output.content_length().is_some_and(|length| length > max_bytes as i64) {
            return Err(ObjectStoreError::TooLarge { limit: max_bytes });
        }
        let mut body = output.body;
        let mut bytes = Vec::new();
        while let Some(chunk) = body
            .try_next()
            .await
            .map_err(|err| ObjectStoreError::Unavailable(err.to_string()))?
        {
            if bytes.len() + chunk.len() > max_bytes {
                return Err(ObjectStoreError::TooLarge { limit: max_bytes });
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    }
}
