use std::collections::{BTreeMap, BTreeSet};

use axum::Json;
use axum::extract::State;
use chrono::NaiveDate;
use contracts::analytics_country_report_v1::{
    AnalyticsCountryReport, AnalyticsCountryReportQuery, CountryCode, CountryRow,
};
use sqlx::types::Uuid;
use sqlx::{FromRow, PgPool};

use super::super::AnalyticsState;
use super::super::delivery::DeliveryCell;
use super::super::error::ApiError;
use super::super::input::{Body, Scope, Window, parse_uuid};
use super::super::output;
use super::super::overview::schema_version;
use super::cohort::{self, CohortSource, InstallDay};
use super::figures::Tally;
use super::freshness::{BY_COUNTRY, freshness};
use super::subject;
use crate::writer::config::reporting_today;

const MAX_COUNTRIES: usize = 300;

// POST /internal/analytics/country-report: a Campaign by country, from the daily country tables. They are pulled
// apart from the hourly Delivery and the Cohorts, so their totals can differ a little from the daily report's. A day
// whose by-country delivery has not been pulled yet has no country rows, so its Spend is Pending rather than zero.
pub async fn handle(
    State(state): State<AnalyticsState>,
    Body(query): Body<AnalyticsCountryReportQuery>,
) -> Result<Json<AnalyticsCountryReport>, ApiError> {
    let window = Window::parse(&query.range)?;
    let scope = Scope::new(&query.app_ids, None, None)?;
    let campaign_id = parse_uuid(&query.campaign_id, "campaign_id")?;
    if scope.is_empty() {
        return Err(ApiError::NotFound);
    }
    let pool = &state.pool;
    let today = reporting_today((state.clock)());
    let head = subject::campaign(pool, &scope, campaign_id)
        .await?
        .ok_or(ApiError::NotFound)?;
    let (delivered, pulled, install_days, freshness) = tokio::try_join!(
        delivery(pool, &scope.app_ids, window, campaign_id),
        pulled_days(pool, &head.ad_accounts, window),
        cohort::install_days(
            pool,
            CohortSource::CampaignByCountry(campaign_id),
            &scope.app_ids,
            window,
            today
        ),
        freshness(pool, BY_COUNTRY, &head.ad_accounts, &head.app_ids, window),
    )?;

    let days: BTreeMap<(String, NaiveDate), DeliveryCell> = delivered
        .into_iter()
        .map(|row| ((row.country_code, row.reporting_date), row.cell))
        .collect();
    let (totals, rows) = build(&days, &pulled, &install_days)?;
    Ok(Json(AnalyticsCountryReport {
        schema_version: schema_version()?,
        range: query.range,
        freshness,
        totals: totals.country_figures()?,
        rows: output::list(rows)?,
    }))
}

type Keyed<T> = BTreeMap<(String, NaiveDate), T>;

fn build(
    days: &Keyed<DeliveryCell>,
    pulled: &BTreeSet<NaiveDate>,
    installs: &Keyed<InstallDay>,
) -> Result<(Tally, Vec<CountryRow>), ApiError> {
    let mut totals = Tally::default();
    let mut countries: BTreeMap<String, Tally> = BTreeMap::new();
    let keys: BTreeSet<&(String, NaiveDate)> = days.keys().chain(installs.keys()).collect();
    for key in keys {
        let (delivery, cohort) = (days.get(key), installs.get(key));
        let country = countries.entry(key.0.clone()).or_default();
        if delivery.is_none() && !pulled.contains(&key.1) {
            totals.add_unpulled(cohort);
            country.add_unpulled(cohort);
        } else {
            totals.add(delivery, cohort);
            country.add(delivery, cohort);
        }
    }
    let mut ranked: Vec<(String, Tally)> = countries.into_iter().collect();
    // Installs break Spend ties, so countries Adjust already reports still rank before the Meta country pull lands.
    ranked.sort_by(|(a_code, a), (b_code, b)| {
        b.spend()
            .cmp(&a.spend())
            .then_with(|| b.ranked_installs().cmp(&a.ranked_installs()))
            .then_with(|| a_code.cmp(b_code))
    });
    let rows = ranked
        .into_iter()
        .take(MAX_COUNTRIES)
        .map(|(code, tally)| {
            Ok(CountryRow {
                country_code: CountryCode::try_from(code).map_err(ApiError::contract)?,
                figures: tally.country_figures()?,
            })
        })
        .collect::<Result<Vec<_>, ApiError>>()?;
    Ok((totals, rows))
}

