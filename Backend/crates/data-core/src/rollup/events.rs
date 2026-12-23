// events.v1 on the rollup: which event recomputes what.

use std::collections::BTreeSet;

use chrono::NaiveDate;
use contracts::events_v1::{Event, SpendRevised};
use sqlx::types::Uuid;

use super::report::RollupError;
use super::{Rollup, RollupReport, aggregates, dirty};

pub(super) fn parse_uuid(text: &str) -> Result<Uuid, RollupError> {
    Uuid::parse_str(text).map_err(|err| RollupError::Invalid(format!("{text:?} is not a UUID: {err}")))
}

pub(super) fn parse_date(text: &str) -> Result<NaiveDate, RollupError> {
    NaiveDate::parse_from_str(text, "%Y-%m-%d")
        .map_err(|err| RollupError::Invalid(format!("{text:?} is not a date: {err}")))
}

impl Rollup {
    // fx.updated, mapping.changed and spend.revised recompute their rollups. cohort.batch.completed is for the
    // Evaluation job and anomaly.released is for the release job, which writes the held batch through the writer: its
    // rows reach the rollup through the incremental pass and the spend.revised the writer announces.
    // evaluation.daily-completed is for the ai-insights job of the workers. None of them changes anything here.
    // Redelivering an event is safe: the second recompute finds nothing to write and only repeats the cache clear.
    pub async fn handle_event(&self, event: &Event) -> Result<RollupReport, RollupError> {
        match event {
            Event::FxUpdated(event) => self.apply_fx_updated(event).await,
            Event::MappingChanged(event) => self.apply_mapping_changed(event).await,
            Event::SpendRevised(event) => self.apply_spend_revised(event).await,
            Event::CohortBatchCompleted(_) | Event::AnomalyReleased(_) | Event::EvaluationDailyCompleted(_) => {
                Ok(RollupReport::default())
            }
        }
    }

    // The Spend of a Reporting Date inside the Spend revision window moved. The writer committed the new fact rows
    // before it announced the event, so the date is rolled up here without waiting for the next incremental pass, and
    // the cache of every App the event names is cleared (spec 9.3).
    pub async fn apply_spend_revised(&self, event: &SpendRevised) -> Result<RollupReport, RollupError> {
        let date = parse_date(event.reporting_date.as_str())?;
        let ad_account_id = parse_uuid(event.ad_account_id.as_str())?;
        let named = event
            .app_ids
            .iter()
            .map(|id| parse_uuid(id.as_str()))
            .collect::<Result<BTreeSet<_>, _>>()?;

        let mut tx = self.begin().await?;
        dirty::mark_dates(&mut tx, date, date, Some(ad_account_id)).await?;
        let keys = dirty::derive(&mut tx).await?;
        let mut apps = named;
        apps.extend(dirty::apps(&mut tx).await?);
        let applied = aggregates::apply(&mut tx, keys).await?;
        self.finish(tx, applied, 0, apps).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn values_that_match_the_contract_pattern_but_not_the_database_are_invalid() {
        assert!(parse_uuid("00000000-0000-0000-0000-000000000001").is_ok());
        assert!(matches!(parse_uuid("not-a-uuid"), Err(RollupError::Invalid(_))));
        assert_eq!(
            parse_date("2026-12-14").unwrap(),
            NaiveDate::from_ymd_opt(2026, 12, 14).unwrap()
        );
        assert!(matches!(parse_date("2026-02-31"), Err(RollupError::Invalid(_))));
    }
}
