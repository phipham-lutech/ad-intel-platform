use std::collections::BTreeMap;

use chrono::NaiveDate;
use contracts::common_v1::CohortAge;
use rust_decimal::Decimal;
use sqlx::types::Uuid;
use sqlx::{FromRow, PgPool};

use super::super::cohort::{AGES, age_reached};
use super::super::error::ApiError;
use super::super::input::Window;
use crate::metrics::{COUNTED_SHARES_JOIN, Reading, Stream, counted_stream_sql};

// The counted revenue of one group of Cohort rows at one Cohort Age, stream by stream (ADR 0012), with the Attributed
// Installs. Like CohortCell, a figure is Pending when no row exists or any row has not got it yet.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, FromRow)]
pub struct SplitCell {
    pub cohort_rows: i64,
    pub installs_null: i64,
    pub installs: Option<Decimal>,
    pub ad_null: i64,
    pub ad: Option<Decimal>,
    pub iap_null: i64,
    pub iap: Option<Decimal>,
    pub sub_null: i64,
    pub sub: Option<Decimal>,
}

impl SplitCell {
    fn reading(&self, nulls: i64, sum: Option<Decimal>) -> Reading {
        if self.cohort_rows == 0 || nulls > 0 {
            Reading::Pending
        } else {
            Reading::Known(sum.unwrap_or(Decimal::ZERO))
        }
    }

    pub fn has_rows(&self) -> bool {
        self.cohort_rows > 0
    }

    pub fn installs(&self) -> Reading {
        self.reading(self.installs_null, self.installs)
    }

    pub fn streams(&self) -> Streams {
        Streams {
            ad: self.reading(self.ad_null, self.ad),
            iap: self.reading(self.iap_null, self.iap),
            sub: self.reading(self.sub_null, self.sub),
        }
    }
}

// Counted revenue by stream. A stream the App does not count is a known 0, so only a counted figure that has not
// arrived makes `counted` Pending.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Streams {
    pub ad: Reading,
    pub iap: Reading,
    pub sub: Reading,
}

impl Streams {
    pub const PENDING: Self = Self {
        ad: Reading::Pending,
        iap: Reading::Pending,
        sub: Reading::Pending,
    };

    pub fn counted(&self) -> Reading {
        self.ad.plus(self.iap).plus(self.sub)
    }

    pub fn plus(self, other: Self) -> Self {
        Self {
            ad: self.ad.plus(other.ad),
            iap: self.iap.plus(other.iap),
            sub: self.sub.plus(other.sub),
        }
    }
}

// What Adjust says about one install day: the Cohort at d0, and at Dn, the oldest Cohort Age the day has reached
// (install day + age days < today, the rule of `age_reached`) whose counted revenue is complete. No Dn when no reached
// age is complete yet.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct InstallDay {
    pub d0: SplitCell,
    pub dn: Option<(CohortAge, SplitCell)>,
}

pub fn install_day(cells: &[(CohortAge, SplitCell)], install_date: NaiveDate, today: NaiveDate) -> InstallDay {
    let dn = AGES
        .iter()
        .rev()
        .find_map(|age| complete_at(cells, *age, install_date, today).map(|cell| (*age, cell)));
    InstallDay {
        d0: cell_at(cells, CohortAge::D0).unwrap_or_default(),
        dn,
    }
}

fn cell_at(cells: &[(CohortAge, SplitCell)], age: CohortAge) -> Option<SplitCell> {
    cells.iter().find(|(found, _)| *found == age).map(|(_, cell)| *cell)
}

fn complete_at(
    cells: &[(CohortAge, SplitCell)],
    age: CohortAge,
    install_date: NaiveDate,
    today: NaiveDate,
) -> Option<SplitCell> {
    cell_at(cells, age)
        .filter(|_| age_reached(install_date, age, today))
        .filter(|cell| cell.has_rows() && !cell.streams().counted().is_pending())
}

// Revenue of a range at one Cohort Age: only the install days old enough and complete at that age, and how many they
// are, so an older age is never read as if it covered the whole range.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AgeRevenue {
    pub age: CohortAge,
    pub install_days: i64,
    pub streams: Streams,
}

pub fn revenue_by_age(days: &BTreeMap<NaiveDate, AgeCells>, today: NaiveDate) -> Vec<AgeRevenue> {
    AGES.iter()
        .filter_map(|age| {
            days.iter()
                .filter_map(|(day, cells)| complete_at(cells, *age, *day, today))
                .fold(None, |total: Option<AgeRevenue>, cell| {
                    let streams = cell.streams();
                    Some(AgeRevenue {
                        age: *age,
                        install_days: total.map_or(0, |total| total.install_days) + 1,
                        streams: total.map_or(streams, |total| total.streams.plus(streams)),
                    })
                })
        })
        .collect()
}

