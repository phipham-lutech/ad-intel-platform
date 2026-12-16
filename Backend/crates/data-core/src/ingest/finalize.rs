use std::collections::{HashMap, HashSet};

use chrono::NaiveDate;
use contracts::ingest_raw_v1::{IngestRaw, IngestRawKind};
use rust_decimal::RoundingStrategy;

use super::account::AccountContext;
use super::country::finalize_country;
use super::error::{ProcessError, Rejection, RowIssue, Transient, reason};
use super::fx::{self, FxFailure, FxQuote, FxRates};
use super::mmp::finalize_mmp;
use super::rows::{DeliveryFact, FactRow, Os, SourceDeliveryRow, SourceRow, SourceTime, StructureFact, Warning};
use super::structure::{SourceStructure, validate_structure};
use super::time::{LocalHour, Mapped, ReportingSlot, map_local_hour};
use super::validate::{code, validate_delivery};

const SPEND_USD_SCALE: u32 = 4;

#[derive(Debug, Clone, PartialEq)]
pub struct Finalized {
    pub rows: Vec<FactRow>,
    pub warnings: Vec<Warning>,
    pub fx_provisional: bool,
}

struct Placed<'a> {
    row: &'a SourceDeliveryRow,
    slot: ReportingSlot,
}

// Turns what a normalizer read into rows the writer can store: FR-ING-06 validation first, then every source hour moves
// to UTC+7 (one source hour to exactly one Reporting Hour), then each row takes the FX Rate of its Reporting Date.
// A batch is all or nothing: one invalid row rejects the whole message, so a payload is never half written.
pub async fn finalize(
    message: &IngestRaw,
    account: &AccountContext,
    fx: &dyn FxRates,
    rows: Vec<SourceRow>,
) -> Result<Finalized, ProcessError> {
    // By kind first: an empty by-country payload has no row to tell it apart.
    if message.kind == IngestRawKind::DeliveryCountry
        || rows.iter().any(|row| matches!(row, SourceRow::CountryDelivery(_)))
    {
        return finalize_country(message, account, fx, rows).await;
    }
    if rows.iter().any(|row| {
        matches!(
            row,
            SourceRow::Cohort(_) | SourceRow::ActiveRevenue(_) | SourceRow::Skan(_)
        )
    }) {
        let mmp = finalize_mmp(rows)?;
        return Ok(Finalized {
            rows: mmp.rows,
            warnings: mmp.warnings,
            fx_provisional: false,
        });
    }
    let mut deliveries: Vec<&SourceDeliveryRow> = Vec::new();
    let mut structures: Vec<&SourceStructure> = Vec::new();
    for row in &rows {
        match row {
            SourceRow::Delivery(delivery) => deliveries.push(delivery),
            SourceRow::Structure(structure) => structures.push(structure),
            SourceRow::CountryDelivery(_) | SourceRow::Cohort(_) | SourceRow::ActiveRevenue(_) | SourceRow::Skan(_) => {
            }
        }
    }
    let hourly_unavailable = message.hourly_unavailable;

    let issues: Vec<RowIssue> = deliveries
        .iter()
        .enumerate()
        .flat_map(|(index, row)| validate_delivery(index, row, hourly_unavailable))
        .chain(structures.iter().flat_map(|structure| validate_structure(structure)))
        .collect();
    if !issues.is_empty() {
        let detail = format!("{} invalid row problem(s)", issues.len());
        return Err(Rejection::with_issues(reason::VALIDATION_FAILED, detail, issues).into());
    }

    let (placed, warnings) = place_rows(account, &deliveries).map_err(|issues| {
        let detail = format!("{} row(s) cannot be placed on a Reporting Hour", issues.len());
        Rejection::with_issues(reason::TIME_MAPPING_FAILED, detail, issues)
    })?;

    let mut quotes: HashMap<(String, NaiveDate), FxQuote> = HashMap::new();
    let mut deliveries_out = Vec::with_capacity(placed.len());
    for item in &placed {
        let currency = item.row.currency.clone().unwrap_or_default();
        let key = (currency.clone(), item.slot.date);
        let quote = match quotes.get(&key) {
            Some(quote) => *quote,
            None => {
                let quote = fx::quote(fx, &currency, item.slot.date).await.map_err(fx_error)?;
                quotes.insert(key, quote);
                quote
            }
        };
        deliveries_out.push(build_fact(message, item, currency, quote, hourly_unavailable));
    }

    // Rows carry the truth when there are any: an official rate may have landed after the worker flagged the message.
    let fx_provisional = if deliveries_out.is_empty() {
        message.fx_provisional
    } else {
        deliveries_out.iter().any(|fact| fact.fx_provisional)
    };
    // Structure goes first so a writer applying the rows in order knows every Campaign and Ad before their delivery.
    let mut facts: Vec<FactRow> = structures
        .into_iter()
        .map(|structure| {
            FactRow::Structure(StructureFact {
                platform_code: message.source.as_str().to_owned(),
                structure: structure.clone(),
            })
        })
        .collect();
    facts.extend(deliveries_out.into_iter().map(FactRow::Delivery));
    Ok(Finalized {
        rows: facts,
        warnings,
        fx_provisional,
    })
}

