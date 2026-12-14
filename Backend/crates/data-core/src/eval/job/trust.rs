use std::collections::BTreeMap;
use std::time::Duration;

use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;

use super::facts::{AccountTrustFacts, SubjectFacts};
use crate::eval::trust::{Tier, TrustInputs};

// A subject that was never synced is as stale as a Freshness can get; one year is far beyond four times any SLA.
const NEVER_SYNCED_AGE: Duration = Duration::from_secs(365 * 24 * 60 * 60);

// The Data Trust inputs of a subject plus the instant of its last sync, which the inputs hash records instead of the
// age so the hash does not change with the clock.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrustBasis {
    pub inputs: TrustInputs,
    pub last_synced_at: Option<DateTime<Utc>>,
}

// Data Trust is measured on the Ad Accounts a subject's Spend is booked on (Watermarks and Spend revisions exist per
// Ad Account, not per Campaign):
//   - Coverage: Watermark hours that are ok over the hours expected, summed over its Ad Accounts;
//   - Freshness: the age of the latest sync of any of them, against the SLA of the tier of the subject's latest day of
//     delivery;
//   - Revision Stability: the Spend revisions of the last 7 days over the Spend of the same Ad Accounts.
pub fn trust_basis(
    subject: &SubjectFacts,
    accounts: &BTreeMap<String, AccountTrustFacts>,
    eval_date: NaiveDate,
    as_of: DateTime<Utc>,
) -> TrustBasis {
    let mut ok_hours = 0_u32;
    let mut expected_hours = 0_u32;
    let mut spend_7d_usd = Decimal::ZERO;
    let mut revisions = Vec::new();
    let mut last_synced_at: Option<DateTime<Utc>> = None;
    for account_id in &subject.ad_account_ids {
        let Some(account) = accounts.get(account_id) else {
            continue;
        };
        ok_hours = ok_hours.saturating_add(account.ok_hours);
        expected_hours = expected_hours.saturating_add(account.expected_hours);
        spend_7d_usd = spend_7d_usd.saturating_add(account.spend_7d_usd);
        revisions.extend(account.revisions.iter().copied());
        last_synced_at = last_synced_at.max(account.last_synced_at);
    }
    let last_sync_age = last_synced_at.map_or(NEVER_SYNCED_AGE, |synced| {
        (as_of - synced).to_std().unwrap_or(Duration::ZERO)
    });
    TrustBasis {
        inputs: TrustInputs {
            ok_hours,
            expected_hours,
            tier: tier_of(subject, eval_date),
            last_sync_age,
            spend_7d_usd,
            revisions,
        },
        last_synced_at,
    }
}

fn tier_of(subject: &SubjectFacts, eval_date: NaiveDate) -> Tier {
    let latest = subject
        .delivery
        .iter()
        .filter(|row| row.date <= eval_date && row.spend_usd > Decimal::ZERO)
        .map(|row| row.date)
        .max();
    match latest {
        Some(date) => Tier::for_days_ago(u32::try_from((eval_date - date).num_days()).unwrap_or(0)),
        None => Tier::CohortMaturity,
    }
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;

    use super::*;
    use crate::eval::job::facts::DeliveryDay;
    use crate::eval::score::Level;
    use crate::eval::trust::SpendRevision;

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    fn day(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    fn subject(accounts: &[&str], last_delivery: &str) -> SubjectFacts {
        SubjectFacts {
            level: Level::Campaign,
            subject_id: "c1".to_owned(),
            platform_code: "meta".to_owned(),
            ad_account_ids: accounts.iter().map(|id| (*id).to_owned()).collect(),
            delivery: vec![DeliveryDay {
                date: day(last_delivery),
                spend_usd: d("10"),
                impressions: 1,
                link_clicks: 1,
                click_through_installs: None,
                view_through_installs: None,
                hook_views: None,
            }],
            cohort: Vec::new(),
            past_scores: Vec::new(),
        }
    }

    fn account(ok: u32, expected: u32, synced: Option<DateTime<Utc>>, spend: &str) -> AccountTrustFacts {
        AccountTrustFacts {
            ok_hours: ok,
            expected_hours: expected,
            last_synced_at: synced,
            spend_7d_usd: d(spend),
            revisions: vec![SpendRevision {
                old_spend_usd: d("100"),
                new_spend_usd: d("110"),
            }],
        }
    }

    fn at(hour: u32) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 12, 14, hour, 0, 0).unwrap()
    }

    #[test]
    fn the_figures_of_every_ad_account_are_added() {
        let accounts = BTreeMap::from([
            ("a1".to_owned(), account(300, 336, Some(at(1)), "500")),
            ("a2".to_owned(), account(100, 336, Some(at(2)), "250")),
        ]);

        let basis = trust_basis(
            &subject(&["a1", "a2"], "2026-12-14"),
            &accounts,
            day("2026-12-14"),
            at(3),
        );

        assert_eq!(basis.inputs.ok_hours, 400);
        assert_eq!(basis.inputs.expected_hours, 672);
        assert_eq!(basis.inputs.spend_7d_usd, d("750"));
        assert_eq!(basis.inputs.revisions.len(), 2);
        assert_eq!(basis.last_synced_at, Some(at(2)));
        assert_eq!(basis.inputs.last_sync_age, Duration::from_secs(3_600));
    }

    #[test]
    fn the_tier_follows_the_latest_day_of_delivery() {
        let accounts = BTreeMap::new();
        let tier = |last: &str| {
            trust_basis(&subject(&[], last), &accounts, day("2026-12-14"), at(3))
                .inputs
                .tier
        };

        assert_eq!(tier("2026-12-13"), Tier::Hot);
        assert_eq!(tier("2026-12-09"), Tier::Stabilization);
        assert_eq!(tier("2026-11-01"), Tier::CohortMaturity);
    }

    #[test]
    fn a_subject_that_was_never_synced_is_as_stale_as_it_gets() {
        let basis = trust_basis(
            &subject(&["a1"], "2026-12-14"),
            &BTreeMap::new(),
            day("2026-12-14"),
            at(3),
        );

        assert_eq!(basis.last_synced_at, None);
        assert!(basis.inputs.last_sync_age >= Duration::from_secs(30 * 24 * 60 * 60));
    }

    #[test]
    fn a_sync_after_the_run_clock_counts_as_age_zero() {
        let accounts = BTreeMap::from([("a1".to_owned(), account(1, 1, Some(at(9)), "1"))]);

        let basis = trust_basis(&subject(&["a1"], "2026-12-14"), &accounts, day("2026-12-14"), at(3));

        assert_eq!(basis.inputs.last_sync_age, Duration::ZERO);
    }
}
