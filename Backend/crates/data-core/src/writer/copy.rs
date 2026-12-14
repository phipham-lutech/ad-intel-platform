use std::fmt::Write;

use sqlx::PgConnection;
use sqlx::types::Uuid;

use crate::ingest::rows::DeliveryFact;

const COPY_STATEMENT: &str = "COPY stg_fact_delivery_hourly (batch_id, reporting_date, reporting_hour, ad_id, \
     campaign_id, app_id, os, platform_code, spend_original, original_currency, fx_rate_applied, fx_provisional, \
     spend_usd, hourly_unavailable, impressions, link_clicks, all_clicks, click_through_installs, \
     view_through_installs, hook_views, video_plays) FROM STDIN";

// A delivery row together with the rows of the catalog it points at.
pub(super) struct StagedRow<'a> {
    pub fact: &'a DeliveryFact,
    pub ad_id: Uuid,
    pub campaign_id: Uuid,
    pub app_id: Option<Uuid>,
}

// COPY text format: tab separated, \N for NULL, and backslash, tab, newline and carriage return escaped inside a value.
fn push_text(out: &mut String, value: &str) {
    for character in value.chars() {
        match character {
            '\\' => out.push_str("\\\\"),
            '\t' => out.push_str("\\t"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            other => out.push(other),
        }
    }
}

fn push_optional<T: std::fmt::Display>(out: &mut String, value: Option<T>) {
    match value {
        Some(value) => {
            let _ = write!(out, "{value}");
        }
        None => out.push_str("\\N"),
    }
}

fn push_flag(out: &mut String, value: bool) {
    out.push(if value { 't' } else { 'f' });
}

pub(super) fn copy_line(batch_id: Uuid, row: &StagedRow<'_>) -> String {
    let fact = row.fact;
    let mut line = String::with_capacity(256);
    let _ = write!(
        line,
        "{batch_id}\t{}\t{}\t{}\t{}\t",
        fact.reporting_date, fact.reporting_hour, row.ad_id, row.campaign_id
    );
    push_optional(&mut line, row.app_id);
    line.push('\t');
    push_optional(&mut line, fact.os.map(|os| os.as_str()));
    line.push('\t');
    push_text(&mut line, &fact.platform_code);
    let _ = write!(line, "\t{}\t", fact.spend_original);
    push_text(&mut line, &fact.original_currency);
    let _ = write!(line, "\t{}\t", fact.fx_rate_applied);
    push_flag(&mut line, fact.fx_provisional);
    let _ = write!(line, "\t{}\t", fact.spend_usd);
    push_flag(&mut line, fact.hourly_unavailable);
    let _ = write!(
        line,
        "\t{}\t{}\t{}\t",
        fact.impressions, fact.link_clicks, fact.all_clicks
    );
    push_optional(&mut line, fact.click_through_installs);
    line.push('\t');
    push_optional(&mut line, fact.view_through_installs);
    line.push('\t');
    push_optional(&mut line, fact.hook_views);
    line.push('\t');
    push_optional(&mut line, fact.video_plays);
    line.push('\n');
    line
}

// Streams the rows of one batch into the staging table under `batch_id`.
pub(super) async fn stage(
    conn: &mut PgConnection,
    batch_id: Uuid,
    rows: &[StagedRow<'_>],
    chunk_bytes: usize,
) -> Result<(), sqlx::Error> {
    let mut copy = conn.copy_in_raw(COPY_STATEMENT).await?;
    let mut chunk = String::with_capacity(chunk_bytes + 512);
    for row in rows {
        chunk.push_str(&copy_line(batch_id, row));
        if chunk.len() >= chunk_bytes
            && let Err(err) = copy.send(std::mem::take(&mut chunk).into_bytes()).await
        {
            let _ = copy.abort("could not send the staged rows").await;
            return Err(err);
        }
    }
    if !chunk.is_empty()
        && let Err(err) = copy.send(chunk.into_bytes()).await
    {
        let _ = copy.abort("could not send the staged rows").await;
        return Err(err);
    }
    copy.finish().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;
    use rust_decimal::Decimal;

    use super::*;
    use crate::ingest::rows::Os;

    fn fact() -> DeliveryFact {
        DeliveryFact {
            platform_code: "meta".to_owned(),
            ad_external_id: "ad-1".to_owned(),
            campaign_external_id: "camp-1".to_owned(),
            reporting_date: NaiveDate::from_ymd_opt(2026, 12, 12).unwrap(),
            reporting_hour: 9,
            hourly_unavailable: false,
            os: Some(Os::Ios),
            spend_original: "1523000".parse().unwrap(),
            original_currency: "VND".to_owned(),
            fx_rate_applied: "25400".parse().unwrap(),
            fx_provisional: true,
            spend_usd: "59.9606".parse().unwrap(),
            impressions: 1000,
            link_clicks: 20,
            all_clicks: 30,
            click_through_installs: Some(2),
            view_through_installs: None,
            hook_views: Some(0),
            video_plays: None,
        }
    }

    fn line_of(fact: &DeliveryFact, app_id: Option<Uuid>) -> Vec<String> {
        let row = StagedRow {
            fact,
            ad_id: Uuid::from_u128(1),
            campaign_id: Uuid::from_u128(2),
            app_id,
        };
        let line = copy_line(Uuid::from_u128(9), &row);
        assert!(line.ends_with('\n'));
        line.trim_end_matches('\n').split('\t').map(str::to_owned).collect()
    }

    #[test]
    fn a_row_becomes_one_tab_separated_line_in_column_order() {
        let fields = line_of(&fact(), Some(Uuid::from_u128(3)));
        assert_eq!(
            fields,
            vec![
                "00000000-0000-0000-0000-000000000009",
                "2026-12-12",
                "9",
                "00000000-0000-0000-0000-000000000001",
                "00000000-0000-0000-0000-000000000002",
                "00000000-0000-0000-0000-000000000003",
                "ios",
                "meta",
                "1523000",
                "VND",
                "25400",
                "t",
                "59.9606",
                "f",
                "1000",
                "20",
                "30",
                "2",
                "\\N",
                "0",
                "\\N",
            ]
        );
    }

    #[test]
    fn missing_values_are_null_and_zero_is_zero() {
        let mut row = fact();
        row.os = None;
        row.hook_views = Some(0);
        row.spend_usd = Decimal::ZERO;
        let fields = line_of(&row, None);
        assert_eq!(fields[5], "\\N", "no app");
        assert_eq!(fields[6], "\\N", "no os");
        assert_eq!(fields[12], "0");
        assert_eq!(fields[19], "0", "a Zero count is not a Pending one");
    }

    #[test]
    fn text_values_cannot_break_the_line() {
        let mut out = String::new();
        push_text(&mut out, "a\tb\nc\r\\d");
        assert_eq!(out, "a\\tb\\nc\\r\\\\d");
    }

    #[test]
    fn the_copy_statement_names_every_staging_column_once() {
        let columns = COPY_STATEMENT
            .split_once('(')
            .and_then(|(_, rest)| rest.split_once(')'))
            .map(|(columns, _)| columns.split(',').map(str::trim).collect::<Vec<_>>())
            .unwrap();
        assert_eq!(columns.len(), 21);
        let unique: std::collections::BTreeSet<_> = columns.iter().collect();
        assert_eq!(unique.len(), 21);
    }
}
