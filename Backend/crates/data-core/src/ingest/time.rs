use chrono::{DateTime, LocalResult, NaiveDate, TimeZone, Timelike};
use chrono_tz::Tz;

// Reporting Dates and Hours are Asia/Ho_Chi_Minh, which is UTC+7 all year (no DST).
pub const REPORTING_TIMEZONE: Tz = chrono_tz::Asia::Ho_Chi_Minh;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct ReportingSlot {
    pub date: NaiveDate,
    pub hour: u8,
}

// Where a source hour starts on the UTC+7 grid. `minutes_past_hour` is not zero only when the Ad Account timezone is
// not a whole number of hours away from UTC+7; the slot is then the Reporting Hour the source hour starts in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Mapped {
    pub slot: ReportingSlot,
    pub minutes_past_hour: u8,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LocalHour {
    Single(Mapped),
    // The clocks went back: the platform labels two different hours with the same local hour, in time order.
    Repeated { first: Mapped, second: Mapped },
    // The clocks went forward and this local hour never happened.
    Missing,
}

pub fn parse_timezone(name: &str) -> Option<Tz> {
    name.parse().ok()
}

pub fn map_local_hour(timezone: Tz, date: NaiveDate, hour: u8) -> LocalHour {
    let Some(local) = date.and_hms_opt(u32::from(hour), 0, 0) else {
        return LocalHour::Missing;
    };
    match timezone.from_local_datetime(&local) {
        LocalResult::Single(instant) => LocalHour::Single(to_reporting(instant)),
        LocalResult::Ambiguous(first, second) => LocalHour::Repeated {
            first: to_reporting(first),
            second: to_reporting(second),
        },
        LocalResult::None => LocalHour::Missing,
    }
}

fn to_reporting(instant: DateTime<Tz>) -> Mapped {
    let reporting = instant.with_timezone(&REPORTING_TIMEZONE);
    Mapped {
        slot: ReportingSlot {
            date: reporting.date_naive(),
            hour: reporting.hour() as u8,
        },
        minutes_past_hour: reporting.minute() as u8,
    }
}

#[cfg(test)]
mod tests {
    use chrono::{Duration, TimeZone, Timelike, Utc};

    use super::*;

