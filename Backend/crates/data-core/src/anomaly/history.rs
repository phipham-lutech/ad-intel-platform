use std::collections::{BTreeSet, HashMap};

use chrono::NaiveDate;
use rust_decimal::Decimal;
use sqlx::PgConnection;
use sqlx::types::Uuid;

use super::rules::{DayTotals, HourTotals};
use crate::ingest::time::ReportingSlot;

// Reporting Date, Reporting Hour, Spend in USD, Link Clicks, Installs (None when the platform reports none).
type TotalsRow = (NaiveDate, i16, Decimal, i64, Option<i64>);

fn slot_arrays(slots: &[ReportingSlot]) -> (Vec<NaiveDate>, Vec<i16>) {
    slots.iter().map(|slot| (slot.date, i16::from(slot.hour))).unzip()
}

// For each slot, the same Reporting Hour on the `history_days` days before its date, for every day whose delivery
// watermark of this Ad Account is ok. A day without an ok watermark (never synced, held, day-level backfill) is left
// out instead of counting as zero Spend, so a gap or a held spike never drags the average.
pub async fn load_history(
    conn: &mut PgConnection,
    source: &str,
    ad_account_id: Uuid,
    slots: &[ReportingSlot],
    history_days: u32,
) -> Result<HashMap<ReportingSlot, Vec<DayTotals>>, sqlx::Error> {
    let mut history: HashMap<ReportingSlot, Vec<DayTotals>> = HashMap::new();
    let (Some(first), Some(last)) = (
        slots.iter().map(|slot| slot.date).min(),
        slots.iter().map(|slot| slot.date).max(),
    ) else {
        return Ok(history);
    };
    let days = i64::from(history_days);
    let (dates, hours) = slot_arrays(slots);
    let distinct_hours: Vec<i16> = slots
        .iter()
        .map(|slot| i16::from(slot.hour))
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let rows: Vec<TotalsRow> = sqlx::query_as(
        "WITH slot AS (SELECT d, h FROM unnest($1::date[], $2::smallint[]) AS s(d, h)), \
         synced AS ( \
           SELECT s.d AS slot_date, s.h AS slot_hour, (s.d - g)::date AS hist_date \
           FROM slot s CROSS JOIN generate_series(1, $3::int) AS g \
           JOIN ingestion_watermarks m \
             ON m.source = $4 AND m.account_ref = $5 AND m.kind = 'delivery' AND m.status = 'ok' \
            AND NOT m.hourly_unavailable AND m.reporting_date = (s.d - g)::date AND m.reporting_hour = s.h \
         ), \
         agg AS ( \
           SELECT f.reporting_date, f.reporting_hour, sum(f.spend_usd) AS spend, \
                  sum(f.link_clicks)::bigint AS clicks, \
                  sum(coalesce(f.click_through_installs, 0) + coalesce(f.view_through_installs, 0))::bigint \
                    AS installs, \
                  bool_or(f.click_through_installs IS NOT NULL OR f.view_through_installs IS NOT NULL) AS has_installs \
           FROM fact_delivery_hourly f \
           JOIN campaigns c ON c.id = f.campaign_id \
           WHERE c.ad_account_id = $6 AND f.reporting_date BETWEEN $7 AND $8 \
             AND f.reporting_hour = ANY($9::smallint[]) \
           GROUP BY f.reporting_date, f.reporting_hour \
         ) \
         SELECT synced.slot_date, synced.slot_hour, coalesce(agg.spend, 0), coalesce(agg.clicks, 0)::bigint, \
                CASE WHEN agg.has_installs THEN agg.installs END \
         FROM synced LEFT JOIN agg ON agg.reporting_date = synced.hist_date AND agg.reporting_hour = synced.slot_hour",
    )
    .bind(&dates)
    .bind(&hours)
    .bind(i32::try_from(days).unwrap_or(i32::MAX))
    .bind(source)
    .bind(ad_account_id.to_string())
    .bind(ad_account_id)
    .bind(first - chrono::Duration::days(days))
    .bind(last - chrono::Duration::days(1))
    .bind(&distinct_hours)
    .fetch_all(&mut *conn)
    .await?;
    for (date, hour, spend_usd, link_clicks, installs) in rows {
        let Ok(hour) = u8::try_from(hour) else { continue };
        history
            .entry(ReportingSlot { date, hour })
            .or_default()
            .push(DayTotals {
                spend_usd,
                link_clicks,
                installs,
            });
    }
    Ok(history)
}

// What each Reporting Hour of the batch holds once the staged rows replace the stored ones: the staged rows plus the
// rows of the same Ad Account and hour that the batch does not carry (an earlier page of the same pull). The check
// judges this total, so a payload split into pages is never compared page by page.
// The replaced rows are looked up in the staging table, not in the CTE, because only the table has an index.
pub async fn load_applied_totals(
    conn: &mut PgConnection,
    batch_id: Uuid,
    ad_account_id: Uuid,
) -> Result<HashMap<ReportingSlot, HourTotals>, sqlx::Error> {
    let rows: Vec<TotalsRow> = sqlx::query_as(
        "WITH batch AS ( \
           SELECT reporting_date, reporting_hour, ad_id, spend_usd, link_clicks, \
                  click_through_installs AS ct, view_through_installs AS vt \
           FROM stg_fact_delivery_hourly WHERE batch_id = $1 \
         ), \
         slots AS (SELECT DISTINCT reporting_date, reporting_hour FROM batch), \
         kept AS ( \
           SELECT f.reporting_date, f.reporting_hour, f.ad_id, f.spend_usd, f.link_clicks, \
                  f.click_through_installs AS ct, f.view_through_installs AS vt \
           FROM fact_delivery_hourly f \
           JOIN slots s ON s.reporting_date = f.reporting_date AND s.reporting_hour = f.reporting_hour \
           JOIN campaigns c ON c.id = f.campaign_id \
           WHERE c.ad_account_id = $2 \
             AND NOT EXISTS ( \
               SELECT 1 FROM stg_fact_delivery_hourly b \
               WHERE b.batch_id = $1 AND b.ad_id = f.ad_id \
                 AND b.reporting_date = f.reporting_date AND b.reporting_hour = f.reporting_hour) \
         ), \
         merged AS ( \
           SELECT reporting_date, reporting_hour, spend_usd, link_clicks, ct, vt FROM batch \
           UNION ALL \
           SELECT reporting_date, reporting_hour, spend_usd, link_clicks, ct, vt FROM kept \
         ) \
         SELECT reporting_date, reporting_hour, sum(spend_usd), sum(link_clicks)::bigint, \
                CASE WHEN bool_or(ct IS NOT NULL OR vt IS NOT NULL) \
                     THEN sum(coalesce(ct, 0) + coalesce(vt, 0))::bigint END \
         FROM merged GROUP BY reporting_date, reporting_hour",
    )
    .bind(batch_id)
    .bind(ad_account_id)
    .fetch_all(&mut *conn)
    .await?;
    let mut totals = HashMap::new();
    for (date, hour, spend_usd, link_clicks, installs) in rows {
        let Ok(hour) = u8::try_from(hour) else { continue };
        totals.insert(
            ReportingSlot { date, hour },
            HourTotals {
                spend_usd,
                link_clicks,
                installs,
            },
        );
    }
    Ok(totals)
}
