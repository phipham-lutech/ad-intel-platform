use std::sync::Arc;

use contracts::ingest_raw_v1::IngestRaw;

use super::account::{AccountContext, AccountDirectory, resolve_account};
use super::decode::{check_r2_key, decode_payload};
use super::error::{ProcessError, Rejection, Transient, reason};
use super::finalize::finalize;
use super::fx::FxRates;
use super::normalizer::{NormalizeInput, NormalizerRegistry};
use super::rows::NormalizedBatch;
use super::store::{ObjectStoreError, RawObjectStore};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PipelineLimits {
    pub max_payload_bytes: usize,
}

impl Default for PipelineLimits {
    fn default() -> Self {
        Self {
            max_payload_bytes: 64 * 1024 * 1024,
        }
    }
}

// One message in, one normalized batch out: parse and check the contract, resolve the Ad Account, read the Raw Payload
// from R2, hand it to the normalizer of its source and kind, then validate, move to UTC+7 and apply FX.
pub struct Pipeline {
    objects: Arc<dyn RawObjectStore>,
    accounts: Arc<dyn AccountDirectory>,
    fx: Arc<dyn FxRates>,
    normalizers: NormalizerRegistry,
    limits: PipelineLimits,
}

impl Pipeline {
    pub fn new(
        objects: Arc<dyn RawObjectStore>,
        accounts: Arc<dyn AccountDirectory>,
        fx: Arc<dyn FxRates>,
        normalizers: NormalizerRegistry,
        limits: PipelineLimits,
    ) -> Self {
        Self {
            objects,
            accounts,
            fx,
            normalizers,
            limits,
        }
    }

    pub async fn process(&self, text: &str) -> Result<NormalizedBatch, ProcessError> {
        let message = parse_message(text)?;
        check_r2_key(&message)?;
        let account = resolve_account(
            self.accounts.as_ref(),
            message.source.as_str(),
            message.account_id.as_str(),
        )
        .await?;

        let compressed = self
            .objects
            .get(message.r2_key.as_str(), self.limits.max_payload_bytes)
            .await
            .map_err(|err| object_error(&message, err))?;
        let payload = decode_payload(&message, &compressed, self.limits.max_payload_bytes)?;

        let normalizer = self
            .normalizers
            .get(message.source.as_str(), message.kind)
            .ok_or_else(|| {
                Rejection::new(
                    reason::NO_NORMALIZER,
                    format!("no normalizer registered for {} {}", message.source, message.kind),
                )
            })?;
        let source_rows = run_normalizer(normalizer, message.clone(), account.clone(), payload).await?;

        let finalized = finalize(&message, &account, self.fx.as_ref(), source_rows).await?;
        Ok(NormalizedBatch {
            message,
            account,
            rows: finalized.rows,
            warnings: finalized.warnings,
            fx_provisional: finalized.fx_provisional,
        })
    }
}

fn parse_message(text: &str) -> Result<IngestRaw, Rejection> {
    let value: serde_json::Value = serde_json::from_str(text)
        .map_err(|err| Rejection::new(reason::MALFORMED_MESSAGE, format!("message is not JSON: {err}")))?;
    contracts::runtime::from_value_located::<IngestRaw>(value)
        .map_err(|detail| Rejection::new(reason::MALFORMED_MESSAGE, detail))
}

fn object_error(message: &IngestRaw, err: ObjectStoreError) -> ProcessError {
    match err {
        ObjectStoreError::NotFound => {
            Rejection::new(reason::OBJECT_MISSING, format!("{} is not on R2", message.r2_key)).into()
        }
        ObjectStoreError::TooLarge { limit } => Rejection::new(
            reason::PAYLOAD_TOO_LARGE,
            format!("{} is larger than {limit} bytes", message.r2_key),
        )
        .into(),
        ObjectStoreError::Unavailable(detail) => Transient::new("r2_get", detail).into(),
    }
}

// Normalizers are synchronous and may parse megabytes of JSON, so they run off the async threads. A panic in one source
// rejects that message only; the consumer keeps running.
async fn run_normalizer(
    normalizer: Arc<dyn super::normalizer::Normalizer>,
    message: IngestRaw,
    account: AccountContext,
    payload: serde_json::Value,
) -> Result<Vec<super::rows::SourceRow>, ProcessError> {
    let joined = tokio::task::spawn_blocking(move || {
        normalizer.normalize(&NormalizeInput {
            message: &message,
            account: &account,
            payload: &payload,
        })
    })
    .await;
    match joined {
        Ok(Ok(rows)) => Ok(rows),
        Ok(Err(err)) => Err(Rejection::new(reason::NORMALIZER_FAILED, err.detail).into()),
        Err(join) if join.is_panic() => Err(Rejection::new(
            reason::NORMALIZER_PANICKED,
            "the normalizer panicked while reading the payload",
        )
        .into()),
        Err(join) => Err(Transient::new("normalizer_task", join.to_string()).into()),
    }
}
