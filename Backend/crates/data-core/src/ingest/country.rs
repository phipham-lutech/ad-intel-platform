use std::collections::HashMap;

use chrono::{NaiveDate, Offset, TimeZone};
use chrono_tz::Tz;
use contracts::ingest_raw_v1::IngestRaw;

use super::account::AccountContext;
use super::error::{ProcessError, Rejection, RowIssue, reason};
use super::finalize::{Finalized, fx_error, priced_fact};
use super::fx::{self, FxQuote, FxRates};
use super::mmp::mmp_code;
use super::rows::{CountryDeliveryFact, FactRow, SourceCountryDeliveryRow, SourceDeliveryRow, SourceRow, SourceTime};
use super::time::ReportingSlot;
use super::validate::{code, validate_delivery};

// ISO 3166 leaves ZZ to users; CLDR and most ad tools read it as "unknown region". Every country a source cannot name
// lands here, so a day's country rows still add up to the day.
pub const UNKNOWN_COUNTRY: &str = "ZZ";

const UTC7_SECONDS: i32 = 7 * 3600;

pub fn is_country_code(value: &str) -> bool {
    value.len() == 2 && value.bytes().all(|byte| byte.is_ascii_uppercase())
}

// The stored code of what a source called the country: an alpha-2 code in any case, or ZZ for anything else (absent,
// empty, "unknown", a name).
pub fn country_code(raw: Option<&str>) -> String {
    let upper = raw.map(|value| value.trim().to_ascii_uppercase()).unwrap_or_default();
    if is_country_code(&upper) {
        upper
    } else {
        UNKNOWN_COUNTRY.to_owned()
    }
}

// Whether the Ad Account clock is UTC+7 over the whole local day, so its calendar day is the Reporting Date.
pub fn on_reporting_clock(timezone: Tz, date: NaiveDate) -> bool {
    [0, 23].into_iter().all(|hour| {
        date.and_hms_opt(hour, 0, 0)
            .and_then(|local| timezone.from_local_datetime(&local).earliest())
            .is_some_and(|instant| instant.offset().fix().local_minus_utc() == UTC7_SECONDS)
    })
}

// A by-country delivery batch: the FR-ING-06 checks of delivery, then the FX Rate of the day. The rows stay on the Ad
// Account's calendar day: no platform splits a country row by hour, so it cannot be moved to the UTC+7 day either.
// UNVERIFIED(SPK-003): Meta dates a country row by the Ad Account's calendar day, as it does a daily row without
// breakdown
pub(super) async fn finalize_country(
    message: &IngestRaw,
    account: &AccountContext,
    fx: &dyn FxRates,
    rows: Vec<SourceRow>,
) -> Result<Finalized, ProcessError> {
    let mut issues = Vec::new();
    let mut seen: HashMap<(String, String, NaiveDate), usize> = HashMap::new();
    let mut country_rows: Vec<SourceCountryDeliveryRow> = Vec::with_capacity(rows.len());
    for (index, row) in rows.into_iter().enumerate() {
        let SourceRow::CountryDelivery(row) = row else {
            issues.push(RowIssue::new(
                index,
                "kind",
                mmp_code::MIXED_ROW_KINDS,
                "a by-country delivery batch carries only by-country delivery rows",
            ));
            continue;
        };
        issues.extend(validate_delivery(index, &row.delivery, true));
        if !is_country_code(&row.country_code) {
            issues.push(RowIssue::new(
                index,
                "country_code",
                code::COUNTRY_INVALID,
                format!("{:?} is not an ISO 3166 alpha-2 code", row.country_code),
            ));
        }
        if let SourceTime::Day { date } = row.delivery.time {
            let key = (row.delivery.ad_external_id.clone(), row.country_code.clone(), date);
            if let Some(&first) = seen.get(&key).filter(|_| row.country_code == UNKNOWN_COUNTRY) {
                // Meta labels several kinds of unknown country differently; they all land on ZZ, so they add up.
                merge_into(&mut country_rows[first].delivery, &row.delivery);
                continue;
            }
            if seen.insert(key, country_rows.len()).is_some() {
                issues.push(RowIssue::new(
                    index,
                    "country_code",
                    code::DUPLICATE_ROW,
                    format!(
                        "ad {} already has a {} row on {date}",
                        row.delivery.ad_external_id, row.country_code
                    ),
                ));
            }
        }
        country_rows.push(row);
    }
    if !issues.is_empty() {
        let detail = format!("{} invalid row problem(s)", issues.len());
        return Err(Rejection::with_issues(reason::VALIDATION_FAILED, detail, issues).into());
    }

    let mut quotes: HashMap<(String, NaiveDate), FxQuote> = HashMap::new();
    let mut facts = Vec::with_capacity(country_rows.len());
    for row in country_rows {
        let SourceTime::Day { date } = row.delivery.time else {
            continue;
        };
        let currency = row.delivery.currency.clone().unwrap_or_default();
        let key = (currency.clone(), date);
        let quote = match quotes.get(&key) {
            Some(quote) => *quote,
            None => {
                let quote = fx::quote(fx, &currency, date).await.map_err(fx_error)?;
                quotes.insert(key, quote);
                quote
            }
        };
        let slot = ReportingSlot { date, hour: 0 };
        facts.push(CountryDeliveryFact {
            account_calendar_day: !on_reporting_clock(account.timezone, date),
            delivery: priced_fact(message, &row.delivery, slot, currency, quote, false),
            country_code: row.country_code,
        });
    }
    let fx_provisional = if facts.is_empty() {
        message.fx_provisional
    } else {
        facts.iter().any(|fact| fact.delivery.fx_provisional)
    };
    Ok(Finalized {
        rows: facts.into_iter().map(FactRow::CountryDelivery).collect(),
        warnings: Vec::new(),
        fx_provisional,
    })
}

