use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, Days, NaiveDate, SecondsFormat, TimeDelta, TimeZone, Utc};
use chrono_tz::Asia::Ho_Chi_Minh;
use serde::Serialize;
use sqlx::PgPool;
use sqlx::types::Uuid;

use super::daily::network_of;
use super::error::ExportError;
use super::params::DateRange;
use crate::anomaly::rules::SPEND_SPIKE;

// How long after a Reporting Hour ends its data may still be on the way; the Gap detector of the workers waits as long.
const GRACE: TimeDelta = TimeDelta::minutes(30);
// Today is pulled every 15 minutes, so an older reading means two pulls in a row brought nothing.
const TODAY_MAX_AGE: TimeDelta = TimeDelta::minutes(30);

// Only accounts the workers pull are judged: an untracked or inactive one gets no new Watermarks by design. The LEFT
// JOIN keeps an account without any Watermark, whose days are all missing.
const WATERMARK_SQL: &str = "\
SELECT a.id, a.platform_code, w.reporting_date, w.reporting_hour, w.status, w.hourly_unavailable, \
  greatest(w.last_synced_at, w.checked_at), \
  EXISTS (SELECT 1 FROM anomaly_holds h WHERE h.status = 'open' AND h.rule = $5 AND h.kind = 'delivery' \
    AND h.source = w.source AND h.ad_account_id = w.ad_account_id AND h.reporting_date = w.reporting_date \
    AND h.reporting_hour = w.reporting_hour) \
FROM ad_accounts a \
LEFT JOIN ingestion_watermarks w ON w.ad_account_id = a.id AND w.source = a.platform_code AND w.kind = 'delivery' \
  AND w.reporting_date BETWEEN $3 AND $4 \
WHERE a.platform_code = ANY($2) AND a.is_tracked AND a.platform_status <> 'inactive' \
  AND EXISTS (SELECT 1 FROM campaigns c WHERE c.ad_account_id = a.id AND c.app_id = $1)";

// Days whose stored totals differed from the ones of the Ad Platform when the workers last compared them.
const MISMATCH_SQL: &str = "\
SELECT v.ad_account_id, v.reporting_date FROM delivery_value_checks v \
WHERE v.ad_account_id = ANY($1) AND v.reporting_date BETWEEN $2 AND $3 AND v.mismatched <> '{}'";

// Days with Spend of a Campaign without an App, which no Cost Export returns. It counts for an App when the Campaign is
// in an Ad Account the App also has Campaigns in, and for every App while no Campaign of the network has one at all. An
// account that promotes no App (a web shop, say) would otherwise put a warning on every App for good.
const UNMAPPED_SQL: &str = "\
SELECT DISTINCT f.platform_code, f.reporting_date \
FROM fact_delivery_hourly f JOIN campaigns c ON c.id = f.campaign_id \
WHERE f.app_id IS NULL AND f.spend_original > 0 AND f.platform_code = ANY($2) AND f.reporting_date BETWEEN $3 AND $4 \
  AND (c.ad_account_id IN (SELECT m.ad_account_id FROM campaigns m WHERE m.app_id = $1) \
    OR f.platform_code IN (SELECT p.code FROM ad_platforms p WHERE NOT EXISTS \
      (SELECT 1 FROM campaigns m WHERE m.platform_code = p.code AND m.app_id IS NOT NULL)))";

type WatermarkRow = (
    Uuid,
    String,
    Option<NaiveDate>,
    Option<i16>,
    Option<String>,
    Option<bool>,
    Option<DateTime<Utc>>,
    bool,
);

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Problem {
    Missing,
    Held,
    Stale,
    Mismatch,
    Suspect,
    Unmapped,
}

impl Problem {
    fn code(self) -> &'static str {
        match self {
            Self::Missing => "DATA_MISSING",
            Self::Held => "DATA_HELD",
            Self::Stale => "DATA_STALE",
            Self::Mismatch => "DATA_MISMATCH",
            Self::Suspect => "DATA_SUSPECT",
            Self::Unmapped => "DATA_UNMAPPED",
        }
    }

    fn message(self) -> &'static str {
        match self {
            Self::Missing => "Some hours have no cost data yet, so ad_spend may be too low or have no row.",
            Self::Held => "Some hours are held back for review and are not in ad_spend.",
            Self::Stale => "The latest data has not arrived yet, so ad_spend may be too low.",
            Self::Mismatch => "The stored numbers differ from what the ad platform reports and are being corrected.",
            Self::Suspect => "ad_spend is unusually high in some hours and has not been confirmed.",
            Self::Unmapped => "Some campaigns with spend are not assigned to an app yet, so ad_spend may be too low.",
        }
    }
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Ok,
    Warning,
}

