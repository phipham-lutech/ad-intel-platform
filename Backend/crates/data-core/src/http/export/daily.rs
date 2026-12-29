use std::collections::BTreeSet;

use chrono::NaiveDate;
use rust_decimal::{Decimal, RoundingStrategy};
use serde::Serialize;
use sqlx::PgPool;
use sqlx::types::Uuid;

use super::build::MONEY_SCALE;
use super::error::ExportError;
use super::params::{DateRange, PLATFORMS, first};
use super::quality::Quality;

// The names the daily consumer uses for our platform codes, spelled exactly as in its contract ("bussiness" included).
// A platform missing here goes by its own code.
const NETWORK_NAMES: [(&str, &str); 3] = [
    ("google", "google-ads"),
    ("meta", "meta-ads"),
    ("tiktok", "tiktok-bussiness"),
];
const OPERATING_SYSTEMS: [&str; 2] = ["android", "ios"];

// An iOS App answers to its bundle ID and to its App Store number. Apps outside the consumer's scope are never matched,
// so a refused caller cannot tell an unknown package from a forbidden one.
const APP_SQL: &str = "\
SELECT id, store_id, os, bundle_id \
FROM apps \
WHERE (store_id = $1 OR bundle_id = $1) AND ($2::text[] IS NULL OR store_id = ANY($2)) AND ($3::text IS NULL OR os = $3) \
ORDER BY os, id";

const DAILY_COST_SQL: &str = "\
SELECT f.platform_code, f.reporting_date, f.original_currency, sum(f.spend_original) \
FROM fact_delivery_hourly f \
WHERE f.app_id = $1 AND f.platform_code = ANY($2) AND f.reporting_date BETWEEN $3 AND $4 \
GROUP BY f.platform_code, f.reporting_date, f.original_currency \
ORDER BY f.reporting_date, f.platform_code, f.original_currency";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DailyParams {
    pub package_id: String,
    pub os: Option<String>,
    pub platforms: Vec<String>,
    pub range: DateRange,
}

// package_id is the Store ID of the App on both systems. An Android row also has it as package_name; an iOS row has the
// bundle_id instead, null until the workers find it. The field of the other system is null, so every row has one shape.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct DailyCost {
    pub package_id: String,
    pub os: String,
    pub package_name: Option<String>,
    pub bundle_id: Option<String>,
    pub network: String,
    pub date: String,
    pub ad_spend: String,
    pub currency: String,
}

// An object rather than a bare list: a day whose data never came has no row to carry its warning.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct DailyExport {
    #[serde(flatten)]
    pub quality: Quality,
    pub data: Vec<DailyCost>,
}

#[derive(Debug, sqlx::FromRow)]
pub struct ExportApp {
    pub id: Uuid,
    pub store_id: String,
    pub os: String,
    pub bundle_id: Option<String>,
}

pub(super) fn network_of(platform: &str) -> &str {
    NETWORK_NAMES
        .iter()
        .find(|(code, _)| *code == platform)
        .map_or(platform, |(_, name)| name)
}

// `network` may repeat and may hold comma-separated values, like `platform` on the campaign route. Without it every
// network is returned.
fn platforms(pairs: &[(String, String)]) -> Result<Vec<String>, ExportError> {
    let mut selected = BTreeSet::new();
    for (_, value) in pairs.iter().filter(|(name, _)| name == "network") {
        for token in value.split(',').map(str::trim) {
            let platform = PLATFORMS
                .iter()
                .find(|platform| network_of(platform) == token)
                .ok_or_else(|| ExportError::NetworkInvalid { value: value.clone() })?;
            selected.insert((*platform).to_owned());
        }
    }
    if selected.is_empty() {
        selected.extend(PLATFORMS.map(str::to_owned));
    }
    Ok(selected.into_iter().collect())
}

impl DailyParams {
    pub fn parse(pairs: &[(String, String)], today: NaiveDate) -> Result<Self, ExportError> {
        let package_id = first(pairs, "package_id")
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or(ExportError::PackageIdRequired)?
            .to_owned();
        let os = first(pairs, "os").map(str::to_owned);
        if let Some(value) = os.as_ref().filter(|value| !OPERATING_SYSTEMS.contains(&value.as_str())) {
            return Err(ExportError::OsInvalid { value: value.clone() });
        }
        Ok(Self {
            package_id,
            os,
            platforms: platforms(pairs)?,
            range: DateRange::parse(pairs, today)?,
        })
    }
}