pub(super) fn fx_error(failure: FxFailure) -> ProcessError {
    match failure {
        FxFailure::NoRate { currency, date } => Transient::new(
            "fx_lookup",
            format!("no FX Rate for {currency} on or before {date}, waiting for the daily FX job"),
        )
        .into(),
        FxFailure::Lookup(transient) => transient.into(),
    }
}

fn build_fact(
    message: &IngestRaw,
    placed: &Placed<'_>,
    currency: String,
    quote: FxQuote,
    hourly_unavailable: bool,
) -> DeliveryFact {
    priced_fact(message, placed.row, placed.slot, currency, quote, hourly_unavailable)
}

// The fact of one source row on its slot, with the Spend moved to USD at `quote`.
pub(super) fn priced_fact(
    message: &IngestRaw,
    row: &SourceDeliveryRow,
    slot: ReportingSlot,
    currency: String,
    quote: FxQuote,
    hourly_unavailable: bool,
) -> DeliveryFact {
    // Always four places, a zero Spend included, so the stored text of every row reads the same.
    let mut spend_usd =
        (row.spend / quote.rate).round_dp_with_strategy(SPEND_USD_SCALE, RoundingStrategy::MidpointAwayFromZero);
    spend_usd.rescale(SPEND_USD_SCALE);
    DeliveryFact {
        platform_code: message.source.as_str().to_owned(),
        ad_external_id: row.ad_external_id.clone(),
        campaign_external_id: row.campaign_external_id.clone(),
        reporting_date: slot.date,
        reporting_hour: slot.hour,
        hourly_unavailable,
        os: row.os.as_deref().and_then(Os::parse),
        spend_original: row.spend,
        original_currency: currency,
        fx_rate_applied: quote.rate,
        fx_provisional: quote.provisional,
        spend_usd,
        impressions: row.impressions,
        link_clicks: row.link_clicks,
        all_clicks: row.all_clicks,
        click_through_installs: row.click_through_installs,
        view_through_installs: row.view_through_installs,
        hook_views: row.hook_views,
        video_plays: row.video_plays,
    }
}

