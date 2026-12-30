// Recomputes the rollup rows of the dirty keys from fact_delivery_hourly. Each statement aggregates the facts of its
// keys, inserts or updates the rows whose values differ, and deletes the rows of those keys that no fact feeds any
// more, so a Campaign that left an App takes its Spend out of that App's rows. A row that already holds the recomputed
// values is not touched, which keeps `updated_at` meaningful and a repeated pass free of writes.
//
// The date bounds in the daily statements are scalar sub-selects over the dirty keys: Postgres then prunes the monthly
// fact partitions and reads the primary key by Reporting Date instead of scanning the table.

use std::collections::BTreeSet;

use sqlx::PgConnection;
use sqlx::types::Uuid;

use super::dirty::{self, DirtyKeys};
use super::report::{Applied, RowChanges};

// One row per Reporting Hour, App, OS and Ad Platform. A fact row without an OS takes the OS of its App; a fact row
// without an App (an Unmapped Campaign) is not part of this table (spec 7.5b), and no dirty key names it.
//
// The facts of a key are read in two halves, without and with an OS, because the index that starts with the App has
// the OS as its second column: each half is an exact range of it. Without a condition on the OS, Postgres reads every
// fact row of the dates and throws away the Apps nobody asked for.
const APP_HOURLY: &str = "\
WITH per_currency AS ( \
  SELECT k.reporting_date, k.reporting_hour, k.app_id, coalesce(f.os, a.os) AS os, f.platform_code, \
         f.original_currency, sum(f.spend_usd) AS spend_usd, sum(f.spend_original) AS spend_original, \
         bool_or(f.fx_provisional) AS fx_provisional, sum(f.impressions) AS impressions, \
         sum(f.link_clicks) AS link_clicks \
  FROM rollup_dirty_hours k \
  JOIN apps a ON a.id = k.app_id \
  CROSS JOIN LATERAL ( \
    SELECT x.os, x.platform_code, x.original_currency, x.spend_usd, x.spend_original, x.fx_provisional, \
           x.impressions, x.link_clicks FROM fact_delivery_hourly x \
    WHERE x.app_id = k.app_id AND x.os IS NULL \
      AND x.reporting_date = k.reporting_date AND x.reporting_hour = k.reporting_hour \
    UNION ALL \
    SELECT x.os, x.platform_code, x.original_currency, x.spend_usd, x.spend_original, x.fx_provisional, \
           x.impressions, x.link_clicks FROM fact_delivery_hourly x \
    WHERE x.app_id = k.app_id AND x.os IS NOT NULL \
      AND x.reporting_date = k.reporting_date AND x.reporting_hour = k.reporting_hour \
  ) f \
  GROUP BY k.reporting_date, k.reporting_hour, k.app_id, coalesce(f.os, a.os), f.platform_code, f.original_currency \
), fresh AS ( \
  SELECT reporting_date, reporting_hour, app_id, os, platform_code, sum(spend_usd) AS spend_usd, \
         jsonb_object_agg(original_currency, trim_scale(spend_original)::text) AS spend_original_by_ccy, \
         bool_or(fx_provisional) AS fx_provisional, sum(impressions)::bigint AS impressions, \
         sum(link_clicks)::bigint AS link_clicks \
  FROM per_currency GROUP BY reporting_date, reporting_hour, app_id, os, platform_code \
), upserted AS ( \
  INSERT INTO agg_app_hourly_spend AS t (reporting_date, reporting_hour, app_id, os, platform_code, spend_usd, \
    spend_original_by_ccy, fx_provisional, impressions, link_clicks) \
  SELECT reporting_date, reporting_hour, app_id, os, platform_code, spend_usd, spend_original_by_ccy, \
         fx_provisional, impressions, link_clicks FROM fresh \
  ON CONFLICT (reporting_date, reporting_hour, app_id, os, platform_code) DO UPDATE SET \
    spend_usd = EXCLUDED.spend_usd, spend_original_by_ccy = EXCLUDED.spend_original_by_ccy, \
    fx_provisional = EXCLUDED.fx_provisional, impressions = EXCLUDED.impressions, \
    link_clicks = EXCLUDED.link_clicks, updated_at = now() \
  WHERE (t.spend_usd, t.spend_original_by_ccy, t.fx_provisional, t.impressions, t.link_clicks) \
    IS DISTINCT FROM (EXCLUDED.spend_usd, EXCLUDED.spend_original_by_ccy, EXCLUDED.fx_provisional, \
                      EXCLUDED.impressions, EXCLUDED.link_clicks) \
  RETURNING t.app_id \
), removed AS ( \
  DELETE FROM agg_app_hourly_spend t USING rollup_dirty_hours k \
  WHERE t.reporting_date = k.reporting_date AND t.reporting_hour = k.reporting_hour AND t.app_id = k.app_id \
    AND NOT EXISTS ( \
      SELECT 1 FROM fresh x WHERE x.reporting_date = t.reporting_date AND x.reporting_hour = t.reporting_hour \
        AND x.app_id = t.app_id AND x.os = t.os AND x.platform_code = t.platform_code) \
  RETURNING t.app_id \
) \
SELECT app_id, true FROM upserted UNION ALL SELECT app_id, false FROM removed";

