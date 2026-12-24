use chrono::NaiveDate;
use sqlx::PgConnection;
use sqlx::types::Uuid;

use crate::ingest::time::ReportingSlot;

const TIKTOK: &str = "tiktok";

// The TikTok puller puts what a Campaign spent beyond its ads on the ad `unallocated:<campaign id>`, and only sends the
// row while there is a difference (apps/workers/src/pullers/tiktok/unallocated.ts).
const UNALLOCATED_AD_PREFIX: &str = "unallocated:";

// Spend in USD is the Spend divided by the FX Rate, at this scale, as the normalizer does it (ingest/finalize.rs).
const SPEND_USD_SCALE: i32 = 4;

// Stages a zero for every stored unallocated row of `slots` that the batch no longer carries, and returns the Reporting
// Hour of each. TikTok gave that delivery to the ads meanwhile, so keeping the stored row would count it twice.
pub(super) async fn stage_settled(
    conn: &mut PgConnection,
    batch_id: Uuid,
    platform: &str,
    ad_account_id: Uuid,
    slots: &[ReportingSlot],
) -> Result<Vec<ReportingSlot>, sqlx::Error> {
    if platform != TIKTOK || slots.is_empty() {
        return Ok(Vec::new());
    }
    let dates: Vec<NaiveDate> = slots.iter().map(|slot| slot.date).collect();
    let hours: Vec<i16> = slots.iter().map(|slot| i16::from(slot.hour)).collect();
    let staged: Vec<(NaiveDate, i16)> = sqlx::query_as(
        "INSERT INTO stg_fact_delivery_hourly (batch_id, reporting_date, reporting_hour, ad_id, campaign_id, app_id, \
           os, platform_code, spend_original, original_currency, fx_rate_applied, fx_provisional, spend_usd, \
           hourly_unavailable, impressions, link_clicks, all_clicks, click_through_installs, view_through_installs, \
           hook_views, video_plays) \
         SELECT $1, f.reporting_date, f.reporting_hour, f.ad_id, f.campaign_id, f.app_id, f.os, f.platform_code, 0, \
                f.original_currency, f.fx_rate_applied, f.fx_provisional, 0, f.hourly_unavailable, 0, 0, 0, \
                f.click_through_installs, f.view_through_installs, f.hook_views * 0, f.video_plays * 0 \
         FROM campaigns c \
         JOIN ads a ON a.campaign_id = c.id AND a.external_id = $5 || c.external_id \
         JOIN unnest($3::date[], $4::smallint[]) AS x(d, h) ON true \
         JOIN fact_delivery_hourly f ON f.reporting_date = x.d AND f.reporting_hour = x.h AND f.ad_id = a.id \
         WHERE c.ad_account_id = $2 \
           AND (f.spend_original <> 0 OR f.impressions <> 0 OR f.link_clicks <> 0 OR f.all_clicks <> 0 \
                OR f.hook_views <> 0 OR f.video_plays <> 0) \
           AND NOT EXISTS (SELECT 1 FROM stg_fact_delivery_hourly s WHERE s.batch_id = $1 \
                AND s.reporting_date = f.reporting_date AND s.reporting_hour = f.reporting_hour AND s.ad_id = f.ad_id) \
         RETURNING reporting_date, reporting_hour",
    )
    .bind(batch_id)
    .bind(ad_account_id)
    .bind(&dates)
    .bind(&hours)
    .bind(UNALLOCATED_AD_PREFIX)
    .fetch_all(&mut *conn)
    .await?;
    Ok(staged
        .into_iter()
        .filter_map(|(date, hour)| u8::try_from(hour).ok().map(|hour| ReportingSlot { date, hour }))
        .collect())
}

// Takes the stored delivery of the ads the batch no longer carries off the staged unallocated row of their Campaign and
// Reporting Hour. TikTok stops listing some ads while the Campaign keeps their Spend, so the puller counts it as
// unallocated although the rows of those ads are still stored: without this it would be counted twice.
// The staging table has no usable statistics, so the query fixes the order itself: the few unallocated rows are picked
// first and updated by their row id. Left to the planner, every staged row was compared with every one of them.
pub(super) async fn subtract_unlisted_ads(
    conn: &mut PgConnection,
    batch_id: Uuid,
    platform: &str,
) -> Result<(), sqlx::Error> {
    if platform != TIKTOK {
        return Ok(());
    }
    sqlx::query(
        "WITH unallocated AS MATERIALIZED ( \
           SELECT s.ctid AS row_id, s.reporting_date, s.reporting_hour, s.ad_id, s.campaign_id, \
                  s.original_currency \
           FROM stg_fact_delivery_hourly s \
           JOIN ads rest ON rest.id = s.ad_id AND starts_with(rest.external_id, $2) \
           WHERE s.batch_id = $1 \
         ), \
         unlisted AS ( \
           SELECT s.row_id, sum(f.spend_original) AS spend_original, sum(f.impressions) AS impressions, \
                  sum(f.link_clicks) AS link_clicks, sum(f.all_clicks) AS all_clicks, coalesce(sum(f.hook_views), 0) AS hook_views, \
                  coalesce(sum(f.video_plays), 0) AS video_plays \
           FROM unallocated s \
           JOIN ads a ON a.campaign_id = s.campaign_id AND a.id <> s.ad_id \
           JOIN fact_delivery_hourly f ON f.reporting_date = s.reporting_date \
            AND f.reporting_hour = s.reporting_hour AND f.ad_id = a.id AND f.original_currency = s.original_currency \
           WHERE NOT EXISTS (SELECT 1 FROM stg_fact_delivery_hourly o WHERE o.batch_id = $1 \
                  AND o.reporting_date = f.reporting_date AND o.reporting_hour = f.reporting_hour \
                  AND o.ad_id = f.ad_id) \
           GROUP BY s.row_id \
         ) \
         UPDATE stg_fact_delivery_hourly s SET \
           spend_original = greatest(s.spend_original - u.spend_original, 0), \
           spend_usd = CASE WHEN u.spend_original = 0 THEN s.spend_usd \
             ELSE round(greatest(s.spend_original - u.spend_original, 0) / s.fx_rate_applied, $3) END, \
           impressions = greatest(s.impressions - u.impressions, 0), \
           link_clicks = greatest(s.link_clicks - u.link_clicks, 0), \
           all_clicks = greatest(s.all_clicks - u.all_clicks, 0), \
           hook_views = greatest(s.hook_views - u.hook_views, s.hook_views * 0), \
           video_plays = greatest(s.video_plays - u.video_plays, s.video_plays * 0) \
         FROM unlisted u \
         WHERE s.batch_id = $1 AND s.ctid = u.row_id",
    )
    .bind(batch_id)
    .bind(UNALLOCATED_AD_PREFIX)
    .bind(SPEND_USD_SCALE)
    .execute(&mut *conn)
    .await?;
    Ok(())
}
