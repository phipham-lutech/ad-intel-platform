// Reporting Hours a batch repeats. Most pulls of a settled hour return the numbers the store already holds, and judging
// such an hour again reads seven days of facts only to reach the same answer, so those hours leave the batch early.

use std::collections::HashSet;

use chrono::{DateTime, Duration, NaiveDate, Utc};
use sqlx::PgConnection;
use sqlx::types::Uuid;

use super::watermark::{KIND, Stamp, slot_arrays};
use crate::anomaly::hour_complete;
use crate::ingest::time::ReportingSlot;

// An hour that never changes is still judged once a day, because later revisions of the days before it move its
// baseline.
const REJUDGE_AFTER_HOURS: i64 = 24;

// The slots of `slots` with nothing to write and nothing to judge: every staged row equals the stored one, and the
// anomaly rules found the hour clean after it had ended, less than a day ago.
pub(super) async fn unchanged_slots(
    conn: &mut PgConnection,
    batch_id: Uuid,
    stamp: &Stamp<'_>,
    slots: &[ReportingSlot],
) -> Result<HashSet<ReportingSlot>, sqlx::Error> {
    // Day totals sit on hour 0 and are never judged.
    if stamp.hourly_unavailable {
        return Ok(HashSet::new());
    }
    let mut same = judged_clean(conn, stamp, slots).await?;
    if !same.is_empty() {
        for slot in changed(conn, batch_id).await? {
            same.remove(&slot);
        }
    }
    Ok(same)
}

async fn judged_clean(
    conn: &mut PgConnection,
    stamp: &Stamp<'_>,
    slots: &[ReportingSlot],
) -> Result<HashSet<ReportingSlot>, sqlx::Error> {
    let (dates, hours) = slot_arrays(slots);
    let rows: Vec<(NaiveDate, i16, DateTime<Utc>)> = sqlx::query_as(
        "SELECT m.reporting_date, m.reporting_hour, m.suspect_checked_at FROM ingestion_watermarks m \
         JOIN unnest($3::date[], $4::smallint[]) AS s(d, h) ON s.d = m.reporting_date AND s.h = m.reporting_hour \
         WHERE m.source = $1 AND m.account_ref = $2 AND m.kind = $5 AND m.status = 'ok' \
           AND NOT m.suspect AND NOT m.hourly_unavailable AND m.suspect_checked_at > $6 \
           AND NOT EXISTS (SELECT 1 FROM anomaly_holds o \
             WHERE o.source = m.source AND o.ad_account_id = $7 AND o.reporting_date = m.reporting_date \
               AND o.reporting_hour = m.reporting_hour AND o.kind = m.kind AND o.status = 'open')",
    )
    .bind(stamp.source)
    .bind(stamp.ad_account_id.to_string())
    .bind(&dates)
    .bind(&hours)
    .bind(KIND)
    .bind(stamp.fetched_at - Duration::hours(REJUDGE_AFTER_HOURS))
    .bind(stamp.ad_account_id)
    .fetch_all(&mut *conn)
    .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(date, hour, checked_at)| {
            let slot = ReportingSlot {
                date,
                hour: u8::try_from(hour).ok()?,
            };
            hour_complete(slot, checked_at.fixed_offset()).then_some(slot)
        })
        .collect())
}

// The slots with a staged row the store does not hold, or holds with another value. The columns are those the upsert
// compares.
async fn changed(conn: &mut PgConnection, batch_id: Uuid) -> Result<Vec<ReportingSlot>, sqlx::Error> {
    let rows: Vec<(NaiveDate, i16)> = sqlx::query_as(
        "SELECT DISTINCT s.reporting_date, s.reporting_hour FROM stg_fact_delivery_hourly s \
         LEFT JOIN fact_delivery_hourly f \
           ON f.reporting_date = s.reporting_date AND f.reporting_hour = s.reporting_hour AND f.ad_id = s.ad_id \
         WHERE s.batch_id = $1 AND (f.ad_id IS NULL OR \
           (f.campaign_id, f.app_id, f.os, f.platform_code, f.spend_original, f.original_currency, \
            f.fx_rate_applied, f.fx_provisional, f.spend_usd, f.hourly_unavailable, f.impressions, f.link_clicks, \
            f.all_clicks, f.click_through_installs, f.view_through_installs, f.hook_views, f.video_plays) \
           IS DISTINCT FROM \
           (s.campaign_id, s.app_id, s.os, s.platform_code, s.spend_original, s.original_currency, \
            s.fx_rate_applied, s.fx_provisional, s.spend_usd, s.hourly_unavailable, s.impressions, s.link_clicks, \
            s.all_clicks, s.click_through_installs, s.view_through_installs, s.hook_views, s.video_plays))",
    )
    .bind(batch_id)
    .fetch_all(&mut *conn)
    .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(date, hour)| u8::try_from(hour).ok().map(|hour| ReportingSlot { date, hour }))
        .collect())
}
