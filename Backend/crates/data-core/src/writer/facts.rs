use chrono::NaiveDate;
use rust_decimal::Decimal;
use sqlx::PgConnection;
use sqlx::types::Uuid;

use crate::ingest::time::ReportingSlot;

// The Spend of one Reporting Date of an Ad Account, before and after the platform adjusted rows that were stored.
#[derive(Debug, Clone, PartialEq)]
pub struct RevisionDraft {
    pub reporting_date: NaiveDate,
    pub old_spend_usd: Decimal,
    pub new_spend_usd: Decimal,
    pub app_ids: Vec<Uuid>,
}

// Drops the rows of the given Reporting Hours from the batch: they will not be written.
pub(super) async fn unstage_slots(
    conn: &mut PgConnection,
    batch_id: Uuid,
    slots: &[ReportingSlot],
) -> Result<(), sqlx::Error> {
    if slots.is_empty() {
        return Ok(());
    }
    let dates: Vec<NaiveDate> = slots.iter().map(|slot| slot.date).collect();
    let hours: Vec<i16> = slots.iter().map(|slot| i16::from(slot.hour)).collect();
    sqlx::query(
        "DELETE FROM stg_fact_delivery_hourly s USING unnest($2::date[], $3::smallint[]) AS x(d, h) \
         WHERE s.batch_id = $1 AND s.reporting_date = x.d AND s.reporting_hour = x.h",
    )
    .bind(batch_id)
    .bind(&dates)
    .bind(&hours)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

// Reads, before the upsert, which stored rows the platform adjusted: same ad and Reporting Hour, another Spend in the
// Original Currency. A row the store did not have is new data and a row that only took a new FX Rate is not an
// adjustment of the platform, so neither counts. `old` is the stored Spend of the whole day and `new` is that Spend
// moved by the adjusted rows alone.
pub(super) async fn revisions_before(
    conn: &mut PgConnection,
    batch_id: Uuid,
    ad_account_id: Uuid,
    from: NaiveDate,
    until: NaiveDate,
) -> Result<Vec<RevisionDraft>, sqlx::Error> {
    let rows: Vec<(NaiveDate, Decimal, Decimal, Vec<Uuid>)> = sqlx::query_as(
        "WITH changed AS ( \
           SELECT s.reporting_date, s.app_id, s.spend_usd - f.spend_usd AS delta \
           FROM stg_fact_delivery_hourly s \
           JOIN fact_delivery_hourly f \
             ON f.reporting_date = s.reporting_date AND f.reporting_hour = s.reporting_hour AND f.ad_id = s.ad_id \
           WHERE s.batch_id = $1 AND s.reporting_date >= $2 AND s.reporting_date < $3 \
             AND (f.spend_original, f.original_currency) IS DISTINCT FROM (s.spend_original, s.original_currency) \
         ), per_day AS ( \
           SELECT reporting_date, sum(delta) AS delta, \
                  array_agg(DISTINCT app_id) FILTER (WHERE app_id IS NOT NULL) AS app_ids \
           FROM changed GROUP BY reporting_date HAVING sum(delta) <> 0 \
         ) \
         SELECT p.reporting_date, \
                (SELECT coalesce(sum(f.spend_usd), 0) FROM fact_delivery_hourly f \
                 JOIN campaigns c ON c.id = f.campaign_id \
                 WHERE c.ad_account_id = $4 AND f.reporting_date = p.reporting_date), \
                p.delta, coalesce(p.app_ids, '{}'::uuid[]) \
         FROM per_day p ORDER BY p.reporting_date",
    )
    .bind(batch_id)
    .bind(from)
    .bind(until)
    .bind(ad_account_id)
    .fetch_all(&mut *conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(reporting_date, old_total, delta, app_ids)| RevisionDraft {
            reporting_date,
            old_spend_usd: old_total,
            new_spend_usd: old_total + delta,
            app_ids,
        })
        .collect())
}

// How many staged rows have no stored row yet. Read before the upsert, while the Ad Account lock keeps other writers
// away from these ads, because a partitioned table cannot tell an inserted row from an updated one in RETURNING.
pub(super) async fn count_new(conn: &mut PgConnection, batch_id: Uuid) -> Result<u64, sqlx::Error> {
    let count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM stg_fact_delivery_hourly s WHERE s.batch_id = $1 AND NOT EXISTS ( \
           SELECT 1 FROM fact_delivery_hourly f \
           WHERE f.reporting_date = s.reporting_date AND f.reporting_hour = s.reporting_hour AND f.ad_id = s.ad_id)",
    )
    .bind(batch_id)
    .fetch_one(&mut *conn)
    .await?;
    Ok(u64::try_from(count).unwrap_or_default())
}

