// `data-core rebuild-creative-rollup [--from=YYYY-MM-DD] [--to=YYYY-MM-DD]`: recomputes agg_creative_daily from the
// facts and the current Creative links, over the given Reporting Dates or over all history. It is the repair for rows
// that went stale before link changes were queued (see `relink`). It writes only agg_creative_daily, takes the same
// advisory lock as every rollup pass, and a second run changes nothing.

use std::sync::Arc;

use chrono::NaiveDate;
use sqlx::postgres::PgPoolOptions;

use super::{NoCostExportCache, Rollup};

pub const REBUILD_CREATIVE_COMMAND: &str = "rebuild-creative-rollup";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct RebuildRange {
    pub from: Option<NaiveDate>,
    pub to: Option<NaiveDate>,
}

pub fn parse_range<S: AsRef<str>>(args: impl IntoIterator<Item = S>) -> Result<RebuildRange, String> {
    let mut range = RebuildRange::default();
    for arg in args {
        let arg = arg.as_ref();
        let date = |value: &str| {
            NaiveDate::parse_from_str(value, "%Y-%m-%d").map_err(|_| format!("'{arg}' is not a date as YYYY-MM-DD"))
        };
        if let Some(value) = arg.strip_prefix("--from=") {
            range.from = Some(date(value)?);
        } else if let Some(value) = arg.strip_prefix("--to=") {
            range.to = Some(date(value)?);
        } else {
            return Err(format!("unknown argument '{arg}'"));
        }
    }
    if let (Some(from), Some(to)) = (range.from, range.to)
        && from > to
    {
        return Err("--from is after --to".to_owned());
    }
    Ok(range)
}

pub async fn run_rebuild_creative(database_url: &str, range: RebuildRange) -> Result<String, String> {
    let pool = PgPoolOptions::new()
        .max_connections(2)
        .connect(database_url)
        .await
        .map_err(|err| format!("cannot connect to Postgres: {err}"))?;
    let rollup = Rollup::new(pool, Arc::new(NoCostExportCache));
    let bounds = match (range.from, range.to) {
        (Some(from), Some(to)) => Some((from, to)),
        (from, to) => rollup
            .creative_history_bounds()
            .await
            .map_err(|err| err.to_string())?
            .map(|(first, last)| (from.unwrap_or(first), to.unwrap_or(last))),
    };
    let Some((from, to)) = bounds else {
        return Ok("agg_creative_daily: no facts and no rows, nothing to rebuild".to_owned());
    };
    let report = rollup
        .rebuild_creative_dates(from, to)
        .await
        .map_err(|err| err.to_string())?;
    Ok(format!(
        "agg_creative_daily {from}..{to}: {} rows written, {} removed",
        report.creative_daily.written, report.creative_daily.removed
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    #[test]
    fn no_arguments_mean_all_history() {
        assert_eq!(parse_range(Vec::<String>::new()), Ok(RebuildRange::default()));
    }

    #[test]
    fn from_and_to_narrow_the_range() {
        let range = parse_range(["--from=2026-11-01", "--to=2026-11-30"]).unwrap();
        assert_eq!(
            (range.from, range.to),
            (Some(day("2026-11-01")), Some(day("2026-11-30")))
        );
    }

    #[test]
    fn bad_dates_unknown_flags_and_inverted_ranges_are_rejected() {
        assert!(parse_range(["--from=yesterday"]).is_err());
        assert!(parse_range(["--since=2026-11-01"]).is_err());
        assert!(parse_range(["--from=2026-12-01", "--to=2026-11-01"]).is_err());
    }
}
