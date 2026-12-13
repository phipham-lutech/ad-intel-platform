use serde_json::Value;
use sqlx::types::chrono::NaiveDate;

use super::kind::Label;
use crate::eval::score::{Level, Os};

// Who a Label belongs to: the key of label_history and, with the date, of evaluations.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LabelSubject {
    pub level: Level,
    pub subject_id: String,
    pub app_id: String,
    pub os: Os,
    pub platform_code: String,
}

// One row of label_history: written only on a day the Label changed.
#[derive(Debug, Clone, PartialEq)]
pub struct LabelHistoryRow {
    pub level: Level,
    pub subject_id: String,
    pub app_id: String,
    pub os: Os,
    pub platform_code: String,
    // None for the first Label the subject ever got.
    pub from_label: Option<Label>,
    pub to_label: Label,
    pub changed_on: NaiveDate,
    pub reason: Value,
}

impl LabelHistoryRow {
    pub fn new(
        subject: &LabelSubject,
        from_label: Option<Label>,
        to_label: Label,
        changed_on: NaiveDate,
        reason: Value,
    ) -> Self {
        Self {
            level: subject.level,
            subject_id: subject.subject_id.clone(),
            app_id: subject.app_id.clone(),
            os: subject.os,
            platform_code: subject.platform_code.clone(),
            from_label,
            to_label,
            changed_on,
            reason,
        }
    }
}
