mod decide;
mod gates;
mod good_time;
mod history;
mod kind;
mod thresholds;
mod trend;

pub use decide::{DailyPoint, LabelDecision, LabelInputs, LabelRule, decide_label};
pub use gates::{Gate, GateInputs, GateResults, check_gates};
pub use good_time::good_time_ratio;
pub use history::{LabelHistoryRow, LabelSubject};
pub use kind::{Label, UnknownLabel};
pub use thresholds::{GateThresholds, ThresholdsError};