// One row per Campaign and Reporting Date. The App is the one the Campaign has now, and stays NULL for an Unmapped
// Campaign so Data Health can show its Spend. The OS is the one every fact row agrees on, else the OS of the App.
// A count column is NULL only when no fact row reports it, as in the fact table.
const CAMPAIGN_DAILY: &str = "\
WITH fresh AS ( \
  SELECT f.reporting_date, f.campaign_id, c.app_id, \
         coalesce(CASE WHEN count(DISTINCT f.os) = 1 THEN min(f.os) END, a.os) AS os, c.platform_code, \
         sum(f.spend_usd) AS spend_usd, bool_or(f.fx_provisional) AS fx_provisional, \
         sum(f.impressions)::bigint AS impressions, sum(f.link_clicks)::bigint AS link_clicks, \
         sum(f.all_clicks)::bigint AS all_clicks, sum(f.click_through_installs)::bigint AS click_through_installs, \
         sum(f.view_through_installs)::bigint AS view_through_installs, sum(f.hook_views)::bigint AS hook_views, \
         sum(f.video_plays)::bigint AS video_plays \
  FROM rollup_dirty_campaigns k \
  JOIN fact_delivery_hourly f ON f.reporting_date = k.reporting_date AND f.campaign_id = k.campaign_id \
  JOIN campaigns c ON c.id = f.campaign_id \
  LEFT JOIN apps a ON a.id = c.app_id \
  WHERE f.reporting_date BETWEEN (SELECT min(reporting_date) FROM rollup_dirty_campaigns) \
                             AND (SELECT max(reporting_date) FROM rollup_dirty_campaigns) \
  GROUP BY f.reporting_date, f.campaign_id, c.app_id, c.platform_code, a.os \
), upserted AS ( \
  INSERT INTO agg_campaign_daily AS t (reporting_date, campaign_id, app_id, os, platform_code, spend_usd, \
    fx_provisional, impressions, link_clicks, all_clicks, click_through_installs, view_through_installs, hook_views, \
    video_plays) \
  SELECT reporting_date, campaign_id, app_id, os, platform_code, spend_usd, fx_provisional, impressions, \
         link_clicks, all_clicks, click_through_installs, view_through_installs, hook_views, video_plays FROM fresh \
  ON CONFLICT (reporting_date, campaign_id) DO UPDATE SET \
    app_id = EXCLUDED.app_id, os = EXCLUDED.os, platform_code = EXCLUDED.platform_code, \
    spend_usd = EXCLUDED.spend_usd, fx_provisional = EXCLUDED.fx_provisional, impressions = EXCLUDED.impressions, \
    link_clicks = EXCLUDED.link_clicks, all_clicks = EXCLUDED.all_clicks, \
    click_through_installs = EXCLUDED.click_through_installs, \
    view_through_installs = EXCLUDED.view_through_installs, hook_views = EXCLUDED.hook_views, \
    video_plays = EXCLUDED.video_plays, updated_at = now() \
  WHERE (t.app_id, t.os, t.platform_code, t.spend_usd, t.fx_provisional, t.impressions, t.link_clicks, t.all_clicks, \
         t.click_through_installs, t.view_through_installs, t.hook_views, t.video_plays) \
    IS DISTINCT FROM (EXCLUDED.app_id, EXCLUDED.os, EXCLUDED.platform_code, EXCLUDED.spend_usd, \
                      EXCLUDED.fx_provisional, EXCLUDED.impressions, EXCLUDED.link_clicks, EXCLUDED.all_clicks, \
                      EXCLUDED.click_through_installs, EXCLUDED.view_through_installs, EXCLUDED.hook_views, \
                      EXCLUDED.video_plays) \
  RETURNING 1 \
), removed AS ( \
  DELETE FROM agg_campaign_daily t USING rollup_dirty_campaigns k \
  WHERE t.reporting_date = k.reporting_date AND t.campaign_id = k.campaign_id \
    AND NOT EXISTS ( \
      SELECT 1 FROM fresh x WHERE x.reporting_date = t.reporting_date AND x.campaign_id = t.campaign_id) \
  RETURNING 1 \
) \
SELECT (SELECT count(*) FROM upserted), (SELECT count(*) FROM removed)";

