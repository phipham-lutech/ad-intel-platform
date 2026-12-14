use crate::ingest::sink::SinkError;

// What can go wrong inside one write: the database refused or failed, or the writer built something the contract does
// not accept (a bug, never a property of the data).
#[derive(Debug)]
pub(super) enum Failure {
    Database(sqlx::Error),
    Invalid(String),
}

impl From<sqlx::Error> for Failure {
    fn from(err: sqlx::Error) -> Self {
        Self::Database(err)
    }
}

// SQLSTATE of a batch that can never be stored: data exceptions (class 22) and a violated NOT NULL, foreign key or
// check constraint. Unique violations, deadlocks, serialization failures, a lost connection or a full pool may pass, so
// those leave the message pending.
const REJECTING_STATES: [&str; 3] = ["23502", "23503", "23514"];

fn rejects(err: &sqlx::Error) -> bool {
    let Some(code) = err.as_database_error().and_then(|database| database.code()) else {
        return false;
    };
    code.starts_with("22") || REJECTING_STATES.contains(&code.as_ref())
}

impl Failure {
    pub(super) fn into_sink(self) -> SinkError {
        match self {
            Self::Database(err) if rejects(&err) => SinkError::Rejected(err.to_string()),
            Self::Database(err) => SinkError::Transient(err.to_string()),
            Self::Invalid(detail) => SinkError::Rejected(detail),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_that_are_not_database_errors_may_pass() {
        let transient = Failure::Database(sqlx::Error::PoolTimedOut).into_sink();
        assert!(matches!(transient, SinkError::Transient(_)));
    }

    #[test]
    fn an_invalid_value_is_rejected() {
        assert!(matches!(
            Failure::Invalid("x".to_owned()).into_sink(),
            SinkError::Rejected(_)
        ));
    }
}