    fn date(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    fn slot(text: &str, hour: u8) -> ReportingSlot {
        ReportingSlot { date: date(text), hour }
    }

    fn single(timezone: Tz, local_date: &str, hour: u8) -> ReportingSlot {
        match map_local_hour(timezone, date(local_date), hour) {
            LocalHour::Single(mapped) => {
                assert_eq!(mapped.minutes_past_hour, 0);
                mapped.slot
            }
            other => panic!("expected a single mapping for {local_date} {hour}, got {other:?}"),
        }
    }

    #[test]
    fn utc_minus_7_evening_lands_on_next_reporting_date() {
        let phoenix: Tz = "America/Phoenix".parse().unwrap();
        assert_eq!(single(phoenix, "2026-12-12", 18), slot("2026-12-13", 8));
        assert_eq!(single(phoenix, "2026-12-12", 0), slot("2026-12-12", 14));
        assert_eq!(single(phoenix, "2026-12-12", 9), slot("2026-12-12", 23));
        assert_eq!(single(phoenix, "2026-12-12", 10), slot("2026-12-13", 0));
        assert_eq!(single(phoenix, "2026-12-12", 23), slot("2026-12-13", 13));
    }

    #[test]
    fn reporting_timezone_is_the_identity() {
        assert_eq!(single(REPORTING_TIMEZONE, "2026-12-12", 23), slot("2026-12-12", 23));
        assert_eq!(single(REPORTING_TIMEZONE, "2026-12-12", 0), slot("2026-12-12", 0));
    }

    #[test]
    fn spring_forward_hour_is_missing_and_neighbours_stay_consecutive() {
        let los_angeles: Tz = "America/Los_Angeles".parse().unwrap();
        assert_eq!(single(los_angeles, "2026-03-07", 23), slot("2026-03-08", 14));
        assert_eq!(single(los_angeles, "2026-03-08", 0), slot("2026-03-08", 15));
        assert_eq!(single(los_angeles, "2026-03-08", 1), slot("2026-03-08", 16));
        assert_eq!(map_local_hour(los_angeles, date("2026-03-08"), 2), LocalHour::Missing);
        assert_eq!(single(los_angeles, "2026-03-08", 3), slot("2026-03-08", 17));
        assert_eq!(single(los_angeles, "2026-03-08", 4), slot("2026-03-08", 18));
    }

    #[test]
    fn fall_back_hour_is_repeated_and_maps_to_two_reporting_hours() {
        let los_angeles: Tz = "America/Los_Angeles".parse().unwrap();
        assert_eq!(single(los_angeles, "2026-10-31", 23), slot("2026-11-01", 13));
        assert_eq!(single(los_angeles, "2026-11-01", 0), slot("2026-11-01", 14));
        match map_local_hour(los_angeles, date("2026-11-01"), 1) {
            LocalHour::Repeated { first, second } => {
                assert_eq!(first.slot, slot("2026-11-01", 15));
                assert_eq!(second.slot, slot("2026-11-01", 16));
            }
            other => panic!("expected a repeated hour, got {other:?}"),
        }
        assert_eq!(single(los_angeles, "2026-11-01", 2), slot("2026-11-01", 17));
    }

    #[test]
    fn half_hour_offset_reports_the_minutes_past_the_hour() {
        let kolkata: Tz = "Asia/Kolkata".parse().unwrap();
        match map_local_hour(kolkata, date("2026-12-12"), 10) {
            LocalHour::Single(mapped) => {
                assert_eq!(mapped.slot, slot("2026-12-12", 11));
                assert_eq!(mapped.minutes_past_hour, 30);
            }
            other => panic!("expected a single mapping, got {other:?}"),
        }
    }

    #[test]
    fn hour_out_of_range_is_missing() {
        assert_eq!(
            map_local_hour(REPORTING_TIMEZONE, date("2026-12-12"), 24),
            LocalHour::Missing
        );
    }

    #[test]
    fn parses_iana_names_and_rejects_unknown_ones() {
        assert!(parse_timezone("America/Los_Angeles").is_some());
        assert!(parse_timezone("Etc/GMT+7").is_some());
        assert!(parse_timezone("Mars/Olympus").is_none());
        assert!(parse_timezone("").is_none());
    }

    // Walk every UTC hour around a DST change, rebuild the source hour exactly as a platform labels it (local date,
    // local hour, and which occurrence of a repeated hour) and check the mapping lands on UTC+7 of the same instant.
    // A bijection over consecutive instants means no source hour is lost and none is mapped twice.
    fn assert_every_hour_maps_to_its_own_reporting_hour(timezone: Tz, from_utc: &str, days: i64) {
        let start = Utc.from_utc_datetime(&date(from_utc).and_hms_opt(0, 0, 0).unwrap());
        let mut seen_local_hours: Vec<(NaiveDate, u32)> = Vec::new();
        let mut reporting_slots = Vec::new();
        for step in 0..(days * 24) {
            let instant = start + Duration::hours(step);
            let local = instant.with_timezone(&timezone);
            let key = (local.date_naive(), local.hour());
            let occurrence = seen_local_hours.iter().filter(|seen| **seen == key).count();
            seen_local_hours.push(key);
            let expected = instant.with_timezone(&REPORTING_TIMEZONE);
            let expected_slot = ReportingSlot {
                date: expected.date_naive(),
                hour: expected.hour() as u8,
            };
            let mapped = match map_local_hour(timezone, key.0, key.1 as u8) {
                LocalHour::Single(mapped) => mapped,
                LocalHour::Repeated { first, second } => {
                    if occurrence == 0 {
                        first
                    } else {
                        second
                    }
                }
                LocalHour::Missing => panic!("a real instant {instant} has local hour {key:?} which maps to Missing"),
            };
            assert_eq!(
                mapped.slot, expected_slot,
                "instant {instant} local {key:?} occurrence {occurrence}"
            );
            reporting_slots.push(mapped.slot);
        }
        let mut unique = reporting_slots.clone();
        unique.sort_by_key(|slot| (slot.date, slot.hour));
        unique.dedup();
        assert_eq!(
            unique.len(),
            reporting_slots.len(),
            "a reporting hour was produced twice"
        );
    }

    #[test]
    fn los_angeles_dst_start_2026_03_08_maps_every_source_hour_once() {
        let los_angeles: Tz = "America/Los_Angeles".parse().unwrap();
        assert_every_hour_maps_to_its_own_reporting_hour(los_angeles, "2026-03-07", 4);
    }

    #[test]
    fn los_angeles_dst_end_2026_11_01_maps_every_source_hour_once() {
        let los_angeles: Tz = "America/Los_Angeles".parse().unwrap();
        assert_every_hour_maps_to_its_own_reporting_hour(los_angeles, "2026-10-31", 4);
    }

    #[test]
    fn whole_year_of_los_angeles_hours_is_a_bijection() {
        let los_angeles: Tz = "America/Los_Angeles".parse().unwrap();
        assert_every_hour_maps_to_its_own_reporting_hour(los_angeles, "2026-01-01", 365);
    }
}
