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

use std::collections::{BTreeMap, BTreeSet};

use chrono::NaiveDate;
use contracts::events_v1::MappingChanged;
use sqlx::types::Uuid;
use sqlx::{PgConnection, Postgres, Transaction};

use super::events::parse_uuid;
use super::report::{Applied, RollupError};
use super::{Rollup, RollupReport, aggregates, dirty};

// A Campaign that had no App is the common case (an Unmapped Campaign gets assigned). Its stale fact rows are exactly
// those with app_id NULL, which a partial index finds without reading the rest of the table. Any other change lists
// every fact row of the Campaign, so the hours of the App it left are recomputed even where a writer had already
// moved the row to the new App, and moves the rows that still differ.
#[derive(Clone, Copy)]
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

// Lists, then moves, the stale fact rows of the Campaigns. Returns how many rows moved. The rows are locked in the order
// the writer upserts them, so a batch of Campaigns and a writer never wait for each other in a circle.
async fn move_campaign_facts(
    conn: &mut PgConnection,
    campaign_ids: &[Uuid],
    predicates: Predicates,
) -> Result<u64, sqlx::Error> {
    if campaign_ids.is_empty() {
        return Ok(0);
    }
    sqlx::query(&format!(
        "INSERT INTO rollup_dirty_facts (reporting_date, reporting_hour, ad_id, campaign_id, app_id, prior_app_id) \
         SELECT f.reporting_date, f.reporting_hour, f.ad_id, f.campaign_id, c.app_id, f.app_id \
         FROM fact_delivery_hourly f JOIN campaigns c ON c.id = f.campaign_id \
         WHERE f.campaign_id = ANY($1) AND {} \
         ORDER BY f.reporting_date, f.reporting_hour, f.ad_id FOR NO KEY UPDATE OF f",
        predicates.listed
    ))
    .bind(campaign_ids)
    .execute(&mut *conn)
    .await?;
    let moved = sqlx::query(&format!("{MOVE} f.campaign_id = ANY($1) AND {}", predicates.moved))
        .bind(campaign_ids)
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

// A mapping.changed event whose values the database can take.
#[derive(Debug, Clone, Copy)]
pub(super) struct Mapping {
    campaign_id: Uuid,
    previous: Option<Uuid>,
    named: Option<Uuid>,
}

impl Mapping {
    pub(super) fn parse(event: &MappingChanged) -> Result<Self, RollupError> {
        let app = |id: &str| parse_uuid(id).map(Some);
        Ok(Self {
            campaign_id: parse_uuid(event.campaign_id.as_str())?,
            previous: event.previous_app_id.as_ref().map_or(Ok(None), |id| app(id.as_str()))?,
            named: event.app_id.as_ref().map_or(Ok(None), |id| app(id.as_str()))?,
        })
    }
}

impl Rollup {
    pub async fn apply_mapping_changed(&self, event: &MappingChanged) -> Result<RollupReport, RollupError> {
        let mapping = Mapping::parse(event)?;
        let mut tx = self.begin().await?;
        // Waits for an uncommitted change of the Campaign, then holds it still until this recompute commits.
        let stored: Option<(Uuid, Option<Uuid>)> =
            sqlx::query_as("SELECT id, app_id FROM campaigns WHERE id = $1 FOR SHARE")
                .bind(mapping.campaign_id)
                .fetch_optional(&mut *tx)
                .await?;
        self.move_mapped(tx, &[mapping], stored.into_iter().collect()).await
    }

    // Many events in one transaction, so an App hour that a hundred Campaigns feed is recomputed once and not a hundred
    // times. Returns the positions of the events it left out: their Campaign is locked by a transaction that is still
    // changing it. Waiting for one here while holding the others could end in a deadlock with a transaction that
    // changes several Campaigns, so the caller applies them one at a time.
    pub(super) async fn apply_mappings(&self, mappings: &[Mapping]) -> Result<(RollupReport, Vec<usize>), RollupError> {
        let ids: Vec<Uuid> = mappings.iter().map(|mapping| mapping.campaign_id).collect();
        let mut tx = self.begin().await?;
        let stored: BTreeMap<Uuid, Option<Uuid>> =
            sqlx::query_as("SELECT id, app_id FROM campaigns WHERE id = ANY($1) FOR SHARE SKIP LOCKED")
                .bind(&ids)
                .fetch_all(&mut *tx)
                .await?
                .into_iter()
                .collect();
        let known: BTreeSet<Uuid> = sqlx::query_scalar("SELECT id FROM campaigns WHERE id = ANY($1)")
            .bind(&ids)
            .fetch_all(&mut *tx)
            .await?
            .into_iter()
            .collect();
        let is_locked =
            |mapping: &Mapping| known.contains(&mapping.campaign_id) && !stored.contains_key(&mapping.campaign_id);
        let (locked, free): (Vec<_>, Vec<_>) = mappings.iter().enumerate().partition(|(_, mapping)| is_locked(mapping));
        let free: Vec<Mapping> = free.into_iter().map(|(_, mapping)| *mapping).collect();
        let report = self.move_mapped(tx, &free, stored).await?;
        Ok((report, locked.into_iter().map(|(position, _)| position).collect()))
    }

    // `stored` holds the committed App of every Campaign that exists, locked by `tx`.
    async fn move_mapped(
        &self,
        mut tx: Transaction<'static, Postgres>,
        mappings: &[Mapping],
        stored: BTreeMap<Uuid, Option<Uuid>>,
    ) -> Result<RollupReport, RollupError> {
        // Cleared even when the Campaign is unknown or already in line: the event may be a redelivery whose first
        // attempt failed after the commit.
        let mut apps: BTreeSet<Uuid> = BTreeSet::new();
        let mut assigned: BTreeSet<Uuid> = BTreeSet::new();
        let mut changed: BTreeSet<Uuid> = BTreeSet::new();
        let mut left: BTreeSet<(Uuid, Uuid)> = BTreeSet::new();
        for mapping in mappings {
            apps.extend(mapping.previous.into_iter().chain(mapping.named));
            let campaign_id = mapping.campaign_id;
            let Some(current) = stored.get(&campaign_id).copied() else {
                continue;
            };
            if current != mapping.named {
                tracing::info!(%campaign_id, "mapping.changed names another App than the committed Campaign, which wins");
            }
            apps.extend(current);
            left.extend(mapping.previous.map(|previous| (campaign_id, previous)));
            if mapping.previous.is_none() && current.is_some() {
                assigned.insert(campaign_id);
            } else {
                changed.insert(campaign_id);
            }
        }
        if assigned.is_empty() && changed.is_empty() {
            return self.finish(tx, Applied::default(), 0, apps).await;
        }

        let assigned: Vec<Uuid> = assigned.difference(&changed).copied().collect();
        let changed: Vec<Uuid> = changed.into_iter().collect();
        let mut moved = move_campaign_facts(&mut tx, &changed, ANY_CHANGE).await?;
        moved += move_campaign_facts(&mut tx, &assigned, FIRST_ASSIGNMENT).await?;
        let mut keys = dirty::derive(&mut tx).await?;
        if !left.is_empty() {
            keys.hours += dirty::mark_hours_of_left_apps(&mut tx, &left).await?;
        }
        apps.extend(dirty::apps(&mut tx).await?);
        // The rows a first assignment moves had no App, so no other App loses Spend and only the hours of the new App
        // are recomputed.
        let applied = if changed.is_empty() {
            aggregates::apply_listed(&mut tx, keys).await?
        } else {
            aggregates::apply(&mut tx, keys).await?
        };
        self.finish(tx, applied, moved, apps).await
    }
}