fn merge_into(target: &mut SourceDeliveryRow, extra: &SourceDeliveryRow) {
    let add = |left: Option<i64>, right: Option<i64>| match (left, right) {
        (None, None) => None,
        (left, right) => Some(left.unwrap_or(0) + right.unwrap_or(0)),
    };
    target.spend += extra.spend;
    target.impressions += extra.impressions;
    target.link_clicks += extra.link_clicks;
    target.all_clicks += extra.all_clicks;
    target.click_through_installs = add(target.click_through_installs, extra.click_through_installs);
    target.view_through_installs = add(target.view_through_installs, extra.view_through_installs);
    target.hook_views = add(target.hook_views, extra.hook_views);
    target.video_plays = add(target.video_plays, extra.video_plays);
}

#[cfg(test)]
mod tests {
    use rust_decimal::Decimal;

    use super::*;
    use crate::ingest::account::{AccountDirectory, resolve_account};
    use crate::ingest::rows::SourceDeliveryRow;
    use crate::ingest::testing::{StaticAccounts, StaticFx, sample_message};

    fn date(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    fn dec(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    fn row(ad: &str, country: &str, day: &str, spend: &str) -> SourceRow {
        SourceRow::CountryDelivery(SourceCountryDeliveryRow {
            country_code: country.to_owned(),
            delivery: SourceDeliveryRow {
                time: SourceTime::Day { date: date(day) },
                ad_external_id: ad.to_owned(),
                campaign_external_id: "camp-1".to_owned(),
                os: None,
                spend: dec(spend),
                currency: Some("VND".to_owned()),
                impressions: 100,
                link_clicks: 3,
                all_clicks: 4,
                click_through_installs: Some(1),
                view_through_installs: Some(0),
                hook_views: None,
                video_plays: None,
            },
        })
    }

    async fn run(timezone: &str, fx: &StaticFx, rows: Vec<SourceRow>) -> Result<Finalized, ProcessError> {
        let directory = StaticAccounts::new().with_account("meta", "act_1", "VND", timezone);
        let account = resolve_account(&directory as &dyn AccountDirectory, "meta", "act_1")
            .await
            .unwrap();
        let message = sample_message("meta", "act_1", "2026-12-12", false);
        finalize_country(&message, &account, fx, rows).await
    }

    fn facts(finalized: &Finalized) -> Vec<&CountryDeliveryFact> {
        finalized
            .rows
            .iter()
            .filter_map(|row| match row {
                FactRow::CountryDelivery(fact) => Some(fact),
                _ => None,
            })
            .collect()
    }

    fn rejection(result: Result<Finalized, ProcessError>) -> Rejection {
        match result {
            Err(ProcessError::Rejected(rejection)) => rejection,
            other => panic!("expected a rejection, got {other:?}"),
        }
    }

    #[test]
    fn a_country_is_an_upper_case_alpha_2_code_or_zz() {
        assert_eq!(country_code(Some("US")), "US");
        assert_eq!(country_code(Some(" vn ")), "VN");
        for unknown in [None, Some(""), Some("unknown"), Some("USA"), Some("1A"), Some("??")] {
            assert_eq!(country_code(unknown), UNKNOWN_COUNTRY, "{unknown:?}");
        }
    }

    #[test]
    fn only_a_day_spent_on_utc_plus_7_is_on_the_reporting_clock() {
        let day = date("2026-12-12");
        assert!(on_reporting_clock(chrono_tz::Asia::Ho_Chi_Minh, day));
        assert!(on_reporting_clock(chrono_tz::Asia::Bangkok, day));
        assert!(!on_reporting_clock(chrono_tz::America::Los_Angeles, day));
        assert!(!on_reporting_clock(chrono_tz::Asia::Singapore, day));
    }

    #[tokio::test]
    async fn each_row_takes_the_fx_rate_of_its_day_and_keeps_its_country() {
        let fx = StaticFx::new().with_rate("VND", "2026-12-12", "25400");
        let out = run(
            "Asia/Ho_Chi_Minh",
            &fx,
            vec![
                row("ad1", "US", "2026-12-12", "1523000"),
                row("ad1", "ZZ", "2026-12-12", "0"),
            ],
        )
        .await
        .unwrap();
        let facts = facts(&out);
        assert_eq!(facts.len(), 2);
        assert_eq!(facts[0].country_code, "US");
        assert_eq!(facts[0].delivery.spend_usd, dec("59.9606"));
        assert_eq!(facts[0].delivery.fx_rate_applied, dec("25400"));
        assert_eq!(facts[0].delivery.reporting_date, date("2026-12-12"));
        assert_eq!(facts[1].delivery.spend_usd.to_string(), "0.0000");
        assert!(
            facts
                .iter()
                .all(|fact| !fact.account_calendar_day && !fact.delivery.fx_provisional)
        );
        assert!(!out.fx_provisional);
    }

    #[tokio::test]
    async fn a_day_without_its_own_rate_is_provisional() {
        let fx = StaticFx::new().with_rate("VND", "2026-12-11", "25300");
        let out = run("Asia/Ho_Chi_Minh", &fx, vec![row("ad1", "VN", "2026-12-12", "1000000")])
            .await
            .unwrap();
        let fact = facts(&out)[0];
        assert_eq!(fact.delivery.spend_usd, dec("39.5257"));
        assert!(fact.delivery.fx_provisional && out.fx_provisional);
    }

    #[tokio::test]
    async fn an_account_off_utc_plus_7_keeps_its_calendar_day_and_flags_it() {
        let fx = StaticFx::new().with_rate("VND", "2026-12-12", "25400");
        let out = run("America/Los_Angeles", &fx, vec![row("ad1", "US", "2026-12-12", "1")])
            .await
            .unwrap();
        let fact = facts(&out)[0];
        assert_eq!(fact.delivery.reporting_date, date("2026-12-12"));
        assert!(fact.account_calendar_day);
    }

    #[tokio::test]
    async fn the_same_ad_country_and_day_twice_is_a_duplicate() {
        let fx = StaticFx::new().with_rate("VND", "2026-12-12", "25400");
        let rejection = rejection(
            run(
                "Asia/Ho_Chi_Minh",
                &fx,
                vec![row("ad1", "US", "2026-12-12", "1"), row("ad1", "US", "2026-12-12", "2")],
            )
            .await,
        );
        assert_eq!(rejection.issues[0].code, code::DUPLICATE_ROW);
        assert_eq!(rejection.issues[0].row, 1);
    }

    #[tokio::test]
    async fn several_unknown_country_rows_of_an_ad_add_up_on_zz() {
        let fx = StaticFx::new().with_rate("VND", "2026-12-12", "25400");
        let out = run(
            "Asia/Ho_Chi_Minh",
            &fx,
            vec![
                row("ad1", "ZZ", "2026-12-12", "10"),
                row("ad1", "ZZ", "2026-12-12", "5"),
            ],
        )
        .await
        .unwrap();
        let facts = facts(&out);
        assert_eq!(facts.len(), 1);
        assert_eq!(facts[0].delivery.spend_original, dec("15"));
        assert_eq!(facts[0].delivery.impressions, 200);
        assert_eq!(facts[0].delivery.click_through_installs, Some(2));
        assert_eq!(facts[0].delivery.hook_views, None);
    }

    #[tokio::test]
    async fn an_hourly_row_a_bad_country_or_a_negative_spend_reject_the_batch() {
        let mut hourly = row("ad1", "us", "2026-12-12", "-1");
        if let SourceRow::CountryDelivery(inner) = &mut hourly {
            inner.delivery.time = SourceTime::Hour {
                date: date("2026-12-12"),
                hour: 3,
            };
        }
        let rejection = rejection(run("Asia/Ho_Chi_Minh", &StaticFx::new(), vec![hourly]).await);
        let codes: Vec<_> = rejection.issues.iter().map(|issue| issue.code).collect();
        assert!(codes.contains(&code::GRANULARITY_MISMATCH));
        assert!(codes.contains(&code::COUNTRY_INVALID));
        assert!(codes.contains(&code::SPEND_NEGATIVE));
    }

    #[tokio::test]
    async fn no_rate_at_all_is_transient() {
        let result = run(
            "Asia/Ho_Chi_Minh",
            &StaticFx::new(),
            vec![row("ad1", "US", "2026-12-12", "1")],
        )
        .await;
        assert!(matches!(result, Err(ProcessError::Transient(_))), "{result:?}");
    }
}