// One row per Creative, Reporting Date, Ad Platform, App and OS, summed over the Ads whose platform media belongs to
// the Creative. Facts without an App are left out: the table is per App.
//
// OFFSET 0 keeps the facts a lookup per Ad and date: as a plain join the planner read whole month partitions for a few
// hundred keys, holding the rollup lock for minutes.
const CREATIVE_DAILY: &str = "\
WITH fresh AS ( \
  SELECT f.reporting_date, m.creative_id, f.platform_code, f.app_id, coalesce(f.os, a.os) AS os, \
         sum(f.spend_usd) AS spend_usd, bool_or(f.fx_provisional) AS fx_provisional, \
         sum(f.impressions)::bigint AS impressions, sum(f.link_clicks)::bigint AS link_clicks, \
         sum(f.all_clicks)::bigint AS all_clicks, sum(f.click_through_installs)::bigint AS click_through_installs, \
         sum(f.view_through_installs)::bigint AS view_through_installs, sum(f.hook_views)::bigint AS hook_views, \
         sum(f.video_plays)::bigint AS video_plays \
  FROM rollup_dirty_creatives k \
  JOIN platform_media m ON m.creative_id = k.creative_id \
  JOIN ads d ON d.platform_media_id = m.id \
  CROSS JOIN LATERAL ( \
    SELECT * FROM fact_delivery_hourly x WHERE x.reporting_date = k.reporting_date AND x.ad_id = d.id OFFSET 0) f \
  JOIN apps a ON a.id = f.app_id \
  GROUP BY f.reporting_date, m.creative_id, f.platform_code, f.app_id, coalesce(f.os, a.os) \
), upserted AS ( \
  INSERT INTO agg_creative_daily AS t (reporting_date, creative_id, platform_code, app_id, os, spend_usd, \
    fx_provisional, impressions, link_clicks, all_clicks, click_through_installs, view_through_installs, hook_views, \
    video_plays) \
  SELECT reporting_date, creative_id, platform_code, app_id, os, spend_usd, fx_provisional, impressions, \
         link_clicks, all_clicks, click_through_installs, view_through_installs, hook_views, video_plays FROM fresh \
  ON CONFLICT (reporting_date, creative_id, platform_code, app_id, os) DO UPDATE SET \
    spend_usd = EXCLUDED.spend_usd, fx_provisional = EXCLUDED.fx_provisional, impressions = EXCLUDED.impressions, \
    link_clicks = EXCLUDED.link_clicks, all_clicks = EXCLUDED.all_clicks, \
    click_through_installs = EXCLUDED.click_through_installs, \
    view_through_installs = EXCLUDED.view_through_installs, hook_views = EXCLUDED.hook_views, \
    video_plays = EXCLUDED.video_plays, updated_at = now() \
  WHERE (t.spend_usd, t.fx_provisional, t.impressions, t.link_clicks, t.all_clicks, t.click_through_installs, \
         t.view_through_installs, t.hook_views, t.video_plays) \
    IS DISTINCT FROM (EXCLUDED.spend_usd, EXCLUDED.fx_provisional, EXCLUDED.impressions, EXCLUDED.link_clicks, \
                      EXCLUDED.all_clicks, EXCLUDED.click_through_installs, EXCLUDED.view_through_installs, \
                      EXCLUDED.hook_views, EXCLUDED.video_plays) \
  RETURNING 1 \
), removed AS ( \
  DELETE FROM agg_creative_daily t USING rollup_dirty_creatives k \
  WHERE t.reporting_date = k.reporting_date AND t.creative_id = k.creative_id \
    AND NOT EXISTS ( \
      SELECT 1 FROM fresh x WHERE x.reporting_date = t.reporting_date AND x.creative_id = t.creative_id \
        AND x.platform_code = t.platform_code AND x.app_id = t.app_id AND x.os = t.os) \
  RETURNING 1 \
) \
SELECT (SELECT count(*) FROM upserted), (SELECT count(*) FROM removed)";

