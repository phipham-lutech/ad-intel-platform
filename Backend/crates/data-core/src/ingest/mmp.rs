use std::collections::{BTreeMap, HashSet};

use chrono::NaiveDate;
use rust_decimal::Decimal;
use serde_json::{Map, Value};

use super::country::is_country_code;
use super::error::{Rejection, RowIssue, reason};
use super::rows::{FactRow, Os, SourceRow, Warning};
use super::validate::code;

pub mod mmp_code {
    pub const REVENUE_NEGATIVE: &str = "revenue_negative";
    pub const MIXED_ROW_KINDS: &str = "mixed_row_kinds";
}

// Cohort Ages the fact tables keep (GLOSSARY: only these milestones), in the order of the JSON maps.
pub const COHORT_AGE_KEYS: [&str; 6] = ["d0", "d1", "d3", "d7", "d14", "d30"];

// One decimal per Cohort Age. `None` is Pending (the MMP has not delivered the figure, stored as JSON null) and
// `Some(0)` is Zero (the MMP confirmed none); the two are never converted into each other.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct AgeSeries {
    values: [Option<Decimal>; 6],
}

impl AgeSeries {
    pub fn from_values(values: [Option<Decimal>; 6]) -> Self {
        Self { values }
    }

    pub fn values(&self) -> &[Option<Decimal>; 6] {
        &self.values
    }

    // The shape of the cohort_decimal_map_valid check: every key d0..d30 present, a decimal string or null.
    pub fn to_json(&self) -> Value {
        let map: Map<String, Value> = COHORT_AGE_KEYS
            .iter()
            .zip(self.values.iter())
            .map(|(key, value)| {
                let json = value.map_or(Value::Null, |decimal| Value::String(decimal.to_string()));
                ((*key).to_owned(), json)
            })
            .collect();
        Value::Object(map)
    }

    // Adds two series age by age. A Pending age on either side keeps the sum Pending: part of the figure is missing.
    pub fn plus(&self, other: &Self) -> Self {
        let mut values = [None; 6];
        for (slot, (left, right)) in values.iter_mut().zip(self.values.iter().zip(other.values.iter())) {
            *slot = match (left, right) {
                (Some(left), Some(right)) => left.checked_add(*right),
                _ => None,
            };
        }
        Self { values }
    }

    fn has_negative(&self) -> bool {
        self.values.iter().flatten().any(|value| is_negative(*value))
    }
}

fn is_negative(value: Decimal) -> bool {
    value.is_sign_negative() && !value.is_zero()
}