// Day-level backfill rows cannot be split across hours, so they keep the Ad Account calendar date and sit on hour 0.
// Hourly rows go through the timezone database, which knows the DST changes of the exact day.
fn place_rows<'a>(
    account: &AccountContext,
    rows: &[&'a SourceDeliveryRow],
) -> Result<(Vec<Placed<'a>>, Vec<Warning>), Vec<RowIssue>> {
    let mut local_counts: HashMap<(&str, NaiveDate, u8), usize> = HashMap::new();
    for row in rows {
        if let SourceTime::Hour { date, hour } = row.time {
            *local_counts
                .entry((row.ad_external_id.as_str(), date, hour))
                .or_default() += 1;
        }
    }

    let mut issues = Vec::new();
    let mut warnings: Vec<Warning> = Vec::new();
    let mut placed = Vec::with_capacity(rows.len());
    let mut occupied: HashSet<(&str, ReportingSlot)> = HashSet::new();
    let mut occurrences: HashMap<(&str, NaiveDate, u8), usize> = HashMap::new();
    let timezone_name = account.timezone.name();

    for (index, row) in rows.iter().enumerate() {
        let ad = row.ad_external_id.as_str();
        let slot = match row.time {
            SourceTime::Day { date } => ReportingSlot { date, hour: 0 },
            SourceTime::Hour { date, hour } => match map_local_hour(account.timezone, date, hour) {
                LocalHour::Missing => {
                    let detail = format!("local hour {hour} of {date} does not exist in {timezone_name}");
                    issues.push(RowIssue::new(index, "hour", code::NONEXISTENT_LOCAL_HOUR, detail));
                    continue;
                }
                LocalHour::Single(mapped) => {
                    push_offset_warning(&mut warnings, timezone_name, mapped);
                    mapped.slot
                }
                LocalHour::Repeated { first, second } => {
                    let seen = occurrences.entry((ad, date, hour)).or_default();
                    let occurrence = *seen;
                    *seen += 1;
                    let mapped = match occurrence {
                        0 => first,
                        1 => second,
                        _ => {
                            let detail = format!("local hour {hour} of {date} has more than the two rows it can have");
                            issues.push(RowIssue::new(index, "hour", code::DUPLICATE_ROW, detail));
                            continue;
                        }
                    };
                    if local_counts.get(&(ad, date, hour)).copied().unwrap_or_default() == 1 {
                        let warning = Warning::RepeatedHourSingleRow {
                            timezone: timezone_name.to_owned(),
                            local_date: date,
                            local_hour: hour,
                        };
                        if !warnings.contains(&warning) {
                            warnings.push(warning);
                        }
                    }
                    push_offset_warning(&mut warnings, timezone_name, mapped);
                    mapped.slot
                }
            },
        };
        if !occupied.insert((ad, slot)) {
            let detail = format!("ad {ad} already has a row for {} hour {}", slot.date, slot.hour);
            issues.push(RowIssue::new(index, "hour", code::DUPLICATE_ROW, detail));
            continue;
        }
        placed.push(Placed { row, slot });
    }

    if issues.is_empty() {
        Ok((placed, warnings))
    } else {
        Err(issues)
    }
}

