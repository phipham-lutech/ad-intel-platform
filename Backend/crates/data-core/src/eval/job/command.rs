use chrono::{NaiveDate, Utc};
use sqlx::postgres::PgPoolOptions;
use sqlx::types::Uuid;

use super::run::{RunSettings, SkipReason, run_evaluation};
use crate::ingest::time::REPORTING_TIMEZONE;
use crate::writer::config::revision_window_days_from;

pub const EVALUATE_COMMAND: &str = "evaluate";

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct EvaluateArgs {
    pub date: Option<NaiveDate>,
    pub apps: Vec<Uuid>,
}

// `evaluate [--date=YYYY-MM-DD] [--app=<uuid>]...`; `--date 2026-12-14` is read the same as `--date=2026-12-14`. The
// date is the Reporting Date to evaluate and defaults to today in the reporting time zone.
pub fn parse_args<S: AsRef<str>>(args: impl IntoIterator<Item = S>) -> Result<EvaluateArgs, String> {
    let mut parsed = EvaluateArgs::default();
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        let arg = arg.as_ref();
        let (name, inline) = match arg.split_once('=') {
            Some((name, value)) => (name, Some(value.to_owned())),
            None => (arg, None),
        };
        if name != "--date" && name != "--app" {
            return Err(format!("unknown argument '{arg}'"));
        }
        let value = match inline {
            Some(value) => value,
            None => args
                .next()
                .map(|value| value.as_ref().to_owned())
                .ok_or_else(|| format!("{name} needs a value"))?,
        };
        if name == "--date" {
            parsed.date = Some(
                NaiveDate::parse_from_str(&value, "%Y-%m-%d")
                    .map_err(|_| format!("'{value}' is not a date as YYYY-MM-DD"))?,
            );
        } else {
            parsed.apps.push(
                value
                    .parse()
                    .map_err(|_| format!("'{value}' is not an app id (uuid)"))?,
            );
        }
    }
    Ok(parsed)
}

// Runs the daily Evaluation once, without waiting for a cohort-maturity event, and returns a one-paragraph summary.
pub async fn run_evaluate(database_url: &str, args: EvaluateArgs) -> Result<String, String> {
    let pool = PgPoolOptions::new()
        .max_connections(2)
        .connect(database_url)
        .await
        .map_err(|error| format!("cannot connect to Postgres: {error}"))?;
    let now = Utc::now();
    let date = args
        .date
        .unwrap_or_else(|| now.with_timezone(&REPORTING_TIMEZONE).date_naive());
    let settings = RunSettings {
        revision_window_days: revision_window_days_from(|key: &str| std::env::var(key).ok()),
        ..RunSettings::default()
    };
    let only = (!args.apps.is_empty()).then_some(args.apps.as_slice());
    let summary = run_evaluation(&pool, date, now, only, &settings)
        .await
        .map_err(|error| error.to_string())?;
    let skipped: Vec<String> = summary
        .skipped
        .iter()
        .map(|skipped| match &skipped.reason {
            SkipReason::InvalidFormula(detail) => format!("{}: {detail}", skipped.app_id),
        })
        .collect();
    Ok(format!(
        "evaluated {date}: {} scopes, {} evaluations, {} label changes, {} skipped{}",
        summary.scopes_evaluated,
        summary.evaluations,
        summary.label_changes,
        skipped.len(),
        skipped.iter().map(|line| format!("\n  {line}")).collect::<String>()
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_arguments_mean_today_and_every_app() {
        assert_eq!(parse_args(Vec::<String>::new()), Ok(EvaluateArgs::default()));
    }

    #[test]
    fn a_date_and_apps_are_read_with_or_without_an_equals_sign() {
        let app = "00000000-0000-0000-0000-0000000000a1";

        let parsed = parse_args(["--date", "2026-12-14", &format!("--app={app}")]).unwrap();

        assert_eq!(parsed.date, NaiveDate::from_ymd_opt(2026, 12, 14));
        assert_eq!(parsed.apps, vec![app.parse::<Uuid>().unwrap()]);
        assert_eq!(parse_args(["--date=2026-12-14"]).unwrap().date, parsed.date);
    }

    #[test]
    fn a_bad_argument_is_named() {
        assert!(parse_args(["--date=14/12"]).unwrap_err().contains("14/12"));
        assert!(parse_args(["--app=nope"]).unwrap_err().contains("nope"));
        assert!(parse_args(["--date"]).unwrap_err().contains("needs a value"));
        assert!(parse_args(["--force"]).unwrap_err().contains("--force"));
    }
}
