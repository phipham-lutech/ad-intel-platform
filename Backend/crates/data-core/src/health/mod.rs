// Data Health detectors that keep Spend and Installs from going missing without a trace (FR-EVA-05, spec 7.5b).
// Every detector writes data_health_alerts and relies on its one-open-alert-per-(kind, ref) index, so running a
// detector again never adds a duplicate and an alert that no longer applies is resolved by the periodic `sweep`.

pub mod orphan;
pub mod sweep;
pub mod unmapped;