// One Adjust Cohort row as read from the payload: the install day and the Campaign (and Creative when Adjust broke it
// down) by the identifiers Adjust uses, still without any database id. SKAN postbacks never appear here.
// `country_code` is set on the rows of a by-country payload (kind cohort_country) only.
#[derive(Debug, Clone, PartialEq)]
pub struct SourceCohortRow {
    pub install_date: NaiveDate,
    pub adjust_app_token: String,
    pub os: Option<String>,
    pub campaign_external_id: String,
    pub creative_external_id: Option<String>,
    pub country_code: Option<String>,
    pub attributed_installs: Option<i64>,
    pub ad_rev: AgeSeries,
    pub iap_rev: AgeSeries,
    pub sub_rev: AgeSeries,
    pub retention: AgeSeries,
    pub mmp_clicks: Option<i64>,
    pub mmp_impressions: Option<i64>,
    pub finalized: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SourceActiveRevenueRow {
    pub revenue_date: NaiveDate,
    pub adjust_app_token: String,
    pub os: Option<String>,
    pub campaign_external_id: String,
    pub ad_rev: Decimal,
}

// SKAN postbacks of one postback day and Campaign: installs, installs per conversion value and the estimated revenue.
#[derive(Debug, Clone, PartialEq)]
pub struct SourceSkanRow {
    pub postback_date: NaiveDate,
    pub adjust_app_token: String,
    pub os: Option<String>,
    pub campaign_external_id: String,
    pub installs: i64,
    pub conversion_values: BTreeMap<String, i64>,
    pub revenue_estimated: Option<Decimal>,
    pub estimated: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CohortFact {
    pub install_date: NaiveDate,
    pub adjust_app_token: String,
    pub os: Option<Os>,
    pub campaign_external_id: String,
    pub creative_external_id: Option<String>,
    pub country_code: Option<String>,
    pub attributed_installs: Option<i64>,
    pub ad_rev: AgeSeries,
    pub iap_rev: AgeSeries,
    pub sub_rev: AgeSeries,
    pub retention: AgeSeries,
    pub mmp_clicks: Option<i64>,
    pub mmp_impressions: Option<i64>,
    pub finalized: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ActiveRevenueFact {
    pub revenue_date: NaiveDate,
    pub adjust_app_token: String,
    pub os: Option<Os>,
    pub campaign_external_id: String,
    pub ad_rev: Decimal,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SkanFact {
    pub postback_date: NaiveDate,
    pub adjust_app_token: String,
    pub os: Option<Os>,
    pub campaign_external_id: String,
    pub installs: i64,
    pub conversion_values: BTreeMap<String, i64>,
    pub revenue_estimated: Option<Decimal>,
    pub estimated: bool,
}

fn check_identity(
    index: usize,
    token: &str,
    os: Option<&str>,
    campaign: &str,
    issues: &mut Vec<RowIssue>,
) -> Option<Os> {
    if token.is_empty() {
        issues.push(RowIssue::new(
            index,
            "app_token",
            code::FIELD_MISSING,
            "Adjust app token is missing",
        ));
    }
    if campaign.is_empty() {
        issues.push(RowIssue::new(
            index,
            "campaign_external_id",
            code::FIELD_MISSING,
            "campaign_id_network is missing",
        ));
    }
    let os = os?;
    let parsed = Os::parse(os);
    if parsed.is_none() {
        issues.push(RowIssue::new(
            index,
            "os",
            code::OS_INVALID,
            format!("{os:?} is not android or ios"),
        ));
    }
    parsed
}

fn check_count(index: usize, field: &'static str, value: Option<i64>, issues: &mut Vec<RowIssue>) {
    if let Some(value) = value.filter(|value| *value < 0) {
        issues.push(RowIssue::new(
            index,
            field,
            code::COUNT_NEGATIVE,
            format!("{field} {value} is negative"),
        ));
    }
}

// What makes an MMP row unique in a payload: day, app token, OS and Campaign, plus the Creative and the country for a
// Cohort. Adjust breaks a report down by os_name, so the same Campaign comes once per OS.
type DayKey = (NaiveDate, String, Option<Os>, String);
type CohortKey = (NaiveDate, String, Option<Os>, String, Option<String>, Option<String>);

fn check_duplicate<K: std::hash::Hash + Eq>(index: usize, seen: &mut HashSet<K>, key: K, issues: &mut Vec<RowIssue>) {
    if !seen.insert(key) {
        issues.push(RowIssue::new(
            index,
            "row",
            code::DUPLICATE_ROW,
            "the same key appears twice in the payload",
        ));
    }
}

fn cohort_fact(
    index: usize,
    row: Box<SourceCohortRow>,
    seen: &mut HashSet<CohortKey>,
    issues: &mut Vec<RowIssue>,
) -> CohortFact {
    let os = check_identity(
        index,
        &row.adjust_app_token,
        row.os.as_deref(),
        &row.campaign_external_id,
        issues,
    );
    check_count(index, "attributed_installs", row.attributed_installs, issues);
    check_count(index, "mmp_clicks", row.mmp_clicks, issues);
    check_count(index, "mmp_impressions", row.mmp_impressions, issues);
    if row.retention.has_negative() {
        issues.push(RowIssue::new(
            index,
            "retention",
            code::COUNT_NEGATIVE,
            "retention has a negative figure",
        ));
    }
    if let Some(country) = row.country_code.as_deref().filter(|country| !is_country_code(country)) {
        issues.push(RowIssue::new(
            index,
            "country_code",
            code::COUNTRY_INVALID,
            format!("{country:?} is not an ISO 3166 alpha-2 code"),
        ));
    }
    let key = (
        row.install_date,
        row.adjust_app_token.clone(),
        os,
        row.campaign_external_id.clone(),
        row.creative_external_id.clone(),
        row.country_code.clone(),
    );
    check_duplicate(index, seen, key, issues);
    let row = *row;
    CohortFact {
        install_date: row.install_date,
        adjust_app_token: row.adjust_app_token,
        os,
        campaign_external_id: row.campaign_external_id,
        creative_external_id: row.creative_external_id,
        country_code: row.country_code,
        attributed_installs: row.attributed_installs,
        ad_rev: row.ad_rev,
        iap_rev: row.iap_rev,
        sub_rev: row.sub_rev,
        retention: row.retention,
        mmp_clicks: row.mmp_clicks,
        mmp_impressions: row.mmp_impressions,
        finalized: row.finalized,
    }
}

fn active_revenue_fact(
    index: usize,
    row: SourceActiveRevenueRow,
    seen: &mut HashSet<DayKey>,
    issues: &mut Vec<RowIssue>,
) -> ActiveRevenueFact {
    let os = check_identity(
        index,
        &row.adjust_app_token,
        row.os.as_deref(),
        &row.campaign_external_id,
        issues,
    );
    if is_negative(row.ad_rev) {
        issues.push(RowIssue::new(
            index,
            "ad_rev",
            mmp_code::REVENUE_NEGATIVE,
            format!("active ad revenue {} is negative", row.ad_rev),
        ));
    }
    let key = (
        row.revenue_date,
        row.adjust_app_token.clone(),
        os,
        row.campaign_external_id.clone(),
    );
    check_duplicate(index, seen, key, issues);
    ActiveRevenueFact {
        revenue_date: row.revenue_date,
        adjust_app_token: row.adjust_app_token,
        os,
        campaign_external_id: row.campaign_external_id,
        ad_rev: row.ad_rev,
    }
}

fn skan_fact(index: usize, row: SourceSkanRow, seen: &mut HashSet<DayKey>, issues: &mut Vec<RowIssue>) -> SkanFact {
    let os = check_identity(
        index,
        &row.adjust_app_token,
        row.os.as_deref(),
        &row.campaign_external_id,
        issues,
    );
    check_count(index, "installs", Some(row.installs), issues);
    for count in row.conversion_values.values() {
        check_count(index, "conversion_values", Some(*count), issues);
    }
    if let Some(revenue) = row.revenue_estimated.filter(|revenue| is_negative(*revenue)) {
        issues.push(RowIssue::new(
            index,
            "revenue_estimated",
            mmp_code::REVENUE_NEGATIVE,
            format!("estimated revenue {revenue} is negative"),
        ));
    }
    let key = (
        row.postback_date,
        row.adjust_app_token.clone(),
        os,
        row.campaign_external_id.clone(),
    );
    check_duplicate(index, seen, key, issues);
    SkanFact {
        postback_date: row.postback_date,
        adjust_app_token: row.adjust_app_token,
        os,
        campaign_external_id: row.campaign_external_id,
        installs: row.installs,
        conversion_values: row.conversion_values,
        revenue_estimated: row.revenue_estimated,
        estimated: row.estimated,
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct MmpFinalized {
    pub rows: Vec<FactRow>,
    pub warnings: Vec<Warning>,
}

// The os_name of an MMP row, as Adjust wrote it.
fn os_of(row: &SourceRow) -> Option<&str> {
    match row {
        SourceRow::Cohort(row) => row.os.as_deref(),
        SourceRow::ActiveRevenue(row) => row.os.as_deref(),
        SourceRow::Skan(row) => row.os.as_deref(),
        SourceRow::Delivery(_) | SourceRow::CountryDelivery(_) | SourceRow::Structure(_) => None,
    }
}

// The FR-ING-06 checks for the rows of an MMP payload. There is no currency, FX Rate or hour to convert: Adjust is
// asked for UTC+7 days (FR-ING-03), so the dates already are Reporting Dates. Adjust breaks a report down by os_name,
// which also lists platforms an App is not on (android-tv, windows, ...): those rows are skipped and counted in a
// warning, the same way a row of the App's other mobile OS is left out when it is matched. Otherwise a batch is all or
// nothing and every problem of the batch is reported together.
pub fn finalize_mmp(rows: Vec<SourceRow>) -> Result<MmpFinalized, Rejection> {
    let mut issues = Vec::new();
    let mut facts = Vec::with_capacity(rows.len());
    let mut skipped: BTreeMap<String, usize> = BTreeMap::new();
    let mut cohort_seen = HashSet::new();
    let mut active_seen = HashSet::new();
    let mut skan_seen = HashSet::new();
    for (index, row) in rows.into_iter().enumerate() {
        if let Some(os) = os_of(&row).filter(|os| Os::parse(os).is_none()) {
            *skipped.entry(os.to_owned()).or_default() += 1;
            continue;
        }
        match row {
            SourceRow::Delivery(_) | SourceRow::CountryDelivery(_) => issues.push(RowIssue::new(
                index,
                "kind",
                mmp_code::MIXED_ROW_KINDS,
                "a delivery row cannot share a batch with MMP rows",
            )),
            SourceRow::Structure(_) => issues.push(RowIssue::new(
                index,
                "kind",
                mmp_code::MIXED_ROW_KINDS,
                "a structure row cannot share a batch with MMP rows",
            )),
            SourceRow::Cohort(row) => facts.push(FactRow::Cohort(Box::new(cohort_fact(
                index,
                row,
                &mut cohort_seen,
                &mut issues,
            )))),
            SourceRow::ActiveRevenue(row) => facts.push(FactRow::ActiveRevenue(active_revenue_fact(
                index,
                row,
                &mut active_seen,
                &mut issues,
            ))),
            SourceRow::Skan(row) => facts.push(FactRow::Skan(skan_fact(index, row, &mut skan_seen, &mut issues))),
        }
    }
    if issues.is_empty() {
        let warnings = skipped
            .into_iter()
            .map(|(os, rows)| Warning::OtherPlatformRowsSkipped { os, rows })
            .collect();
        return Ok(MmpFinalized { rows: facts, warnings });
    }
    let detail = format!("{} invalid MMP row problem(s)", issues.len());
    Err(Rejection::with_issues(reason::VALIDATION_FAILED, detail, issues))
}

#[cfg(test)]
mod tests {
    use std::str::FromStr;

    use super::*;

    fn dec(text: &str) -> Decimal {
        Decimal::from_str(text).unwrap()
    }

    fn date(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    fn cohort(campaign: &str) -> SourceCohortRow {
        SourceCohortRow {
            install_date: date("2026-12-10"),
            adjust_app_token: "demo_token".to_owned(),
            os: Some("android".to_owned()),
            campaign_external_id: campaign.to_owned(),
            creative_external_id: None,
            country_code: None,
            attributed_installs: Some(0),
            ad_rev: AgeSeries::from_values([Some(dec("0")), Some(dec("1.50")), None, None, None, None]),
            iap_rev: AgeSeries::default(),
            sub_rev: AgeSeries::default(),
            retention: AgeSeries::default(),
            mmp_clicks: Some(5),
            mmp_impressions: None,
            finalized: false,
        }
    }

    fn cohort_row(row: SourceCohortRow) -> SourceRow {
        SourceRow::Cohort(Box::new(row))
    }

    fn rejection(rows: Vec<SourceRow>) -> Rejection {
        finalize_mmp(rows).expect_err("the batch must be rejected")
    }

    #[test]
    fn json_map_has_every_age_with_null_for_pending_and_a_string_for_zero() {
        let series = AgeSeries::from_values([Some(dec("0")), Some(dec("12.50")), None, None, None, Some(dec("3"))]);
        let json = series.to_json();
        assert_eq!(
            json,
            serde_json::json!({"d0": "0", "d1": "12.50", "d3": null, "d7": null, "d14": null, "d30": "3"})
        );
    }

    #[test]
    fn a_sum_with_a_pending_age_stays_pending_there() {
        let left = AgeSeries::from_values([Some(dec("1")), None, Some(dec("2")), None, None, None]);
        let right = AgeSeries::from_values([Some(dec("0")), Some(dec("4")), None, None, None, None]);
        let sum = left.plus(&right);
        assert_eq!(sum.values()[0], Some(dec("1")));
        assert_eq!(sum.values()[1], None);
        assert_eq!(sum.values()[2], None);
    }

    #[test]
    fn valid_rows_pass_through_with_pending_and_zero_intact() {
        let facts = finalize_mmp(vec![cohort_row(cohort("c1"))]).unwrap().rows;
        let FactRow::Cohort(fact) = &facts[0] else {
            panic!("cohort fact expected")
        };
        assert_eq!(fact.attributed_installs, Some(0));
        assert_eq!(fact.mmp_impressions, None);
        assert_eq!(fact.os, Some(Os::Android));
        assert_eq!(fact.ad_rev.values()[0], Some(dec("0")));
        assert_eq!(fact.ad_rev.values()[2], None);
    }

    #[test]
    fn negative_counts_and_missing_ids_are_reported_together() {
        let mut row = cohort("");
        row.adjust_app_token = String::new();
        row.attributed_installs = Some(-1);
        let err = rejection(vec![cohort_row(row)]);
        assert_eq!(err.code, reason::VALIDATION_FAILED);
        let codes: Vec<&str> = err.issues.iter().map(|issue| issue.code).collect();
        assert!(codes.contains(&code::COUNT_NEGATIVE));
        assert_eq!(codes.iter().filter(|c| **c == code::FIELD_MISSING).count(), 2);
    }

    #[test]
    fn rows_of_another_platform_are_skipped_and_counted_instead_of_rejecting_the_batch() {
        let mut tv = cohort("c1");
        tv.os = Some("android-tv".to_owned());
        let mut windows = cohort("c2");
        windows.os = Some("windows".to_owned());
        windows.attributed_installs = Some(-1);
        let mut other_tv = cohort("c3");
        other_tv.os = Some("android-tv".to_owned());

        let finalized = finalize_mmp(vec![
            cohort_row(cohort("c1")),
            cohort_row(tv),
            cohort_row(windows),
            cohort_row(other_tv),
        ])
        .unwrap();

        assert_eq!(finalized.rows.len(), 1);
        assert_eq!(
            finalized.warnings,
            vec![
                Warning::OtherPlatformRowsSkipped {
                    os: "android-tv".to_owned(),
                    rows: 2
                },
                Warning::OtherPlatformRowsSkipped {
                    os: "windows".to_owned(),
                    rows: 1
                },
            ]
        );
    }

    #[test]
    fn the_same_campaign_on_android_and_ios_is_not_a_duplicate() {
        let mut ios = cohort("c1");
        ios.os = Some("ios".to_owned());
        assert_eq!(
            finalize_mmp(vec![cohort_row(cohort("c1")), cohort_row(ios)])
                .unwrap()
                .rows
                .len(),
            2
        );
    }

    #[test]
    fn the_same_cohort_key_twice_is_a_duplicate() {
        let err = rejection(vec![cohort_row(cohort("c1")), cohort_row(cohort("c1"))]);
        assert_eq!(err.issues[0].code, code::DUPLICATE_ROW);
        assert_eq!(err.issues[0].row, 1);
    }

    #[test]
    fn a_creative_breakdown_of_the_same_campaign_is_not_a_duplicate() {
        let mut with_creative = cohort("c1");
        with_creative.creative_external_id = Some("cr1".to_owned());
        assert!(finalize_mmp(vec![cohort_row(cohort("c1")), cohort_row(with_creative)]).is_ok());
    }

    #[test]
    fn negative_active_and_skan_revenue_are_rejected_but_negative_cohort_revenue_is_kept() {
        let active = SourceActiveRevenueRow {
            revenue_date: date("2026-12-12"),
            adjust_app_token: "t".to_owned(),
            os: None,
            campaign_external_id: "c1".to_owned(),
            ad_rev: dec("-0.01"),
        };
        let err = rejection(vec![SourceRow::ActiveRevenue(active)]);
        assert_eq!(err.issues[0].code, mmp_code::REVENUE_NEGATIVE);

        let skan = SourceSkanRow {
            postback_date: date("2026-12-12"),
            adjust_app_token: "t".to_owned(),
            os: Some("ios".to_owned()),
            campaign_external_id: "c1".to_owned(),
            installs: 1,
            conversion_values: BTreeMap::new(),
            revenue_estimated: Some(dec("-1")),
            estimated: true,
        };
        assert_eq!(
            rejection(vec![SourceRow::Skan(skan)]).issues[0].code,
            mmp_code::REVENUE_NEGATIVE
        );

        let mut refund = cohort("c1");
        refund.iap_rev = AgeSeries::from_values([Some(dec("-2")), None, None, None, None, None]);
        assert!(finalize_mmp(vec![cohort_row(refund)]).is_ok());
    }

    #[test]
    fn the_same_campaign_in_two_countries_is_not_a_duplicate_but_twice_in_one_is() {
        let with_country = |country: &str| {
            let mut row = cohort("c1");
            row.country_code = Some(country.to_owned());
            cohort_row(row)
        };
        assert!(finalize_mmp(vec![with_country("US"), with_country("ZZ")]).is_ok());
        let err = rejection(vec![with_country("US"), with_country("US")]);
        assert_eq!(err.issues[0].code, code::DUPLICATE_ROW);
    }

    #[test]
    fn a_country_that_is_not_an_alpha_2_code_is_rejected() {
        let mut row = cohort("c1");
        row.country_code = Some("usa".to_owned());
        assert_eq!(rejection(vec![cohort_row(row)]).issues[0].code, code::COUNTRY_INVALID);
    }

    #[test]
    fn a_zero_with_a_negative_sign_is_not_negative() {
        let mut row = cohort("c1");
        row.retention = AgeSeries::from_values([Some(dec("-0")), None, None, None, None, None]);
        assert!(finalize_mmp(vec![cohort_row(row)]).is_ok());
    }
}
