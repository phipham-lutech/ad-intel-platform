// The keys one rollup transaction has to recompute. Every trigger first lists the fact rows it concerns in
// `rollup_dirty_facts`; `derive` turns that list into the grain of each rollup table:
//   rollup_dirty_hours      (Reporting Date, Reporting Hour, App)   for agg_app_hourly_spend
//   rollup_dirty_campaigns  (Reporting Date, Campaign)              for agg_campaign_daily
//   rollup_dirty_creatives  (Reporting Date, Creative)              for agg_creative_daily
// The tables are temporary and vanish with the transaction, so a failed pass leaves nothing behind.

use std::collections::BTreeSet;

use chrono::{DateTime, NaiveDate, Utc};
use sqlx::PgConnection;
use sqlx::types::Uuid;

const CREATE_TABLES: [&str; 4] = [
    "CREATE TEMP TABLE rollup_dirty_facts ( \
       reporting_date date NOT NULL, \
       reporting_hour smallint NOT NULL, \
       ad_id uuid NOT NULL, \
       campaign_id uuid NOT NULL, \
       app_id uuid, \
       prior_app_id uuid \
     ) ON COMMIT DROP",
    "CREATE TEMP TABLE rollup_dirty_hours ( \
       reporting_date date NOT NULL, \
       reporting_hour smallint NOT NULL, \
       app_id uuid NOT NULL, \
       PRIMARY KEY (reporting_date, reporting_hour, app_id) \
     ) ON COMMIT DROP",
    "CREATE TEMP TABLE rollup_dirty_campaigns ( \
       reporting_date date NOT NULL, \
       campaign_id uuid NOT NULL, \
       PRIMARY KEY (reporting_date, campaign_id) \
     ) ON COMMIT DROP",
    "CREATE TEMP TABLE rollup_dirty_creatives ( \
       reporting_date date NOT NULL, \
       creative_id uuid NOT NULL, \
       PRIMARY KEY (reporting_date, creative_id) \
     ) ON COMMIT DROP",
];

pub(super) async fn create_tables(conn: &mut PgConnection) -> Result<(), sqlx::Error> {
    for statement in CREATE_TABLES {
        sqlx::query(statement).execute(&mut *conn).await?;
    }
    Ok(())
}

// Autovacuum never sees a temporary table, so without this the planner guesses how many keys there are and may join
// them to whole month partitions while the pass holds the rollup lock.
async fn analyze_facts(conn: &mut PgConnection) -> Result<(), sqlx::Error> {
    sqlx::query("ANALYZE rollup_dirty_facts").execute(&mut *conn).await?;
    Ok(())
}

