use async_trait::async_trait;
use chrono_tz::Tz;
use sqlx::PgPool;
use sqlx::types::Uuid;

use super::error::{Rejection, Transient, reason};
use super::time::{REPORTING_TIMEZONE, parse_timezone};

// Who the payload belongs to: the Ad Account row for an Ad Platform source, or the Adjust app token (no Ad Account,
// reported in UTC+7 by contract, see FR-ING-03).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccountContext {
    pub source: String,
    pub external_id: String,
    pub ad_account_id: Option<Uuid>,
    pub currency: Option<String>,
    pub timezone: Tz,
}

impl AccountContext {
    pub fn adjust(app_token: &str) -> Self {
        Self {
            source: "adjust".to_owned(),
            external_id: app_token.to_owned(),
            ad_account_id: None,
            currency: None,
            timezone: REPORTING_TIMEZONE,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccountRecord {
    pub ad_account_id: Option<Uuid>,
    pub currency: String,
    pub timezone: String,
}

#[async_trait]
pub trait AccountDirectory: Send + Sync {
    async fn find(&self, platform_code: &str, external_id: &str) -> Result<Option<AccountRecord>, Transient>;
}

pub async fn resolve_account(
    directory: &dyn AccountDirectory,
    source: &str,
    account_id: &str,
) -> Result<AccountContext, super::error::ProcessError> {
    if source == "adjust" {
        return Ok(AccountContext::adjust(account_id));
    }
    let record = directory.find(source, account_id).await?.ok_or_else(|| {
        Rejection::new(
            reason::UNKNOWN_AD_ACCOUNT,
            format!("no ad account {source}/{account_id}"),
        )
    })?;
    let timezone = parse_timezone(&record.timezone).ok_or_else(|| {
        Rejection::new(
            reason::UNKNOWN_TIMEZONE,
            format!("ad account {source}/{account_id} has timezone {:?}", record.timezone),
        )
    })?;
    Ok(AccountContext {
        source: source.to_owned(),
        external_id: account_id.to_owned(),
        ad_account_id: record.ad_account_id,
        currency: Some(record.currency),
        timezone,
    })
}

pub struct PgAccountDirectory {
    pool: PgPool,
}

impl PgAccountDirectory {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl AccountDirectory for PgAccountDirectory {
    async fn find(&self, platform_code: &str, external_id: &str) -> Result<Option<AccountRecord>, Transient> {
        let row: Option<(Uuid, String, String)> = sqlx::query_as(
            "SELECT id, currency, timezone FROM ad_accounts WHERE platform_code = $1 AND external_id = $2",
        )
        .bind(platform_code)
        .bind(external_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|err| Transient::new("account_lookup", err.to_string()))?;
        Ok(row.map(|(id, currency, timezone)| AccountRecord {
            ad_account_id: Some(id),
            currency,
            timezone,
        }))
    }
}