fn push_offset_warning(warnings: &mut Vec<Warning>, timezone: &str, mapped: Mapped) {
    if mapped.minutes_past_hour == 0 {
        return;
    }
    let warning = Warning::PartialHourOffset {
        timezone: timezone.to_owned(),
        minutes_past_hour: mapped.minutes_past_hour,
    };
    if !warnings.contains(&warning) {
        warnings.push(warning);
    }
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;
    use rust_decimal::Decimal;

    use super::*;
    use crate::ingest::account::{AccountContext, AccountDirectory, resolve_account};
    use crate::ingest::error::{ProcessError, reason};
    use crate::ingest::rows::{DeliveryFact, SourceDeliveryRow, SourceTime};
    use crate::ingest::testing::{StaticAccounts, StaticFx, sample_message};
    use crate::ingest::validate::code;

    fn date(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    fn dec(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    fn row(ad: &str, local_date: &str, hour: u8, spend: &str, currency: Option<&str>) -> SourceDeliveryRow {
        SourceDeliveryRow {
            time: SourceTime::Hour {
                date: date(local_date),
                hour,
            },
            ad_external_id: ad.to_owned(),
            campaign_external_id: "camp-1".to_owned(),
            os: Some("android".to_owned()),
            spend: dec(spend),
            currency: currency.map(str::to_owned),
            impressions: 1000,
            link_clicks: 20,
            all_clicks: 30,
            click_through_installs: Some(2),
            view_through_installs: Some(0),
            hook_views: Some(300),
            video_plays: Some(900),
        }
    }

    async fn account(timezone: &str, currency: &str) -> AccountContext {
        let directory = StaticAccounts::new().with_account("meta", "act_1", currency, timezone);
        resolve_account(&directory as &dyn AccountDirectory, "meta", "act_1")
            .await
            .unwrap()
    }

    async fn run(
        timezone: &str,
        currency: &str,
        fx: &StaticFx,
        rows: Vec<SourceDeliveryRow>,
    ) -> Result<Finalized, ProcessError> {
        let account = account(timezone, currency).await;
        let message = sample_message("meta", "act_1", "2026-12-12", false);
        finalize(
            &message,
            &account,
            fx,
            rows.into_iter().map(SourceRow::Delivery).collect(),
        )
        .await
    }

    fn deliveries(finalized: &Finalized) -> Vec<&DeliveryFact> {
        finalized.rows.iter().filter_map(FactRow::as_delivery).collect()
    }

    fn rejection(result: Result<Finalized, ProcessError>) -> crate::ingest::error::Rejection {
        match result {
            Err(ProcessError::Rejected(rejection)) => rejection,
            other => panic!("expected a rejection, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn utc_minus_7_account_at_18_on_12_12_lands_on_08_on_12_13() {
        let out = run(
            "America/Phoenix",
            "USD",
            &StaticFx::new(),
            vec![row("ad1", "2026-12-12", 18, "7.25", Some("USD"))],
        )
        .await
        .unwrap();
        let facts = deliveries(&out);
        assert_eq!(facts[0].reporting_date, date("2026-12-13"));
        assert_eq!(facts[0].reporting_hour, 8);
        assert!(!facts[0].hourly_unavailable);
    }

    #[tokio::test]
    async fn fixed_offset_utc_minus_7_zone_gives_the_same_result() {
        let out = run(
            "Etc/GMT+7",
            "USD",
            &StaticFx::new(),
            vec![row("ad1", "2026-12-12", 18, "1", Some("USD"))],
        )
        .await
        .unwrap();
        assert_eq!(
            (deliveries(&out)[0].reporting_date, deliveries(&out)[0].reporting_hour),
            (date("2026-12-13"), 8)
        );
    }

    #[tokio::test]
    async fn negative_spend_rejects_the_batch() {
        let rejection = rejection(
            run(
                "Asia/Ho_Chi_Minh",
                "USD",
                &StaticFx::new(),
                vec![row("ad1", "2026-12-12", 1, "-0.01", Some("USD"))],
            )
            .await,
        );
        assert_eq!(rejection.code, reason::VALIDATION_FAILED);
        assert_eq!(rejection.issues[0].code, code::SPEND_NEGATIVE);
        assert_eq!(rejection.issues[0].field, "spend");
    }

    #[tokio::test]
    async fn missing_or_malformed_currency_rejects_the_batch() {
        for (currency, expected) in [
            (None, code::CURRENCY_MISSING),
            (Some(""), code::CURRENCY_MISSING),
            (Some("vnd"), code::CURRENCY_INVALID),
        ] {
            let rejection = rejection(
                run(
                    "Asia/Ho_Chi_Minh",
                    "VND",
                    &StaticFx::new(),
                    vec![row("ad1", "2026-12-12", 1, "5", currency)],
                )
                .await,
            );
            assert_eq!(rejection.code, reason::VALIDATION_FAILED);
            assert_eq!(rejection.issues[0].code, expected, "currency {currency:?}");
        }
    }

    #[tokio::test]
    async fn zero_spend_is_data_not_an_error() {
        let out = run(
            "Asia/Ho_Chi_Minh",
            "USD",
            &StaticFx::new(),
            vec![row("ad1", "2026-12-12", 1, "0", Some("USD"))],
        )
        .await
        .unwrap();
        assert_eq!(deliveries(&out)[0].spend_usd, Decimal::ZERO);
        assert_eq!(deliveries(&out)[0].spend_usd.to_string(), "0.0000");
    }

    #[tokio::test]
    async fn unknown_os_negative_counts_and_missing_ids_are_all_reported_together() {
        let mut bad = row("", "2026-12-12", 1, "1", Some("USD"));
        bad.os = Some("windows".to_owned());
        bad.impressions = -1;
        bad.hook_views = Some(-5);
        let rejection = rejection(run("Asia/Ho_Chi_Minh", "USD", &StaticFx::new(), vec![bad]).await);
        let codes: Vec<_> = rejection.issues.iter().map(|issue| (issue.field, issue.code)).collect();
        assert!(codes.contains(&("os", code::OS_INVALID)));
        assert!(codes.contains(&("ad_external_id", code::FIELD_MISSING)));
        assert!(codes.contains(&("impressions", code::COUNT_NEGATIVE)));
        assert!(codes.contains(&("hook_views", code::COUNT_NEGATIVE)));
        assert_eq!(rejection.issue_total, 4);
    }

    #[tokio::test]
    async fn one_bad_row_rejects_the_whole_batch() {
        let rows = vec![
            row("ad1", "2026-12-12", 1, "1", Some("USD")),
            row("ad2", "2026-12-12", 1, "-1", Some("USD")),
        ];
        let rejection = rejection(run("Asia/Ho_Chi_Minh", "USD", &StaticFx::new(), rows).await);
        assert_eq!(rejection.issues.len(), 1);
        assert_eq!(rejection.issues[0].row, 1);
    }

    #[tokio::test]
    async fn dst_spring_forward_maps_each_source_hour_to_one_consecutive_utc7_hour() {
        let rows = vec![
            row("ad1", "2026-03-07", 23, "5", Some("USD")),
            row("ad1", "2026-03-08", 0, "6", Some("USD")),
            row("ad1", "2026-03-08", 1, "7", Some("USD")),
            row("ad1", "2026-03-08", 3, "8", Some("USD")),
            row("ad1", "2026-03-08", 4, "9", Some("USD")),
        ];
        let out = run("America/Los_Angeles", "USD", &StaticFx::new(), rows).await.unwrap();
        let slots: Vec<_> = deliveries(&out)
            .iter()
            .map(|fact| (fact.reporting_date, fact.reporting_hour))
            .collect();
        assert_eq!(
            slots,
            (14..=18).map(|hour| (date("2026-03-08"), hour)).collect::<Vec<_>>()
        );
        assert!(out.warnings.is_empty());
    }

    #[tokio::test]
    async fn dst_fall_back_keeps_both_occurrences_of_the_repeated_hour() {
        let rows = vec![
            row("ad1", "2026-10-31", 23, "5", Some("USD")),
            row("ad1", "2026-11-01", 0, "6", Some("USD")),
            row("ad1", "2026-11-01", 1, "7", Some("USD")),
            row("ad1", "2026-11-01", 1, "8", Some("USD")),
            row("ad1", "2026-11-01", 2, "9", Some("USD")),
        ];
        let out = run("America/Los_Angeles", "USD", &StaticFx::new(), rows).await.unwrap();
        let facts = deliveries(&out);
        let slots: Vec<_> = facts
            .iter()
            .map(|fact| (fact.reporting_date, fact.reporting_hour))
            .collect();
        assert_eq!(
            slots,
            (13..=17).map(|hour| (date("2026-11-01"), hour)).collect::<Vec<_>>()
        );
        assert_eq!(facts[2].spend_original, dec("7"));
        assert_eq!(facts[3].spend_original, dec("8"));
        assert!(out.warnings.is_empty());
    }

    #[tokio::test]
    async fn repeated_hour_with_a_single_source_row_warns_and_takes_the_first_occurrence() {
        let rows = vec![row("ad1", "2026-11-01", 1, "7", Some("USD"))];
        let out = run("America/Los_Angeles", "USD", &StaticFx::new(), rows).await.unwrap();
        assert_eq!(deliveries(&out)[0].reporting_hour, 15);
        assert!(matches!(
            out.warnings.as_slice(),
            [Warning::RepeatedHourSingleRow { local_hour: 1, .. }]
        ));
    }

    #[tokio::test]
    async fn a_third_row_for_the_repeated_hour_is_a_duplicate() {
        let rows = (0..3).map(|_| row("ad1", "2026-11-01", 1, "7", Some("USD"))).collect();
        let rejection = rejection(run("America/Los_Angeles", "USD", &StaticFx::new(), rows).await);
        assert_eq!(rejection.issues[0].code, code::DUPLICATE_ROW);
        assert_eq!(rejection.issues[0].row, 2);
    }

    #[tokio::test]
    async fn the_same_ad_and_hour_twice_outside_a_dst_fold_is_a_duplicate() {
        let rows = vec![
            row("ad1", "2026-12-12", 5, "1", Some("USD")),
            row("ad1", "2026-12-12", 5, "2", Some("USD")),
        ];
        let rejection = rejection(run("Asia/Ho_Chi_Minh", "USD", &StaticFx::new(), rows).await);
        assert_eq!(rejection.issues[0].code, code::DUPLICATE_ROW);
    }

    #[tokio::test]
    async fn a_source_row_in_the_skipped_spring_forward_hour_is_rejected() {
        let rejection = rejection(
            run(
                "America/Los_Angeles",
                "USD",
                &StaticFx::new(),
                vec![row("ad1", "2026-03-08", 2, "1", Some("USD"))],
            )
            .await,
        );
        assert_eq!(rejection.issues[0].code, code::NONEXISTENT_LOCAL_HOUR);
    }

    #[tokio::test]
    async fn half_hour_offset_account_warns_once_and_keeps_rows_unique() {
        let rows = vec![
            row("ad1", "2026-12-12", 10, "1", Some("USD")),
            row("ad1", "2026-12-12", 11, "1", Some("USD")),
        ];
        let out = run("Asia/Kolkata", "USD", &StaticFx::new(), rows).await.unwrap();
        let hours: Vec<_> = deliveries(&out).iter().map(|fact| fact.reporting_hour).collect();
        assert_eq!(hours, vec![11, 12]);
        assert_eq!(out.warnings.len(), 1);
        assert!(matches!(
            &out.warnings[0],
            Warning::PartialHourOffset {
                minutes_past_hour: 30,
                ..
            }
        ));
    }

    #[tokio::test]
    async fn each_row_uses_the_fx_rate_of_its_own_reporting_date() {
        let fx = StaticFx::new()
            .with_rate("VND", "2026-12-12", "25400")
            .with_rate("VND", "2026-12-13", "25420");
        let rows = vec![
            row("ad1", "2026-12-12", 23, "1523000", Some("VND")),
            row("ad1", "2026-12-13", 0, "750000", Some("VND")),
        ];
        let out = run("Asia/Ho_Chi_Minh", "VND", &fx, rows).await.unwrap();
        let facts = deliveries(&out);
        assert_eq!(facts[0].fx_rate_applied, dec("25400"));
        assert_eq!(facts[0].spend_usd, dec("59.9606"));
        assert_eq!(facts[1].fx_rate_applied, dec("25420"));
        assert_eq!(facts[1].spend_usd, dec("29.5043"));
        assert!(facts.iter().all(|fact| !fact.fx_provisional));
        assert!(!out.fx_provisional);
    }

    #[tokio::test]
    async fn a_date_without_a_rate_uses_the_latest_earlier_one_and_is_provisional() {
        let fx = StaticFx::new().with_rate("VND", "2026-12-11", "25300");
        let rows = vec![row("ad1", "2026-12-12", 10, "1000000", Some("VND"))];
        let out = run("Asia/Ho_Chi_Minh", "VND", &fx, rows).await.unwrap();
        let fact = deliveries(&out)[0];
        assert_eq!(fact.fx_rate_applied, dec("25300"));
        assert!(fact.fx_provisional);
        assert_eq!(fact.spend_usd, dec("39.5257"));
        assert!(out.fx_provisional);
    }

    #[tokio::test]
    async fn no_rate_at_all_is_transient_not_a_rejection() {
        let result = run(
            "Asia/Ho_Chi_Minh",
            "VND",
            &StaticFx::new(),
            vec![row("ad1", "2026-12-12", 10, "10", Some("VND"))],
        )
        .await;
        assert!(matches!(result, Err(ProcessError::Transient(_))), "{result:?}");
    }

    fn structure_row(campaign: &str, ad: &str) -> SourceRow {
        use crate::ingest::structure::{SourceAd, SourceCampaign, SourceStructure};
        SourceRow::Structure(SourceStructure {
            campaigns: vec![SourceCampaign {
                external_id: campaign.to_owned(),
                name: "Campaign".to_owned(),
                status: "ACTIVE".to_owned(),
                attribution_window: None,
                app: None,
            }],
            ads: vec![SourceAd {
                external_id: ad.to_owned(),
                campaign_external_id: campaign.to_owned(),
                name: "Ad".to_owned(),
                status: "ACTIVE".to_owned(),
                media_ref: None,
                preview_url: None,
            }],
            media: Vec::new(),
        })
    }

    #[tokio::test]
    async fn structure_rows_pass_through_ahead_of_delivery_and_need_no_fx() {
        let account = account("Asia/Ho_Chi_Minh", "VND").await;
        let message = sample_message("meta", "act_1", "2026-12-12", false);
        let rows = vec![
            SourceRow::Delivery(row("ad1", "2026-12-12", 1, "5", Some("USD"))),
            structure_row("camp-1", "ad1"),
        ];
        let out = finalize(&message, &account, &StaticFx::new(), rows).await.unwrap();
        assert!(matches!(out.rows[0], FactRow::Structure(ref fact) if fact.platform_code == "meta"));
        assert!(matches!(out.rows[1], FactRow::Delivery(_)));
        assert_eq!(out.rows.len(), 2);

        let only = finalize(
            &message,
            &account,
            &StaticFx::new(),
            vec![structure_row("camp-1", "ad1")],
        )
        .await
        .unwrap();
        assert!(matches!(only.rows.as_slice(), [FactRow::Structure(_)]));
        assert!(!only.fx_provisional);
    }

    #[tokio::test]
    async fn an_invalid_structure_rejects_the_whole_batch_with_its_issues() {
        let account = account("Asia/Ho_Chi_Minh", "USD").await;
        let message = sample_message("meta", "act_1", "2026-12-12", false);
        let rejection = rejection(finalize(&message, &account, &StaticFx::new(), vec![structure_row("", "ad1")]).await);
        assert_eq!(rejection.code, reason::VALIDATION_FAILED);
        assert_eq!(rejection.issues[0].field, "campaign.external_id");
        assert_eq!(rejection.issues[0].code, code::FIELD_MISSING);
    }

    #[tokio::test]
    async fn usd_needs_no_rate_and_rounds_to_four_places() {
        let out = run(
            "Asia/Ho_Chi_Minh",
            "USD",
            &StaticFx::new(),
            vec![row("ad1", "2026-12-12", 10, "12.345678", Some("USD"))],
        )
        .await
        .unwrap();
        let fact = deliveries(&out)[0];
        assert_eq!(fact.fx_rate_applied, Decimal::ONE);
        assert_eq!(fact.spend_original, dec("12.345678"));
        assert_eq!(fact.spend_usd, dec("12.3457"));
        assert_eq!(fact.spend_usd.scale(), 4);
    }

    #[tokio::test]
    async fn day_level_rows_land_on_hour_zero_and_flag_hourly_unavailable() {
        let account = account("Asia/Ho_Chi_Minh", "USD").await;
        let message = sample_message("meta", "act_1", "2026-12-12", true);
        let mut day = row("ad1", "2026-12-12", 0, "10", Some("USD"));
        day.time = SourceTime::Day {
            date: date("2026-12-12"),
        };
        let out = finalize(&message, &account, &StaticFx::new(), vec![SourceRow::Delivery(day)])
            .await
            .unwrap();
        let fact = deliveries(&out)[0];
        assert_eq!(
            (fact.reporting_date, fact.reporting_hour, fact.hourly_unavailable),
            (date("2026-12-12"), 0, true)
        );
    }

    #[tokio::test]
    async fn granularity_must_match_the_message() {
        let account = account("Asia/Ho_Chi_Minh", "USD").await;
        let message = sample_message("meta", "act_1", "2026-12-12", true);
        let out = finalize(
            &message,
            &account,
            &StaticFx::new(),
            vec![SourceRow::Delivery(row("ad1", "2026-12-12", 3, "1", Some("USD")))],
        )
        .await;
        assert_eq!(rejection(out).issues[0].code, code::GRANULARITY_MISMATCH);
    }

    #[tokio::test]
    async fn an_empty_batch_keeps_the_message_provisional_flag() {
        let account = account("Asia/Ho_Chi_Minh", "USD").await;
        let mut message = sample_message("meta", "act_1", "2026-12-12", false);
        let out = finalize(&message, &account, &StaticFx::new(), Vec::new())
            .await
            .unwrap();
        assert!(out.rows.is_empty() && !out.fx_provisional);
        message = serde_json::from_value({
            let mut value = serde_json::to_value(&message).unwrap();
            value["fx_provisional"] = serde_json::json!(true);
            value
        })
        .unwrap();
        let out = finalize(&message, &account, &StaticFx::new(), Vec::new())
            .await
            .unwrap();
        assert!(out.fx_provisional);
    }
}