// The days every Ad Account of the Campaign has had its by-country delivery pulled for, at least once.
async fn pulled_days(pool: &PgPool, ad_accounts: &[Uuid], window: Window) -> Result<BTreeSet<NaiveDate>, ApiError> {
    let days: Vec<NaiveDate> = sqlx::query_scalar(
        "SELECT w.reporting_date FROM ingestion_watermarks w \
         WHERE w.ad_account_id = ANY($1) AND w.kind = 'delivery_country' AND w.reporting_hour = 0 \
           AND w.last_synced_at IS NOT NULL AND w.reporting_date BETWEEN $2 AND $3 \
         GROUP BY w.reporting_date \
         HAVING count(DISTINCT w.ad_account_id) = cardinality($1::uuid[])",
    )
    .bind(ad_accounts)
    .bind(window.from)
    .bind(window.to)
    .fetch_all(pool)
    .await?;
    Ok(days.into_iter().collect())
}

#[derive(Debug, FromRow)]
struct CountryDay {
    country_code: String,
    reporting_date: NaiveDate,
    #[sqlx(flatten)]
    cell: DeliveryCell,
}

async fn delivery(
    pool: &PgPool,
    app_ids: &[Uuid],
    window: Window,
    campaign_id: Uuid,
) -> Result<Vec<CountryDay>, ApiError> {
    Ok(sqlx::query_as(
        "SELECT d.country_code, d.reporting_date, coalesce(sum(d.spend_usd), 0) AS spend_usd, \
                coalesce(sum(d.impressions), 0)::numeric AS impressions, \
                coalesce(sum(d.link_clicks), 0)::numeric AS link_clicks, \
                sum(d.click_through_installs)::numeric AS click_through_installs, \
                sum(d.view_through_installs)::numeric AS view_through_installs, \
                sum(d.hook_views)::numeric AS hook_views \
         FROM fact_delivery_country_daily d \
         WHERE d.campaign_id = $1 AND d.app_id = ANY($2) AND d.reporting_date BETWEEN $3 AND $4 \
         GROUP BY d.country_code, d.reporting_date",
    )
    .bind(campaign_id)
    .bind(app_ids)
    .bind(window.from)
    .bind(window.to)
    .fetch_all(pool)
    .await?)
}

#[cfg(test)]
mod tests {
    use contracts::analytics_daily_report_v1::Measure;
    use rust_decimal::Decimal;

    use super::super::cohort::SplitCell;
    use super::*;

    fn spent(spend: i64) -> DeliveryCell {
        DeliveryCell {
            spend_usd: Decimal::from(spend),
            impressions: Decimal::from(spend * 100),
            ..DeliveryCell::EMPTY
        }
    }

