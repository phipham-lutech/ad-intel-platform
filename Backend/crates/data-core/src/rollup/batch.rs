// Several events of one kind applied together. An App hour is recomputed from all its fact rows, so a thousand mapping
// changes of one App applied one by one read the same rows a thousand times; one transaction reads them once.

use contracts::events_v1::Event;

use super::events::Revision;
use super::mapping::Mapping;
use super::report::RollupError;
use super::{Rollup, RollupReport};

// The events of one stream read that can share a transaction, each under the position the caller gave it.
#[derive(Debug, Default)]
pub(super) struct EventBatch {
    mappings: Vec<(usize, Mapping)>,
    revisions: Vec<(usize, Revision)>,
}

// One transaction and the events it covers.
#[derive(Debug)]
pub(super) enum EventGroup {
    Mappings(Vec<(usize, Mapping)>),
    Revisions(Vec<(usize, Revision)>),
}

impl EventBatch {
    // Takes the event when its kind can be applied in a group. False leaves it to `Rollup::handle_event`: another kind,
    // or a value the database cannot take, which must fail on its own and not with its neighbours.
    pub(super) fn take(&mut self, position: usize, event: &Event) -> bool {
        match event {
            Event::MappingChanged(event) => Mapping::parse(event)
                .map(|mapping| self.mappings.push((position, mapping)))
                .is_ok(),
            Event::SpendRevised(event) => Revision::parse(event)
                .map(|revision| self.revisions.push((position, revision)))
                .is_ok(),
            _ => false,
        }
    }

    pub(super) fn into_groups(self) -> Vec<EventGroup> {
        let mut groups = Vec::new();
        if !self.revisions.is_empty() {
            groups.push(EventGroup::Revisions(self.revisions));
        }
        if !self.mappings.is_empty() {
            groups.push(EventGroup::Mappings(self.mappings));
        }
        groups
    }
}

impl EventGroup {
    pub(super) fn positions(&self) -> Vec<usize> {
        match self {
            Self::Mappings(events) => events.iter().map(|(position, _)| *position).collect(),
            Self::Revisions(events) => events.iter().map(|(position, _)| *position).collect(),
        }
    }
}

impl Rollup {
    // Applies the group in one transaction. Returns the positions of the events it had to leave out.
    pub(super) async fn handle_group(&self, group: &EventGroup) -> Result<(RollupReport, Vec<usize>), RollupError> {
        match group {
            EventGroup::Mappings(events) => {
                let mappings: Vec<Mapping> = events.iter().map(|(_, mapping)| *mapping).collect();
                let (report, locked) = self.apply_mappings(&mappings).await?;
                Ok((report, locked.into_iter().map(|index| events[index].0).collect()))
            }
            EventGroup::Revisions(events) => {
                let revisions: Vec<Revision> = events.iter().map(|(_, revision)| revision.clone()).collect();
                Ok((self.apply_revisions(&revisions).await?, Vec::new()))
            }
        }
    }
}
