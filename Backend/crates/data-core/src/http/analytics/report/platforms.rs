use std::collections::{BTreeMap, BTreeSet};

use chrono::NaiveDate;

use super::super::delivery::{DayDelivery, DayPlatformDelivery, DeliveryCell};

// Delivery by day with the Ad Platforms behind it. Hook views are counted differently per Ad Platform (Meta 3 s,
// TikTok 2 s), so a Hook Rate over a day or a range that mixes platforms would blend two definitions: those days and
// ranges are `mixed`, and their Hook Rate is not defined (the Spend, clicks and installs still add up).
#[derive(Debug, Default)]
pub struct ByPlatform {
    pub days: BTreeMap<NaiveDate, DeliveryCell>,
    mixed_days: BTreeSet<NaiveDate>,
    platforms: BTreeMap<String, DeliveryCell>,
}

impl ByPlatform {
    // A Campaign runs on one Ad Platform, so nothing is ever mixed.
    pub fn of_one_platform(rows: Vec<DayDelivery>) -> Self {
        Self {
            days: rows.into_iter().map(|row| (row.reporting_date, row.cell)).collect(),
            ..Self::default()
        }
    }

    pub fn fold(rows: Vec<DayPlatformDelivery>) -> Self {
        let mut split = Self::default();
        let mut on_day: BTreeMap<NaiveDate, usize> = BTreeMap::new();
        for row in rows {
            split
                .days
                .entry(row.reporting_date)
                .or_insert(DeliveryCell::EMPTY)
                .merge(&row.cell);
            split
                .platforms
                .entry(row.platform_code)
                .or_insert(DeliveryCell::EMPTY)
                .merge(&row.cell);
            *on_day.entry(row.reporting_date).or_default() += 1;
        }
        split.mixed_days = on_day
            .into_iter()
            .filter(|(_, count)| *count > 1)
            .map(|(day, _)| day)
            .collect();
        split
    }

    pub fn is_mixed_on(&self, day: &NaiveDate) -> bool {
        self.mixed_days.contains(day)
    }

    pub fn is_mixed(&self) -> bool {
        self.platforms.len() > 1
    }

    pub fn platforms(&self) -> &BTreeMap<String, DeliveryCell> {
        &self.platforms
    }
}

#[cfg(test)]
mod tests {
    use rust_decimal::Decimal;

    use super::*;

    fn day(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    fn row(date: &str, platform: &str, spend: i64) -> DayPlatformDelivery {
        DayPlatformDelivery {
            reporting_date: day(date),
            platform_code: platform.to_owned(),
            cell: DeliveryCell {
                spend_usd: Decimal::from(spend),
                impressions: Decimal::from(100),
                hook_views: Some(Decimal::from(10)),
                ..DeliveryCell::EMPTY
            },
        }
    }

    #[test]
    fn days_are_summed_over_platforms_and_only_days_with_two_platforms_are_mixed() {
        let split = ByPlatform::fold(vec![
            row("2026-12-01", "meta", 10),
            row("2026-12-02", "meta", 20),
            row("2026-12-02", "tiktok", 5),
        ]);

        assert_eq!(split.days[&day("2026-12-02")].spend_usd, Decimal::from(25));
        assert_eq!(split.days[&day("2026-12-02")].hook_views, Some(Decimal::from(20)));
        assert!(!split.is_mixed_on(&day("2026-12-01")));
        assert!(split.is_mixed_on(&day("2026-12-02")));
        assert!(split.is_mixed());
        assert_eq!(split.platforms()["meta"].spend_usd, Decimal::from(30));
    }

    #[test]
    fn one_platform_on_every_day_is_never_mixed() {
        let split = ByPlatform::fold(vec![row("2026-12-01", "meta", 10), row("2026-12-02", "meta", 20)]);

        assert!(!split.is_mixed());
        assert!(!split.is_mixed_on(&day("2026-12-02")));
    }
}
