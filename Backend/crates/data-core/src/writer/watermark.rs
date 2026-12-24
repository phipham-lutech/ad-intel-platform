use std::collections::HashSet;

use chrono::{DateTime, FixedOffset, NaiveDate};
use sqlx::PgConnection;
use sqlx::types::Uuid;

use crate::ingest::time::ReportingSlot;

pub(super) const KIND: &str = "delivery";

pub(super) fn slot_arrays(slots: &[ReportingSlot]) -> (Vec<NaiveDate>, Vec<i16>) {
    slots.iter().map(|slot| (slot.date, i16::from(slot.hour))).unzip()
}

// What a batch says about itself when it asks to be written.
pub(super) struct Stamp<'a> {
    pub source: &'a str,
    pub ad_account_id: Uuid,
    pub fetched_at: DateTime<FixedOffset>,
    pub sha256: &'a str,
    pub r2_key: &'a str,
    pub fx_provisional: bool,
    pub hourly_unavailable: bool,
}

// Slots the batch must leave alone: the store already holds data fetched later than this batch (an old message that was
// delivered again, or one that overtook a newer one), or, for a day-level backfill, hourly data that is finer than it.
pub(super) async fn skipped_slots(
    conn: &mut PgConnection,
    stamp: &Stamp<'_>,
    slots: &[ReportingSlot],
) -> Result<HashSet<ReportingSlot>, sqlx::Error> {
    let (dates, hours) = slot_arrays(slots);
    let rows: Vec<(NaiveDate, i16)> = sqlx::query_as(
        "SELECT m.reporting_date, m.reporting_hour FROM ingestion_watermarks m \
         JOIN unnest($4::date[], $5::smallint[]) AS s(d, h) ON s.d = m.reporting_date AND s.h = m.reporting_hour \
         WHERE m.source = $1 AND m.account_ref = $2 AND m.kind = $6 \
           AND (m.last_synced_at > $3 OR ($7 AND m.status = 'ok' AND NOT m.hourly_unavailable))",
    )
    .bind(stamp.source)
    .bind(stamp.ad_account_id.to_string())
    .bind(stamp.fetched_at)
    .bind(&dates)
    .bind(&hours)
    .bind(KIND)
    .bind(stamp.hourly_unavailable)
    .fetch_all(&mut *conn)
    .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(date, hour)| u8::try_from(hour).ok().map(|hour| ReportingSlot { date, hour }))
        .collect())
}

// Watermark ok for every slot that was written and anomaly_hold for every slot that was held. Both keep the digest and
// the R2 key of the payload, so a held batch can be read again when it is released.
pub(super) async fn upsert(
    conn: &mut PgConnection,
    stamp: &Stamp<'_>,
    slots: &[ReportingSlot],
    held: &HashSet<ReportingSlot>,
) -> Result<(), sqlx::Error> {
    if slots.is_empty() {
        return Ok(());
    }
    let (dates, hours) = slot_arrays(slots);
    let holds: Vec<bool> = slots.iter().map(|slot| held.contains(slot)).collect();
    sqlx::query(
        "INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind, status, \
           payload_sha256, r2_key, fx_provisional, hourly_unavailable, last_synced_at) \
         SELECT $1, $2, s.d, s.h, $6, CASE WHEN s.held THEN 'anomaly_hold' ELSE 'ok' END, $7, $8, $9, $10, $11 \
         FROM unnest($3::date[], $4::smallint[], $5::boolean[]) AS s(d, h, held) \
         ON CONFLICT (source, account_ref, reporting_date, reporting_hour, kind) DO UPDATE SET \
           status = EXCLUDED.status, payload_sha256 = EXCLUDED.payload_sha256, r2_key = EXCLUDED.r2_key, \
           fx_provisional = EXCLUDED.fx_provisional, hourly_unavailable = EXCLUDED.hourly_unavailable, \
           last_synced_at = EXCLUDED.last_synced_at",
    )
    .bind(stamp.source)
    .bind(stamp.ad_account_id)
    .bind(&dates)
    .bind(&hours)
    .bind(&holds)
    .bind(KIND)
    .bind(stamp.sha256)
    .bind(stamp.r2_key)
    .bind(stamp.fx_provisional)
    .bind(stamp.hourly_unavailable)
    .bind(stamp.fetched_at)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

// Marks the slots the anomaly rules fired on (suspect) and clears the mark on the slots this batch wrote without a
// finding. The hour itself was written already: the mark only asks for a later re-pull and a reconciliation. Every
// assessed slot gets suspect_checked_at, a clean one too: the time says when the rules last looked at the hour.
pub(super) async fn mark_suspect(
    conn: &mut PgConnection,
    stamp: &Stamp<'_>,
    suspicious: &[ReportingSlot],
    clean: &[ReportingSlot],
) -> Result<(), sqlx::Error> {
    for (slots, value) in [(suspicious, true), (clean, false)] {
        if slots.is_empty() {
            continue;
        }
        let (dates, hours) = slot_arrays(slots);
        sqlx::query(
            "UPDATE ingestion_watermarks m SET suspect = $6, suspect_checked_at = $7 \
             FROM unnest($3::date[], $4::smallint[]) AS s(d, h) \
             WHERE m.source = $1 AND m.account_ref = $2 AND m.kind = $5 \
               AND m.reporting_date = s.d AND m.reporting_hour = s.h",
        )
        .bind(stamp.source)
        .bind(stamp.ad_account_id.to_string())
        .bind(&dates)
        .bind(&hours)
        .bind(KIND)
        .bind(value)
        .bind(stamp.fetched_at)
        .execute(&mut *conn)
        .await?;
    }
    Ok(())
}