// When the least recently read Ad Account of the network was last read; null when one was never read.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct NetworkFreshness {
    pub network: String,
    pub synced_at: Option<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Warning {
    pub code: &'static str,
    pub network: String,
    pub from: String,
    pub to: String,
    pub message: &'static str,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Quality {
    pub status: Status,
    pub freshness: Vec<NetworkFreshness>,
    pub warnings: Vec<Warning>,
}

#[derive(Debug, Clone)]
struct Hour {
    status: String,
    day_level: bool,
    synced_at: Option<DateTime<Utc>>,
    spike: bool,
}

#[derive(Debug, Default)]
struct Account {
    platform: String,
    days: BTreeMap<NaiveDate, BTreeMap<i64, Hour>>,
    mismatched: BTreeSet<NaiveDate>,
}

fn hour_start(date: NaiveDate, hour: i64) -> DateTime<Utc> {
    // Asia/Ho_Chi_Minh has no clock changes, so midnight always exists once.
    let midnight = date.and_time(chrono::NaiveTime::MIN);
    let start = Ho_Chi_Minh
        .from_local_datetime(&midnight)
        .single()
        .map_or_else(|| midnight.and_utc(), |at| at.with_timezone(&Utc));
    start + TimeDelta::hours(hour)
}

fn day_problems(date: NaiveDate, hours: Option<&BTreeMap<i64, Hour>>, now: DateTime<Utc>) -> BTreeSet<Problem> {
    let empty = BTreeMap::new();
    let hours = hours.unwrap_or(&empty);
    let mut problems = BTreeSet::new();
    // Hours that ended long enough ago to be complete.
    let ended = (0..24).filter(|hour| hour_start(date, hour + 1) + GRACE <= now).count() as i64;
    // A day the platform reports as one total is a single row on hour 0, which must be as recent as the last ended hour.
    let day_level = hours.values().any(|hour| hour.day_level);
    let expected = if day_level { ended.min(1) } else { ended };
    for hour in 0..expected {
        let complete_after = hour_start(date, if day_level { ended } else { hour + 1 });
        match hours.get(&hour) {
            Some(row) if row.status == "ok" => {
                if row.synced_at.is_some_and(|at| at < complete_after) {
                    problems.insert(Problem::Stale);
                }
            }
            Some(row) if row.status == "anomaly_hold" => {}
            _ => {
                problems.insert(Problem::Missing);
            }
        }
    }
    if hours.values().any(|row| row.status == "anomaly_hold") {
        problems.insert(Problem::Held);
    }
    if hours.values().any(|row| row.status == "ok" && row.spike) {
        problems.insert(Problem::Suspect);
    }
    if date == now.with_timezone(&Ho_Chi_Minh).date_naive() {
        let read = hours.values().filter_map(|row| row.synced_at).max();
        if now - read.unwrap_or_else(|| hour_start(date, 0)) > TODAY_MAX_AGE {
            problems.insert(Problem::Stale);
        }
    }
    // Missing already says the number is short.
    if problems.contains(&Problem::Missing) {
        problems.remove(&Problem::Stale);
    }
    problems
}

fn assess<'a>(
    accounts: impl Iterator<Item = &'a Account>,
    unmapped: &[(String, NaiveDate)],
    range: DateRange,
    now: DateTime<Utc>,
) -> Quality {
    let last = range.to.min(now.with_timezone(&Ho_Chi_Minh).date_naive());
    let mut synced: BTreeMap<&str, Option<DateTime<Utc>>> = BTreeMap::new();
    let mut found: BTreeMap<(&str, Problem), BTreeSet<NaiveDate>> = BTreeMap::new();
    for account in accounts {
        let network = network_of(&account.platform);
        let read = account.days.values().flat_map(BTreeMap::values);
        let read = read.filter_map(|hour| hour.synced_at).max();
        synced
            .entry(network)
            .and_modify(|oldest| *oldest = (*oldest).min(read))
            .or_insert(read);
        for date in range.from.iter_days().take_while(|date| *date <= last) {
            for problem in day_problems(date, account.days.get(&date), now) {
                found.entry((network, problem)).or_default().insert(date);
            }
            if account.mismatched.contains(&date) {
                found.entry((network, Problem::Mismatch)).or_default().insert(date);
            }
        }
    }
    for (platform, date) in unmapped {
        let key = (network_of(platform), Problem::Unmapped);
        found.entry(key).or_default().insert(*date);
    }
    let warnings: Vec<Warning> = found
        .into_iter()
        .flat_map(|((network, problem), dates)| {
            spans(&dates).into_iter().map(move |(from, to)| Warning {
                code: problem.code(),
                network: network.to_owned(),
                from: from.to_string(),
                to: to.to_string(),
                message: problem.message(),
            })
        })
        .collect();
    Quality {
        status: if warnings.is_empty() {
            Status::Ok
        } else {
            Status::Warning
        },
        freshness: synced
            .into_iter()
            .map(|(network, at)| NetworkFreshness {
                network: network.to_owned(),
                synced_at: at.map(|at| at.to_rfc3339_opts(SecondsFormat::Secs, true)),
            })
            .collect(),
        warnings,
    }
}