// INSERT ... ON CONFLICT DO UPDATE ... WHERE IS DISTINCT FROM (spec 9.3): a row that already holds the very same values
// is neither rewritten nor counted, so a payload that repeats itself costs reads only and leaves no dead tuples behind.
// Returns the number of rows that were inserted or updated.
pub(super) async fn upsert(conn: &mut PgConnection, batch_id: Uuid) -> Result<u64, sqlx::Error> {
    let written: i64 = sqlx::query_scalar(
        "WITH written AS ( \
           INSERT INTO fact_delivery_hourly AS f (reporting_date, reporting_hour, ad_id, campaign_id, app_id, os, \
             platform_code, spend_original, original_currency, fx_rate_applied, fx_provisional, spend_usd, \
             hourly_unavailable, impressions, link_clicks, all_clicks, click_through_installs, view_through_installs, \
             hook_views, video_plays) \
           SELECT reporting_date, reporting_hour, ad_id, campaign_id, app_id, os, platform_code, spend_original, \
                  original_currency, fx_rate_applied, fx_provisional, spend_usd, hourly_unavailable, impressions, \
                  link_clicks, all_clicks, click_through_installs, view_through_installs, hook_views, video_plays \
           FROM stg_fact_delivery_hourly WHERE batch_id = $1 ORDER BY reporting_date, reporting_hour, ad_id \
           ON CONFLICT (reporting_date, reporting_hour, ad_id) DO UPDATE SET \
             campaign_id = EXCLUDED.campaign_id, app_id = EXCLUDED.app_id, os = EXCLUDED.os, \
             platform_code = EXCLUDED.platform_code, spend_original = EXCLUDED.spend_original, \
             original_currency = EXCLUDED.original_currency, fx_rate_applied = EXCLUDED.fx_rate_applied, \
             fx_provisional = EXCLUDED.fx_provisional, spend_usd = EXCLUDED.spend_usd, \
             hourly_unavailable = EXCLUDED.hourly_unavailable, impressions = EXCLUDED.impressions, \
             link_clicks = EXCLUDED.link_clicks, all_clicks = EXCLUDED.all_clicks, \
             click_through_installs = EXCLUDED.click_through_installs, \
             view_through_installs = EXCLUDED.view_through_installs, hook_views = EXCLUDED.hook_views, \
             video_plays = EXCLUDED.video_plays, observed_at = now() \
           WHERE (f.campaign_id, f.app_id, f.os, f.platform_code, f.spend_original, f.original_currency, \
                  f.fx_rate_applied, f.fx_provisional, f.spend_usd, f.hourly_unavailable, f.impressions, \
                  f.link_clicks, f.all_clicks, f.click_through_installs, f.view_through_installs, f.hook_views, \
                  f.video_plays) \
             IS DISTINCT FROM \
                 (EXCLUDED.campaign_id, EXCLUDED.app_id, EXCLUDED.os, EXCLUDED.platform_code, EXCLUDED.spend_original, \
                  EXCLUDED.original_currency, EXCLUDED.fx_rate_applied, EXCLUDED.fx_provisional, EXCLUDED.spend_usd, \
                  EXCLUDED.hourly_unavailable, EXCLUDED.impressions, EXCLUDED.link_clicks, EXCLUDED.all_clicks, \
                  EXCLUDED.click_through_installs, EXCLUDED.view_through_installs, EXCLUDED.hook_views, \
                  EXCLUDED.video_plays) \
           RETURNING 1 \
         ) \
         SELECT count(*) FROM written",
    )
    .bind(batch_id)
    .fetch_one(&mut *conn)
    .await?;
    Ok(u64::try_from(written).unwrap_or_default())
}

pub(super) async fn record_revision(
    conn: &mut PgConnection,
    ad_account_id: Uuid,
    draft: &RevisionDraft,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO spend_revisions (reporting_date, ad_account_id, old_spend_usd, new_spend_usd) \
         VALUES ($1, $2, $3, $4)",
    )
    .bind(draft.reporting_date)
    .bind(ad_account_id)
    .bind(draft.old_spend_usd)
    .bind(draft.new_spend_usd)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

pub(super) async fn clear_staging(conn: &mut PgConnection, batch_id: Uuid) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM stg_fact_delivery_hourly WHERE batch_id = $1")
        .bind(batch_id)
        .execute(&mut *conn)
        .await?;
    Ok(())
}
