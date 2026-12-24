// A Creative link that moved after its facts were rolled up (spec 7.5b). agg_creative_daily is built from the facts
// through ads.platform_media_id and platform_media.creative_id, and the incremental pass only follows fact rows. A link
// moved by identity matching, enrichment or a manual merge or split therefore leaves the days of the Creative it left
// and the one it joined out of date. Triggers queue every such change in rollup_creative_relinks; `refresh_relinked`
// recomputes those Creatives on the Reporting Dates of the facts and removes what it took. `rebuild_creative_dates` is
// the same recompute over a date range, as a repair for rows that drifted before the queue existed.

use chrono::NaiveDate;

use super::dirty::{self, DirtyKeys};
use super::report::RollupError;
use super::{Rollup, RollupReport, aggregates};

// Queue rows taken per transaction: a Creative with a long history marks one dirty key per day.
const QUEUE_BATCH: i64 = 200;

impl Rollup {
    // Recomputes the Creatives the queued link changes touched. A failed transaction rolls the queue rows back with
    // the aggregate writes, so nothing is lost and the next pass takes them again. Only the rows queued when it starts
    // are taken: enrichment can queue new ones faster than they are recomputed, and a pass that waited for an empty
    // queue would never end.
    pub async fn refresh_relinked(&self) -> Result<RollupReport, RollupError> {
        let mut report = RollupReport::default();
        let newest: Option<i64> = sqlx::query_scalar("SELECT max(id) FROM rollup_creative_relinks")
            .fetch_one(&self.pool)
            .await?;
        let Some(newest) = newest else {
            return Ok(report);
        };
        loop {
            let mut tx = self.begin().await?;
            let ids: Vec<i64> =
                sqlx::query_scalar("SELECT id FROM rollup_creative_relinks WHERE id <= $1 ORDER BY id LIMIT $2")
                    .bind(newest)
                    .bind(QUEUE_BATCH)
                    .fetch_all(&mut *tx)
                    .await?;
            if ids.is_empty() {
                return Ok(report);
            }
            let creatives = dirty::mark_relinked(&mut tx, &ids).await?;
            let applied = aggregates::apply(
                &mut tx,
                DirtyKeys {
                    creatives,
                    ..DirtyKeys::default()
                },
            )
            .await?;
            sqlx::query("DELETE FROM rollup_creative_relinks WHERE id = ANY($1)")
                .bind(&ids)
                .execute(&mut *tx)
                .await?;
            tx.commit().await?;
            report.merge(applied.into_report(0));
        }
    }

    // Recomputes agg_creative_daily alone for the Reporting Dates `from..=to` from the facts and the current links, and
    // removes the rows no fact feeds any more. Idempotent: a second run finds nothing to write.
    pub async fn rebuild_creative_dates(&self, from: NaiveDate, to: NaiveDate) -> Result<RollupReport, RollupError> {
        let mut report = RollupReport::default();
        let step = i64::try_from(self.config.chunk_dates).unwrap_or(1);
        let mut start = from;
        while start <= to {
            let end = (start + chrono::Duration::days(step - 1)).min(to);
            let mut tx = self.begin().await?;
            let creatives = dirty::mark_creatives_of_dates(&mut tx, start, end).await?;
            let applied = aggregates::apply(
                &mut tx,
                DirtyKeys {
                    creatives,
                    ..DirtyKeys::default()
                },
            )
            .await?;
            tx.commit().await?;
            report.merge(applied.into_report(0));
            start = end + chrono::Duration::days(1);
        }
        Ok(report)
    }

    // The first and last Reporting Date that has a fact row or a Creative aggregate row; None when there is neither.
    pub async fn creative_history_bounds(&self) -> Result<Option<(NaiveDate, NaiveDate)>, RollupError> {
        let (first, last): (Option<NaiveDate>, Option<NaiveDate>) = sqlx::query_as(
            "SELECT least((SELECT min(reporting_date) FROM fact_delivery_hourly), \
                          (SELECT min(reporting_date) FROM agg_creative_daily)), \
                    greatest((SELECT max(reporting_date) FROM fact_delivery_hourly), \
                             (SELECT max(reporting_date) FROM agg_creative_daily))",
        )
        .fetch_one(&self.pool)
        .await?;
        Ok(first.zip(last))
    }
}