pub(super) async fn analyze_keys(conn: &mut PgConnection) -> Result<(), sqlx::Error> {
    sqlx::query("ANALYZE rollup_dirty_hours, rollup_dirty_campaigns, rollup_dirty_creatives")
        .execute(&mut *conn)
        .await?;
    Ok(())
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(super) struct DirtyKeys {
    pub hours: u64,
    pub campaigns: u64,
    pub creatives: u64,
}

// Fact rows of the given Reporting Dates that were written after `since` (all of them without a watermark).
pub(super) async fn mark_observed(
    conn: &mut PgConnection,
    from: NaiveDate,
    to: NaiveDate,
    since: Option<DateTime<Utc>>,
) -> Result<u64, sqlx::Error> {
    let marked = sqlx::query(
        "INSERT INTO rollup_dirty_facts (reporting_date, reporting_hour, ad_id, campaign_id, app_id, prior_app_id) \
         SELECT reporting_date, reporting_hour, ad_id, campaign_id, app_id, app_id FROM fact_delivery_hourly \
         WHERE reporting_date BETWEEN $1 AND $2 AND ($3::timestamptz IS NULL OR observed_at > $3)",
    )
    .bind(from)
    .bind(to)
    .bind(since)
    .execute(&mut *conn)
    .await?;
    Ok(marked.rows_affected())
}

// Every fact row of the given Reporting Dates.
pub(super) async fn mark_dates(conn: &mut PgConnection, from: NaiveDate, to: NaiveDate) -> Result<u64, sqlx::Error> {
    let marked = sqlx::query(
        "INSERT INTO rollup_dirty_facts (reporting_date, reporting_hour, ad_id, campaign_id, app_id, prior_app_id) \
         SELECT f.reporting_date, f.reporting_hour, f.ad_id, f.campaign_id, f.app_id, f.app_id \
         FROM fact_delivery_hourly f WHERE f.reporting_date BETWEEN $1 AND $2",
    )
    .bind(from)
    .bind(to)
    .execute(&mut *conn)
    .await?;
    Ok(marked.rows_affected())
}

// Every fact row of the given (Reporting Date, Ad Account) pairs.
pub(super) async fn mark_account_dates(
    conn: &mut PgConnection,
    pairs: &BTreeSet<(NaiveDate, Uuid)>,
) -> Result<u64, sqlx::Error> {
    let (dates, accounts): (Vec<NaiveDate>, Vec<Uuid>) = pairs.iter().copied().unzip();
    let marked = sqlx::query(
        "INSERT INTO rollup_dirty_facts (reporting_date, reporting_hour, ad_id, campaign_id, app_id, prior_app_id) \
         SELECT f.reporting_date, f.reporting_hour, f.ad_id, f.campaign_id, f.app_id, f.app_id \
         FROM fact_delivery_hourly f JOIN campaigns c ON c.id = f.campaign_id \
         JOIN unnest($1::date[], $2::uuid[]) AS p(reporting_date, ad_account_id) \
           ON p.reporting_date = f.reporting_date AND p.ad_account_id = c.ad_account_id \
         WHERE f.reporting_date = ANY($1)",
    )
    .bind(&dates)
    .bind(&accounts)
    .execute(&mut *conn)
    .await?;
    Ok(marked.rows_affected())
}

pub(super) async fn derive(conn: &mut PgConnection) -> Result<DirtyKeys, sqlx::Error> {
    analyze_facts(conn).await?;
    let hours = sqlx::query(
        "INSERT INTO rollup_dirty_hours (reporting_date, reporting_hour, app_id) \
         SELECT d.reporting_date, d.reporting_hour, v.app_id FROM rollup_dirty_facts d \
         CROSS JOIN LATERAL (VALUES (d.app_id), (d.prior_app_id)) AS v(app_id) \
         WHERE v.app_id IS NOT NULL \
         GROUP BY d.reporting_date, d.reporting_hour, v.app_id \
         ON CONFLICT DO NOTHING",
    )
    .execute(&mut *conn)
    .await?;
    let campaigns = sqlx::query(
        "INSERT INTO rollup_dirty_campaigns (reporting_date, campaign_id) \
         SELECT reporting_date, campaign_id FROM rollup_dirty_facts GROUP BY reporting_date, campaign_id \
         ON CONFLICT DO NOTHING",
    )
    .execute(&mut *conn)
    .await?;
    let creatives = sqlx::query(
        "INSERT INTO rollup_dirty_creatives (reporting_date, creative_id) \
         SELECT d.reporting_date, m.creative_id FROM rollup_dirty_facts d \
         JOIN ads a ON a.id = d.ad_id JOIN platform_media m ON m.id = a.platform_media_id \
         WHERE m.creative_id IS NOT NULL \
         GROUP BY d.reporting_date, m.creative_id \
         ON CONFLICT DO NOTHING",
    )
    .execute(&mut *conn)
    .await?;
    Ok(DirtyKeys {
        hours: hours.rows_affected(),
        campaigns: campaigns.rows_affected(),
        creatives: creatives.rows_affected(),
    })
}

// Adds every App that already has a rollup row in a Reporting Hour the listed fact rows cover. A fact row the writer
// moved to another App no longer names the App it left (its prior App is read after the move), so the hour is
// recomputed for every App rolled up there; an App that lost its last fact row then loses the rollup row too.
pub(super) async fn mark_rolled_up_apps_of_hours(conn: &mut PgConnection) -> Result<u64, sqlx::Error> {
    let added = sqlx::query(
        "INSERT INTO rollup_dirty_hours (reporting_date, reporting_hour, app_id) \
         SELECT DISTINCT t.reporting_date, t.reporting_hour, t.app_id FROM agg_app_hourly_spend t \
         JOIN (SELECT DISTINCT reporting_date, reporting_hour FROM rollup_dirty_facts) d \
           ON d.reporting_date = t.reporting_date AND d.reporting_hour = t.reporting_hour \
         WHERE t.reporting_date BETWEEN (SELECT min(reporting_date) FROM rollup_dirty_facts) \
                                    AND (SELECT max(reporting_date) FROM rollup_dirty_facts) \
         ON CONFLICT DO NOTHING",
    )
    .execute(&mut *conn)
    .await?;
    Ok(added.rows_affected())
}

// Every rollup key stored for the Reporting Dates, so a rebuild also removes rows that no fact row feeds any more.
pub(super) async fn mark_rolled_up_dates(
    conn: &mut PgConnection,
    from: NaiveDate,
    to: NaiveDate,
) -> Result<DirtyKeys, sqlx::Error> {
    let hours = sqlx::query(
        "INSERT INTO rollup_dirty_hours (reporting_date, reporting_hour, app_id) \
         SELECT DISTINCT reporting_date, reporting_hour, app_id FROM agg_app_hourly_spend \
         WHERE reporting_date BETWEEN $1 AND $2 ON CONFLICT DO NOTHING",
    )
    .bind(from)
    .bind(to)
    .execute(&mut *conn)
    .await?;
    let campaigns = sqlx::query(
        "INSERT INTO rollup_dirty_campaigns (reporting_date, campaign_id) \
         SELECT reporting_date, campaign_id FROM agg_campaign_daily \
         WHERE reporting_date BETWEEN $1 AND $2 ON CONFLICT DO NOTHING",
    )
    .bind(from)
    .bind(to)
    .execute(&mut *conn)
    .await?;
    let creatives = sqlx::query(
        "INSERT INTO rollup_dirty_creatives (reporting_date, creative_id) \
         SELECT DISTINCT reporting_date, creative_id FROM agg_creative_daily \
         WHERE reporting_date BETWEEN $1 AND $2 ON CONFLICT DO NOTHING",
    )
    .bind(from)
    .bind(to)
    .execute(&mut *conn)
    .await?;
    Ok(DirtyKeys {
        hours: hours.rows_affected(),
        campaigns: campaigns.rows_affected(),
        creatives: creatives.rows_affected(),
    })
}

// The Creatives a queued link change touched, on every Reporting Date the facts of the linked Ads cover: the Creative
// the link left and the one it joined both lose or gain those days.
pub(super) async fn mark_relinked(conn: &mut PgConnection, queue_ids: &[i64]) -> Result<u64, sqlx::Error> {
    let marked = sqlx::query(
        "INSERT INTO rollup_dirty_creatives (reporting_date, creative_id) \
         SELECT f.reporting_date, q.creative_id FROM rollup_creative_relinks q \
         JOIN ads d ON d.platform_media_id = q.platform_media_id \
         JOIN fact_delivery_hourly f ON f.ad_id = d.id \
         WHERE q.id = ANY($1) \
         UNION \
         SELECT f.reporting_date, q.creative_id FROM rollup_creative_relinks q \
         JOIN fact_delivery_hourly f ON f.ad_id = q.ad_id \
         WHERE q.id = ANY($1) \
         ON CONFLICT DO NOTHING",
    )
    .bind(queue_ids)
    .execute(&mut *conn)
    .await?;
    Ok(marked.rows_affected())
}

// Every (Reporting Date, Creative) the facts of the dates feed through the current links, plus every one that already
// has a row, so a stale row of a Creative that lost its days is recomputed and removed.
pub(super) async fn mark_creatives_of_dates(
    conn: &mut PgConnection,
    from: NaiveDate,
    to: NaiveDate,
) -> Result<u64, sqlx::Error> {
    let marked = sqlx::query(
        "INSERT INTO rollup_dirty_creatives (reporting_date, creative_id) \
         SELECT f.reporting_date, m.creative_id FROM fact_delivery_hourly f \
         JOIN ads d ON d.id = f.ad_id JOIN platform_media m ON m.id = d.platform_media_id \
         WHERE f.reporting_date BETWEEN $1 AND $2 AND m.creative_id IS NOT NULL \
         UNION \
         SELECT reporting_date, creative_id FROM agg_creative_daily WHERE reporting_date BETWEEN $1 AND $2 \
         ON CONFLICT DO NOTHING",
    )
    .bind(from)
    .bind(to)
    .execute(&mut *conn)
    .await?;
    Ok(marked.rows_affected())
}

// Adds the App each Campaign left to every Reporting Hour the listed fact rows of that Campaign cover. Those hours must
// be recomputed for that App too, even when a writer already moved some of the fact rows.
pub(super) async fn mark_hours_of_left_apps(
    conn: &mut PgConnection,
    left: &BTreeSet<(Uuid, Uuid)>,
) -> Result<u64, sqlx::Error> {
    let (campaigns, apps): (Vec<Uuid>, Vec<Uuid>) = left.iter().copied().unzip();
    let added = sqlx::query(
        "INSERT INTO rollup_dirty_hours (reporting_date, reporting_hour, app_id) \
         SELECT DISTINCT d.reporting_date, d.reporting_hour, l.app_id FROM rollup_dirty_facts d \
         JOIN unnest($1::uuid[], $2::uuid[]) AS l(campaign_id, app_id) ON l.campaign_id = d.campaign_id \
         ON CONFLICT DO NOTHING",
    )
    .bind(&campaigns)
    .bind(&apps)
    .execute(&mut *conn)
    .await?;
    Ok(added.rows_affected())
}

// The Apps whose hours are being recomputed: they are the ones whose Cost Export numbers may move.
pub(super) async fn apps(conn: &mut PgConnection) -> Result<BTreeSet<Uuid>, sqlx::Error> {
    let apps: Vec<Uuid> = sqlx::query_scalar("SELECT DISTINCT app_id FROM rollup_dirty_hours")
        .fetch_all(&mut *conn)
        .await?;
    Ok(apps.into_iter().collect())
}