    fn day(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    fn pulled(texts: &[&str]) -> BTreeSet<NaiveDate> {
        texts.iter().map(|text| day(text)).collect()
    }

    fn installed(count: i64, ad: i64) -> InstallDay {
        InstallDay {
            d0: SplitCell {
                cohort_rows: 1,
                installs: Some(Decimal::from(count)),
                ad: Some(Decimal::from(ad)),
                iap: Some(Decimal::ZERO),
                sub: Some(Decimal::ZERO),
                ..SplitCell::default()
            },
            dn: None,
        }
    }

    fn value(measure: &Measure) -> Option<&str> {
        measure.value.as_ref().map(|value| value.as_str())
    }

    #[test]
    fn countries_rank_by_spend_and_the_totals_add_every_country() {
        let mut days = Keyed::new();
        days.insert(("US".to_owned(), day("2026-12-01")), spent(30));
        days.insert(("VN".to_owned(), day("2026-12-01")), spent(50));
        days.insert(("VN".to_owned(), day("2026-12-02")), spent(20));
        days.insert(("ZZ".to_owned(), day("2026-12-02")), spent(5));
        let mut installs = Keyed::new();
        let cell = SplitCell {
            cohort_rows: 1,
            installs: Some(Decimal::from(10)),
            ad: Some(Decimal::from(25)),
            iap: Some(Decimal::ZERO),
            sub: Some(Decimal::ZERO),
            ..SplitCell::default()
        };
        installs.insert(("VN".to_owned(), day("2026-12-01")), InstallDay { d0: cell, dn: None });
        let (totals, rows) = build(&days, &pulled(&["2026-12-01", "2026-12-02"]), &installs).unwrap();
        let codes: Vec<&str> = rows.iter().map(|row| row.country_code.as_str()).collect();
        assert_eq!(codes, ["VN", "US", "ZZ"]);
        assert_eq!(totals.spend(), Decimal::from(105));
        let vn = &rows[0].figures;
        assert_eq!(value(&vn.spend_usd), Some("70"));
        assert_eq!(
            vn.roas_d0.counted.value.as_ref().map(|v| v.as_str()),
            Some("0.5"),
            "25 over the 50 of 12-01"
        );
        assert!(
            rows[1].figures.earned_d0.counted.pending,
            "Adjust said nothing about US yet"
        );
    }

    #[test]
    fn installs_break_spend_ties_before_the_country_code() {
        let mut installs = Keyed::new();
        installs.insert(("AE".to_owned(), day("2026-12-01")), installed(2, 0));
        installs.insert(("US".to_owned(), day("2026-12-01")), installed(40, 0));
        installs.insert(("GB".to_owned(), day("2026-12-01")), installed(9, 0));
        let (_, rows) = build(&Keyed::new(), &BTreeSet::new(), &installs).unwrap();
        let codes: Vec<&str> = rows.iter().map(|row| row.country_code.as_str()).collect();
        assert_eq!(codes, ["US", "GB", "AE"]);
    }

    #[test]
    fn a_day_not_pulled_by_country_makes_spend_and_what_divides_by_it_pending() {
        let mut installs = Keyed::new();
        installs.insert(("NG".to_owned(), day("2026-12-01")), installed(100, 40));
        let (totals, rows) = build(&Keyed::new(), &BTreeSet::new(), &installs).unwrap();
        let ng = &rows[0].figures;
        for measure in [
            &ng.spend_usd,
            &ng.impressions,
            &ng.link_clicks,
            &ng.cpm,
            &ng.ctr,
            &ng.cpi,
        ] {
            assert!(measure.pending && measure.value.is_none(), "{measure:?}");
        }
        assert!(ng.roas_d0.counted.pending, "revenue over a Spend that is not in yet");
        assert_eq!(value(&ng.installs), Some("100"));
        assert_eq!(value(&ng.earned_d0.counted), Some("40"));
        assert!(totals.country_figures().unwrap().spend_usd.pending);
    }

    #[test]
    fn a_pulled_day_without_a_row_for_the_country_is_zero_spend() {
        let mut days = Keyed::new();
        days.insert(("GH".to_owned(), day("2026-12-01")), spent(10));
        let mut installs = Keyed::new();
        installs.insert(("NG".to_owned(), day("2026-12-01")), installed(100, 40));
        let (totals, rows) = build(&days, &pulled(&["2026-12-01"]), &installs).unwrap();
        let ng = rows.iter().find(|row| row.country_code.as_str() == "NG").unwrap();
        assert_eq!(value(&ng.figures.spend_usd), Some("0"));
        assert!(!ng.figures.cpi.pending);
        assert_eq!(value(&totals.country_figures().unwrap().spend_usd), Some("10"));
    }

    #[test]
    fn one_unpulled_day_keeps_the_country_spend_pending_over_the_range() {
        let mut days = Keyed::new();
        days.insert(("NG".to_owned(), day("2026-12-01")), spent(10));
        let mut installs = Keyed::new();
        installs.insert(("NG".to_owned(), day("2026-12-02")), installed(5, 1));
        let (_, rows) = build(&days, &pulled(&["2026-12-01"]), &installs).unwrap();
        assert!(rows[0].figures.spend_usd.pending);
    }
}