// Consecutive days become one span.
fn spans(dates: &BTreeSet<NaiveDate>) -> Vec<(NaiveDate, NaiveDate)> {
    let mut spans: Vec<(NaiveDate, NaiveDate)> = Vec::new();
    for date in dates {
        match spans.last_mut() {
            Some((_, to)) if to.checked_add_days(Days::new(1)) == Some(*date) => *to = *date,
            _ => spans.push((*date, *date)),
        }
    }
    spans
}

// Watermarks belong to an Ad Account, so a problem shows for every App with a Campaign in that account.
pub async fn read(
    pool: &PgPool,
    app: Uuid,
    platforms: &[String],
    range: DateRange,
    now: DateTime<Utc>,
) -> Result<Quality, ExportError> {
    let rows: Vec<WatermarkRow> = sqlx::query_as(WATERMARK_SQL)
        .bind(app)
        .bind(platforms)
        .bind(range.from)
        .bind(range.to)
        .bind(SPEND_SPIKE)
        .fetch_all(pool)
        .await?;
    let mut accounts: BTreeMap<Uuid, Account> = BTreeMap::new();
    for (id, platform, date, hour, status, day_level, synced_at, spike) in rows {
        let account = accounts.entry(id).or_default();
        account.platform = platform;
        if let (Some(date), Some(hour), Some(status)) = (date, hour, status) {
            account.days.entry(date).or_default().insert(
                i64::from(hour),
                Hour {
                    status,
                    day_level: day_level.unwrap_or(false),
                    synced_at,
                    spike,
                },
            );
        }
    }
    let ids: Vec<Uuid> = accounts.keys().copied().collect();
    let mismatched: Vec<(Uuid, NaiveDate)> = sqlx::query_as(MISMATCH_SQL)
        .bind(ids)
        .bind(range.from)
        .bind(range.to)
        .fetch_all(pool)
        .await?;
    for (id, date) in mismatched {
        accounts.entry(id).or_default().mismatched.insert(date);
    }
    let unmapped: Vec<(String, NaiveDate)> = sqlx::query_as(UNMAPPED_SQL)
        .bind(app)
        .bind(platforms)
        .bind(range.from)
        .bind(range.to)
        .fetch_all(pool)
        .await?;
    Ok(assess(accounts.values(), &unmapped, range, now))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(value: &str) -> NaiveDate {
        value.parse().unwrap()
    }

    // A time of day in Asia/Ho_Chi_Minh.
    fn at(date: &str, hour: i64, minute: i64) -> DateTime<Utc> {
        hour_start(day(date), hour) + TimeDelta::minutes(minute)
    }

    fn ok(synced_at: DateTime<Utc>) -> Hour {
        Hour {
            status: "ok".to_owned(),
            day_level: false,
            synced_at: Some(synced_at),
            spike: false,
        }
    }

    fn hours(range: std::ops::Range<i64>, synced_at: DateTime<Utc>) -> BTreeMap<i64, Hour> {
        range.map(|hour| (hour, ok(synced_at))).collect()
    }

    fn problems(date: &str, hours: &BTreeMap<i64, Hour>, now: DateTime<Utc>) -> Vec<Problem> {
        day_problems(day(date), Some(hours), now).into_iter().collect()
    }

    #[test]
    fn a_complete_past_day_and_a_recent_today_are_fine() {
        let now = at("2026-12-24", 9, 20);
        let past = hours(0..24, at("2026-12-24", 1, 0));
        let today = hours(0..10, at("2026-12-24", 9, 16));
        assert_eq!(problems("2026-12-23", &past, now), vec![]);
        assert_eq!(problems("2026-12-24", &today, now), vec![]);
    }

    #[test]
    fn an_ended_hour_without_an_ok_watermark_is_missing_after_the_grace() {
        let mut rows = hours(0..8, at("2026-12-24", 9, 16));
        assert_eq!(problems("2026-12-24", &rows, at("2026-12-24", 9, 20)), vec![]);
        assert_eq!(
            problems("2026-12-24", &rows, at("2026-12-24", 9, 31)),
            vec![Problem::Missing]
        );
        rows = hours(0..24, at("2026-12-24", 1, 0));
        rows.get_mut(&5).unwrap().status = "gap_retrying".to_owned();
        assert_eq!(
            problems("2026-12-23", &rows, at("2026-12-24", 9, 20)),
            vec![Problem::Missing]
        );
    }

    #[test]
    fn a_day_without_any_watermark_is_missing() {
        let found = day_problems(day("2026-12-20"), None, at("2026-12-24", 9, 20));
        assert_eq!(found.into_iter().collect::<Vec<_>>(), vec![Problem::Missing]);
    }

    #[test]
    fn today_is_stale_when_the_last_pull_is_too_old() {
        let rows = hours(0..10, at("2026-12-24", 9, 1));
        assert_eq!(problems("2026-12-24", &rows, at("2026-12-24", 9, 31)), vec![]);
        assert_eq!(
            problems("2026-12-24", &rows, at("2026-12-24", 9, 32)),
            vec![Problem::Stale]
        );
    }

    #[test]
    fn a_past_hour_last_read_before_it_ended_is_stale() {
        let mut rows = hours(0..24, at("2026-12-24", 1, 0));
        rows.insert(23, ok(at("2026-12-23", 23, 46)));
        assert_eq!(
            problems("2026-12-23", &rows, at("2026-12-24", 9, 20)),
            vec![Problem::Stale]
        );
    }

    #[test]
    fn a_day_level_total_is_one_row_that_must_cover_the_ended_hours() {
        let total = |synced_at| {
            let mut row = ok(synced_at);
            row.day_level = true;
            BTreeMap::from([(0, row)])
        };
        let now = at("2026-12-24", 9, 20);
        assert_eq!(problems("2026-12-23", &total(at("2026-12-24", 0, 10)), now), vec![]);
        assert_eq!(
            problems("2026-12-23", &total(at("2026-12-23", 20, 0)), now),
            vec![Problem::Stale]
        );
        assert_eq!(problems("2026-12-24", &total(at("2026-12-24", 9, 16)), now), vec![]);
    }

    #[test]
    fn held_and_suspect_hours_are_told_apart() {
        let mut rows = hours(0..24, at("2026-12-24", 1, 0));
        rows.get_mut(&3).unwrap().status = "anomaly_hold".to_owned();
        rows.get_mut(&4).unwrap().spike = true;
        assert_eq!(
            problems("2026-12-23", &rows, at("2026-12-24", 9, 20)),
            vec![Problem::Held, Problem::Suspect]
        );
    }

    #[test]
    fn days_join_into_spans_and_the_oldest_account_sets_the_freshness() {
        let now = at("2026-12-24", 9, 20);
        let account = |synced_at, dates: &[&str]| Account {
            platform: "meta".to_owned(),
            days: dates.iter().map(|date| (day(date), hours(0..24, synced_at))).collect(),
            mismatched: BTreeSet::new(),
        };
        let accounts = [
            account(
                at("2026-12-24", 9, 16),
                &["2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23"],
            ),
            account(at("2026-12-24", 9, 1), &["2026-12-21", "2026-12-23"]),
        ];
        let range = DateRange {
            from: day("2026-12-19"),
            to: day("2026-12-23"),
        };
        let quality = assess(accounts.iter(), &[], range, now);
        assert_eq!(quality.status, Status::Warning);
        assert_eq!(quality.freshness[0].synced_at.as_deref(), Some("2026-12-24T02:01:00Z"));
        let found: Vec<(&str, &str)> = quality
            .warnings
            .iter()
            .map(|warning| (warning.from.as_str(), warning.to.as_str()))
            .collect();
        assert_eq!(found, vec![("2026-12-19", "2026-12-20"), ("2026-12-22", "2026-12-22")]);
    }

    #[test]
    fn days_after_today_are_not_judged() {
        let range = DateRange {
            from: day("2026-12-25"),
            to: day("2026-12-26"),
        };
        let account = Account {
            platform: "meta".to_owned(),
            days: BTreeMap::new(),
            mismatched: BTreeSet::new(),
        };
        let quality = assess([account].iter(), &[], range, at("2026-12-24", 9, 20));
        assert_eq!((quality.status, quality.warnings), (Status::Ok, vec![]));
    }

    #[test]
    fn a_day_that_differs_from_the_platform_is_warned_about() {
        let today = day("2026-12-24");
        let account = Account {
            platform: "meta".to_owned(),
            days: BTreeMap::from([(today, hours(0..10, at("2026-12-24", 9, 16)))]),
            mismatched: BTreeSet::from([today]),
        };
        let range = DateRange { from: today, to: today };
        let quality = assess([account].iter(), &[], range, at("2026-12-24", 9, 20));
        let codes: Vec<_> = quality.warnings.iter().map(|warning| warning.code).collect();
        assert_eq!((quality.status, codes), (Status::Warning, vec!["DATA_MISMATCH"]));
    }
}