// Which Cohort rows a report reads: those of a Campaign or of a Creative in fact_cohort_daily, or those of a Campaign
// by country in fact_cohort_country_daily. SKAN rows only exist in the first and never reach a metric (spec 7.5b).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CohortSource {
    Campaign(Uuid),
    Creative(Uuid),
    CampaignByCountry(Uuid),
}

impl CohortSource {
    fn parts(self) -> (&'static str, &'static str, &'static str, Uuid) {
        match self {
            Self::Campaign(id) => ("fact_cohort_daily", "''", "f.campaign_id = $1 AND NOT f.is_skan", id),
            Self::Creative(id) => ("fact_cohort_daily", "''", "f.creative_id = $1 AND NOT f.is_skan", id),
            Self::CampaignByCountry(id) => ("fact_cohort_country_daily", "f.country_code", "f.campaign_id = $1", id),
        }
    }
}

// The Cohort of one install day at every Cohort Age that has rows.
pub type AgeCells = Vec<(CohortAge, SplitCell)>;

#[derive(Debug, FromRow)]
struct AgeRow {
    group_key: String,
    install_date: NaiveDate,
    age: String,
    #[sqlx(flatten)]
    cell: SplitCell,
}

fn split_sums(age: &str) -> String {
    let stream = |stream: Stream, alias: &str| {
        let expression = counted_stream_sql(stream, age);
        format!("count(*) FILTER (WHERE ({expression}) IS NULL) AS {alias}_null, sum({expression}) AS {alias}")
    };
    format!(
        "count(*) AS cohort_rows, count(*) FILTER (WHERE f.attributed_installs IS NULL) AS installs_null, \
         sum(f.attributed_installs)::numeric AS installs, {}, {}, {}",
        stream(Stream::Ad, "ad"),
        stream(Stream::Iap, "iap"),
        stream(Stream::Sub, "sub"),
    )
}

// The install days of the range, keyed by group (the country code, or "" when not split) and install day, with their
// Cohort at d0 and at Dn as of `today`.
pub async fn install_days(
    pool: &PgPool,
    source: CohortSource,
    app_ids: &[Uuid],
    window: Window,
    today: NaiveDate,
) -> Result<BTreeMap<(String, NaiveDate), InstallDay>, ApiError> {
    Ok(age_cells(pool, source, app_ids, window)
        .await?
        .into_iter()
        .map(|(key, cells)| {
            let day = install_day(&cells, key.1, today);
            (key, day)
        })
        .collect())
}