// One package name can belong to both an Android and an iOS App. A call reads one App, so the caller must choose.
// Without a scope every App can be read.
pub async fn find_app(pool: &PgPool, params: &DailyParams, scope: Option<&[String]>) -> Result<ExportApp, ExportError> {
    let mut apps: Vec<ExportApp> = sqlx::query_as(APP_SQL)
        .bind(&params.package_id)
        .bind(scope)
        .bind(&params.os)
        .fetch_all(pool)
        .await?;
    if apps.len() > 1 {
        return Err(ExportError::PackageIdAmbiguous);
    }
    apps.pop().ok_or(ExportError::PackageIdForbidden)
}

pub fn ad_spend(value: Decimal) -> String {
    value
        .round_dp_with_strategy(MONEY_SCALE, RoundingStrategy::MidpointAwayFromZero)
        .normalize()
        .to_string()
}

pub async fn read(pool: &PgPool, app: &ExportApp, params: &DailyParams) -> Result<Vec<DailyCost>, ExportError> {
    let package_name = (app.os == "android").then(|| app.store_id.clone());
    let rows: Vec<(String, NaiveDate, String, Decimal)> = sqlx::query_as(DAILY_COST_SQL)
        .bind(app.id)
        .bind(&params.platforms)
        .bind(params.range.from)
        .bind(params.range.to)
        .fetch_all(pool)
        .await?;
    Ok(rows
        .into_iter()
        .map(|(platform, date, currency, spend)| DailyCost {
            package_id: app.store_id.clone(),
            os: app.os.clone(),
            package_name: package_name.clone(),
            bundle_id: app.bundle_id.clone(),
            network: network_of(&platform).to_owned(),
            date: date.to_string(),
            ad_spend: ad_spend(spend),
            currency,
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(items: &[(&str, &str)]) -> Result<DailyParams, ExportError> {
        let pairs: Vec<(String, String)> = items.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect();
        DailyParams::parse(&pairs, NaiveDate::from_ymd_opt(2026, 12, 20).unwrap())
    }

    #[test]
    fn package_id_is_required() {
        assert!(matches!(parse(&[]), Err(ExportError::PackageIdRequired)));
        assert!(matches!(
            parse(&[("package_id", " ")]),
            Err(ExportError::PackageIdRequired)
        ));
    }

    #[test]
    fn every_network_is_returned_when_none_is_asked_for() {
        let params = parse(&[("package_id", "com.x")]).unwrap();
        assert_eq!(
            params.platforms,
            vec!["applovin", "google", "meta", "mintegral", "tiktok"]
        );
        assert_eq!(params.os, None);
    }

    #[test]
    fn networks_use_the_consumer_names() {
        let params = parse(&[
            ("package_id", "com.x"),
            ("network", "tiktok-bussiness,meta-ads"),
            ("network", "google-ads"),
        ])
        .unwrap();
        assert_eq!(params.platforms, vec!["google", "meta", "tiktok"]);
        for value in ["meta", "meta-ads,foo", ""] {
            assert!(matches!(
                parse(&[("package_id", "com.x"), ("network", value)]),
                Err(ExportError::NetworkInvalid { .. })
            ));
        }
    }

    #[test]
    fn os_is_validated() {
        let params = parse(&[("package_id", "com.x"), ("os", "ios")]).unwrap();
        assert_eq!(params.os.as_deref(), Some("ios"));
        assert!(matches!(
            parse(&[("package_id", "com.x"), ("os", "windows")]),
            Err(ExportError::OsInvalid { .. })
        ));
    }

    #[test]
    fn ad_spend_has_no_trailing_zeros() {
        for (value, expected) in [
            ("2.500000", "2.5"),
            ("150000.000000", "150000"),
            ("0.000000", "0"),
            ("1.234550", "1.2346"),
        ] {
            assert_eq!(ad_spend(value.parse().unwrap()), expected);
        }
    }
}
