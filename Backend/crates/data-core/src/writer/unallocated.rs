use chrono::NaiveDate;
use sqlx::PgConnection;
use sqlx::types::Uuid;

use crate::ingest::time::ReportingSlot;

const TIKTOK: &str = "tiktok";

// The TikTok puller puts what a Campaign spent beyond its ads on the ad `unallocated:<campaign id>`, and only sends the
// row while there is a difference (apps/workers/src/pullers/tiktok/unallocated.ts).
const UNALLOCATED_AD_PREFIX: &str = "unallocated:";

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