pub async fn age_cells(
    pool: &PgPool,
    source: CohortSource,
    app_ids: &[Uuid],
    window: Window,
) -> Result<BTreeMap<(String, NaiveDate), AgeCells>, ApiError> {
    let (table, group, subject, id) = source.parts();
    let sql = format!(
        "SELECT {group} AS group_key, f.install_date, ages.age, {} \
         FROM {table} f {COUNTED_SHARES_JOIN} CROSS JOIN unnest($5::text[]) AS ages (age) \
         WHERE {subject} AND f.app_id = ANY($2) AND f.install_date BETWEEN $3 AND $4 \
         GROUP BY 1, f.install_date, ages.age",
        split_sums("ages.age")
    );
    let ages: Vec<&str> = AGES.iter().map(|age| age.as_str()).collect();
    let rows: Vec<AgeRow> = sqlx::query_as(&sql)
        .bind(id)
        .bind(app_ids)
        .bind(window.from)
        .bind(window.to)
        .bind(ages)
        .fetch_all(pool)
        .await?;
    let mut cells: BTreeMap<(String, NaiveDate), AgeCells> = BTreeMap::new();
    for row in rows {
        let Some(age) = AGES.iter().find(|age| age.as_str() == row.age) else {
            continue;
        };
        cells
            .entry((row.group_key, row.install_date))
            .or_default()
            .push((*age, row.cell));
    }
    Ok(cells)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    fn complete(ad: &str) -> SplitCell {
        SplitCell {
            cohort_rows: 2,
            installs: Some(d("40")),
            ad: Some(d(ad)),
            iap: Some(Decimal::ZERO),
            sub: Some(d("1.5")),
            ..SplitCell::default()
        }
    }

    fn not_in_yet() -> SplitCell {
        SplitCell {
            ad_null: 2,
            ..complete("0")
        }
    }

    // The install day `since` days before 2026-12-14.
    fn after(cells: &[(CohortAge, SplitCell)], since: i64) -> InstallDay {
        let today = NaiveDate::from_ymd_opt(2026, 12, 14).unwrap();
        install_day(cells, today - chrono::Days::new(u64::try_from(since).unwrap()), today)
    }

    fn dn_age(day: InstallDay) -> Option<CohortAge> {
        day.dn.map(|(age, _)| age)
    }

    #[test]
    fn dn_is_the_oldest_reached_age_with_complete_revenue() {
        let cells = [
            (CohortAge::D0, complete("1")),
            (CohortAge::D1, complete("2")),
            (CohortAge::D3, complete("3")),
            (CohortAge::D7, complete("7")),
        ];
        let day = after(&cells, 5);
        assert_eq!(dn_age(day), Some(CohortAge::D3), "d7 is not reached after 5 days");
        assert_eq!(day.d0, complete("1"));

        assert_eq!(dn_age(after(&cells, 8)), Some(CohortAge::D7));
        assert_eq!(dn_age(after(&cells, 1)), Some(CohortAge::D0));
    }

    #[test]
    fn an_age_counts_only_once_its_day_is_over_like_the_cohort_curve() {
        let cells = [
            (CohortAge::D0, complete("1")),
            (CohortAge::D1, complete("2")),
            (CohortAge::D7, complete("7")),
        ];
        // install + 7 = today: d7 is still being counted today, so the day falls back to d1.
        assert_eq!(dn_age(after(&cells, 7)), Some(CohortAge::D1));
        assert_eq!(dn_age(after(&cells, 8)), Some(CohortAge::D7));
        // Installs of today have not even finished d0.
        assert_eq!(dn_age(after(&cells, 0)), None);
        assert_eq!(after(&cells, 0).d0, complete("1"));
    }

    #[test]
    fn a_reached_age_whose_revenue_is_not_in_yet_falls_back_to_a_younger_age() {
        let cells = [
            (CohortAge::D0, complete("1")),
            (CohortAge::D1, complete("2")),
            (CohortAge::D3, not_in_yet()),
        ];
        assert_eq!(dn_age(after(&cells, 30)), Some(CohortAge::D1));
    }

    #[test]
    fn no_complete_age_has_no_dn_and_no_row_is_pending() {
        let day = after(&[(CohortAge::D0, not_in_yet())], 3);
        assert_eq!(day.dn, None);
        let nothing = after(&[], 3);
        assert_eq!(nothing.dn, None);
        assert_eq!(nothing.d0.streams(), Streams::PENDING);
        assert_eq!(nothing.d0.installs(), Reading::Pending);
    }

    #[test]
    fn revenue_by_age_sums_only_the_days_that_reached_the_age_with_complete_revenue() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 14).unwrap();
        let since = |days: u64| today - chrono::Days::new(days);
        let days = BTreeMap::from([
            (
                since(8),
                vec![
                    (CohortAge::D0, complete("1")),
                    (CohortAge::D3, complete("3")),
                    (CohortAge::D7, not_in_yet()),
                ],
            ),
            (
                since(5),
                vec![(CohortAge::D0, complete("2")), (CohortAge::D3, complete("4"))],
            ),
            // d3 of this day ends today, and today has not finished d0.
            (
                since(3),
                vec![(CohortAge::D0, complete("5")), (CohortAge::D3, complete("50"))],
            ),
            (since(0), vec![(CohortAge::D0, complete("70"))]),
        ]);
        let ages: Vec<_> = revenue_by_age(&days, today)
            .into_iter()
            .map(|found| (found.age, found.install_days, found.streams.ad))
            .collect();
        assert_eq!(
            ages,
            vec![
                (CohortAge::D0, 3, Reading::Known(d("8"))),
                (CohortAge::D3, 2, Reading::Known(d("7"))),
            ]
        );
        assert_eq!(revenue_by_age(&BTreeMap::new(), today), vec![]);
    }

    #[test]
    fn the_streams_sum_to_the_counted_revenue() {
        let streams = complete("10.25").streams();
        assert_eq!(streams.counted(), Reading::Known(d("11.75")));
        let both = streams.plus(complete("1").streams());
        assert_eq!(both.counted(), Reading::Known(d("14.25")));
        assert_eq!(both.ad.plus(both.iap).plus(both.sub), both.counted());
    }

    #[test]
    fn one_stream_not_in_yet_makes_counted_pending_but_leaves_the_others_known() {
        let mut cell = complete("5");
        cell.sub = None;
        cell.sub_null = 1;
        let streams = cell.streams();
        assert_eq!(streams.ad, Reading::Known(d("5")));
        assert_eq!(streams.sub, Reading::Pending);
        assert_eq!(streams.counted(), Reading::Pending);
    }
}