fn counted(written: i64, removed: i64) -> RowChanges {
    RowChanges {
        written: u64::try_from(written).unwrap_or_default(),
        removed: u64::try_from(removed).unwrap_or_default(),
    }
}

async fn app_hourly(conn: &mut PgConnection) -> Result<(RowChanges, BTreeSet<Uuid>), sqlx::Error> {
    let touched: Vec<(Uuid, bool)> = sqlx::query_as(APP_HOURLY).fetch_all(&mut *conn).await?;
    let written = touched.iter().filter(|(_, written)| *written).count();
    let apps = touched.iter().map(|(app, _)| *app).collect();
    Ok((
        counted(
            i64::try_from(written).unwrap_or_default(),
            i64::try_from(touched.len() - written).unwrap_or_default(),
        ),
        apps,
    ))
}

async fn daily(conn: &mut PgConnection, statement: &'static str) -> Result<RowChanges, sqlx::Error> {
    let (written, removed): (i64, i64) = sqlx::query_as(statement).fetch_one(&mut *conn).await?;
    Ok(counted(written, removed))
}

// Recomputes the rollup rows of every dirty key, and of every App already rolled up in the same hours.
pub(super) async fn apply(conn: &mut PgConnection, mut keys: DirtyKeys) -> Result<Applied, sqlx::Error> {
    keys.hours += dirty::mark_rolled_up_apps_of_hours(conn).await?;
    apply_listed(conn, keys).await
}

// Recomputes the rollup rows of the dirty keys alone, for a change that is known to take Spend out of no other App. A
// table whose key list is empty is not queried.
pub(super) async fn apply_listed(conn: &mut PgConnection, keys: DirtyKeys) -> Result<Applied, sqlx::Error> {
    let mut applied = Applied::default();
    if keys == DirtyKeys::default() {
        return Ok(applied);
    }
    dirty::analyze_keys(conn).await?;
    if keys.hours > 0 {
        let (changes, apps) = app_hourly(conn).await?;
        applied.app_hourly = changes;
        applied.changed_apps = apps;
    }
    if keys.campaigns > 0 {
        applied.campaign_daily = daily(conn, CAMPAIGN_DAILY).await?;
    }
    if keys.creatives > 0 {
        applied.creative_daily = daily(conn, CREATIVE_DAILY).await?;
    }
    Ok(applied)
}
