// mapping.changed (spec 7.5b): a Campaign got an App, lost it, or moved to another one. The fact rows still carry the
// old App, so they are brought in line with the Campaign row and every rollup row they touch is recomputed, which also
// removes the Spend from the App the Campaign left.
//
// The structure store publishes the event inside the transaction that changes the Campaign and commits afterwards, so
// the event can arrive while the Campaign row still holds the old App. The handler therefore takes a share lock on the
// Campaign row first: it waits for that transaction to end and then reads the committed App. The committed row, not
// the event, decides where the facts go, so a transaction that failed after publishing moves nothing, and an event
// overtaken by a later change follows the later change.
//
// Only app_id is moved. A fact row's os stays as the writer stored it (NULL for every delivery source, none reports
// one), because the writer overwrites os on each pull and counts a row it has to rewrite as updated: a rollup that set
// os would make every later pull of an identical payload look like a change (spec 9.3). The rollup tables take the OS
// from the row when it has one and from its App otherwise, so a mapped hour still lands under the OS of its App.

use std::collections::BTreeSet;

use chrono::NaiveDate;
use contracts::events_v1::MappingChanged;
use sqlx::PgConnection;
use sqlx::types::Uuid;

use super::events::parse_uuid;
use super::report::RollupError;
use super::{Rollup, RollupReport, aggregates, dirty};

// A Campaign that had no App is the common case (an Unmapped Campaign gets assigned). Its stale fact rows are exactly
// those with app_id NULL, which a partial index finds without reading the rest of the table. Any other change lists
// every fact row of the Campaign, so the hours of the App it left are recomputed even where a writer had already
// moved the row to the new App, and moves the rows that still differ.
struct Predicates {
    listed: &'static str,
    moved: &'static str,
}

const FIRST_ASSIGNMENT: Predicates = Predicates {
    listed: "f.app_id IS NULL AND c.app_id IS NOT NULL",
    moved: "f.app_id IS NULL AND c.app_id IS NOT NULL",
};
const ANY_CHANGE: Predicates = Predicates {
    listed: "true",
    moved: "f.app_id IS DISTINCT FROM c.app_id",
};

// Sets the App of the Campaign on the fact rows the condition appended to it selects.
const MOVE: &str = "UPDATE fact_delivery_hourly f SET app_id = c.app_id FROM campaigns c \
                    WHERE c.id = f.campaign_id AND ";

// Lists, then moves, the stale fact rows of a Campaign. Returns how many rows moved.
async fn move_campaign_facts(
    conn: &mut PgConnection,
    campaign_id: Uuid,
    first_assignment: bool,
) -> Result<u64, sqlx::Error> {
    let predicates = if first_assignment { FIRST_ASSIGNMENT } else { ANY_CHANGE };
    sqlx::query(&format!(
        "INSERT INTO rollup_dirty_facts (reporting_date, reporting_hour, ad_id, campaign_id, app_id, prior_app_id) \
         SELECT f.reporting_date, f.reporting_hour, f.ad_id, f.campaign_id, c.app_id, f.app_id \
         FROM fact_delivery_hourly f JOIN campaigns c ON c.id = f.campaign_id \
         WHERE f.campaign_id = $1 AND {}",
        predicates.listed
    ))
    .bind(campaign_id)
    .execute(&mut *conn)
    .await?;
    let moved = sqlx::query(&format!("{MOVE} f.campaign_id = $1 AND {}", predicates.moved))
        .bind(campaign_id)
        .execute(&mut *conn)
        .await?;
    Ok(moved.rows_affected())
}

// Makes the App of every fact row of the Reporting Dates agree with its Campaign, listing the rows it moves.
pub(super) async fn sync_range(conn: &mut PgConnection, from: NaiveDate, to: NaiveDate) -> Result<u64, sqlx::Error> {
    sqlx::query(
        "INSERT INTO rollup_dirty_facts (reporting_date, reporting_hour, ad_id, campaign_id, app_id, prior_app_id) \
         SELECT f.reporting_date, f.reporting_hour, f.ad_id, f.campaign_id, c.app_id, f.app_id \
         FROM fact_delivery_hourly f JOIN campaigns c ON c.id = f.campaign_id \
         WHERE f.reporting_date BETWEEN $1 AND $2 AND f.app_id IS DISTINCT FROM c.app_id",
    )
    .bind(from)
    .bind(to)
    .execute(&mut *conn)
    .await?;
    let moved = sqlx::query(&format!(
        "{MOVE} f.reporting_date BETWEEN $1 AND $2 AND f.app_id IS DISTINCT FROM c.app_id"
    ))
    .bind(from)
    .bind(to)
    .execute(&mut *conn)
    .await?;
    Ok(moved.rows_affected())
}

impl Rollup {
    pub async fn apply_mapping_changed(&self, event: &MappingChanged) -> Result<RollupReport, RollupError> {
        let campaign_id = parse_uuid(event.campaign_id.as_str())?;
        let previous = event
            .previous_app_id
            .as_ref()
            .map(|id| parse_uuid(id.as_str()))
            .transpose()?;
        let named = event.app_id.as_ref().map(|id| parse_uuid(id.as_str())).transpose()?;
        // Cleared even when the Campaign is unknown or already in line: the event may be a redelivery whose first
        // attempt failed after the commit.
        let mut apps: BTreeSet<Uuid> = previous.into_iter().chain(named).collect();

        let mut tx = self.begin().await?;
        // Waits for an uncommitted change of the Campaign, then holds it still until this recompute commits.
        let stored: Option<Option<Uuid>> = sqlx::query_scalar("SELECT app_id FROM campaigns WHERE id = $1 FOR SHARE")
            .bind(campaign_id)
            .fetch_optional(&mut *tx)
            .await?;
        let Some(current) = stored else {
            return self.finish(tx, Default::default(), 0, apps).await;
        };
        if current != named {
            tracing::info!(%campaign_id, "mapping.changed names another App than the committed Campaign, which wins");
        }
        apps.extend(current);

        let first_assignment = previous.is_none() && current.is_some();
        let moved = move_campaign_facts(&mut tx, campaign_id, first_assignment).await?;
        let mut keys = dirty::derive(&mut tx).await?;
        if let Some(previous) = previous {
            keys.hours += dirty::mark_hours_of_app(&mut tx, previous).await?;
        }
        apps.extend(dirty::apps(&mut tx).await?);
        let applied = aggregates::apply(&mut tx, keys).await?;
        self.finish(tx, applied, moved, apps).await
    }
}
