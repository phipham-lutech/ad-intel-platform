use std::cmp::Ordering;
use std::collections::BTreeMap;

use super::{Tally, Traits, UNKNOWN, Unit};

#[derive(Debug, Clone)]
pub struct Row {
    pub attribute: &'static str,
    pub value: String,
    pub tally: Tally,
}

#[derive(Debug, Clone)]
pub struct Performance {
    pub total: Tally,
    pub rows: Vec<Row>,
}

// Attribute Performance: per Attribute, every unit falls in the group of its Creative's trusted value or in unknown,
// so the rows of one Attribute always add up to the total. Rows come Attribute by Attribute in the order asked, values
// by Spend (highest first), unknown last on a tie.
pub fn perform(units: &[Unit], traits: &Traits, attributes: &[&'static str]) -> Performance {
    let mut total = Tally::default();
    for unit in units {
        total.add(unit);
    }
    let mut rows = Vec::new();
    for &attribute in attributes {
        let mut groups: BTreeMap<&str, Tally> = BTreeMap::new();
        for unit in units {
            groups
                .entry(traits.value(unit.creative_id, attribute))
                .or_default()
                .add(unit);
        }
        let mut found: Vec<Row> = groups
            .into_iter()
            .map(|(value, tally)| Row {
                attribute,
                value: value.to_owned(),
                tally,
            })
            .collect();
        found.sort_by(by_spend);
        rows.extend(found);
    }
    Performance { total, rows }
}

fn by_spend(left: &Row, right: &Row) -> Ordering {
    right
        .tally
        .spend()
        .cmp(&left.tally.spend())
        .then_with(|| (left.value == UNKNOWN).cmp(&(right.value == UNKNOWN)))
        .then_with(|| left.value.cmp(&right.value))
}

#[cfg(test)]
mod tests {
    use super::super::UNKNOWN;
    use super::super::tests::{d, id, reading, unit, video};
    use super::*;
    use crate::eval::lift::AttributeSource;
    use crate::metrics::{Derived, Reading};

    fn row<'a>(performance: &'a Performance, attribute: &str, value: &str) -> &'a Tally {
        &performance
            .rows
            .iter()
            .find(|row| row.attribute == attribute && row.value == value)
            .unwrap_or_else(|| panic!("no row {attribute}={value}"))
            .tally
    }

    fn scenario() -> Performance {
        let units = [
            video(unit(1, "100", 10_000, 100, Some((20, "150"))), 3_000),
            unit(2, "50", 5_000, 25, None),
            video(unit(3, "50", 5_000, 50, Some((10, "25"))), 1_000),
        ];
        let traits = Traits::from_readings([
            (id(1), reading("hook_type", "cliffhanger", AttributeSource::Manual, "1")),
            (id(2), reading("hook_type", "cliffhanger", AttributeSource::Ai, "0.95")),
            (id(3), reading("hook_type", "conflict", AttributeSource::Ai, "0.6")),
            (id(1), reading("hook_seconds", "1.5", AttributeSource::Naming, "0.95")),
        ]);
        perform(&units, &traits, &["hook_type", "hook_seconds"])
    }

    #[test]
    fn every_attribute_splits_the_whole_scope_into_values_and_unknown() {
        let performance = scenario();
        let order: Vec<(&str, &str)> = performance
            .rows
            .iter()
            .map(|row| (row.attribute, row.value.as_str()))
            .collect();
        assert_eq!(
            order,
            [
                ("hook_type", "cliffhanger"),
                ("hook_type", UNKNOWN),
                ("hook_seconds", "1-2"),
                ("hook_seconds", UNKNOWN),
            ],
            "Attributes in the order asked, values by Spend, unknown last on a tie"
        );
        assert_eq!(performance.total.creatives(), 3);
        assert_eq!(performance.total.spend(), d("200"));
        for attribute in ["hook_type", "hook_seconds"] {
            let spend: rust_decimal::Decimal = performance
                .rows
                .iter()
                .filter(|row| row.attribute == attribute)
                .map(|row| row.tally.spend())
                .sum();
            assert_eq!(spend, d("200"), "{attribute} rows add up to the scope");
        }
    }

    #[test]
    fn ratios_divide_the_summed_numerators_and_denominators() {
        let performance = scenario();
        let cliffhanger = row(&performance, "hook_type", "cliffhanger");
        assert_eq!(cliffhanger.creatives(), 2);
        assert_eq!(cliffhanger.spend(), d("150"));
        assert_eq!(cliffhanger.share_of(&performance.total), Derived::Value(d("0.75")));
        assert_eq!(cliffhanger.impressions(), d("15000"));
        assert_eq!(cliffhanger.cpm(), Derived::Value(d("10")));
        assert_eq!(cliffhanger.ctr(), Derived::Value(d("125") / d("15000")));
        assert_eq!(cliffhanger.installs(), Reading::Known(d("20")));
        // Only Creative 1 has Cohort rows: CPI, IPM and ROAS divide by its Spend and impressions alone.
        assert_eq!(cliffhanger.cpi(), Derived::Value(d("5")));
        assert_eq!(cliffhanger.ipm(), Derived::Value(d("2")));
        assert_eq!(cliffhanger.roas(), Derived::Value(d("1.5")));
        assert_eq!(cliffhanger.roas_coverage(), Derived::Value(d("100") / d("150")));
        assert_eq!(
            cliffhanger.hook_rate(),
            Derived::Value(d("30")),
            "the image unit stays out of Hook Rate"
        );

        let total = &performance.total;
        assert_eq!(total.roas(), Derived::Value(d("175") / d("150")));
        assert_eq!(total.roas_coverage(), Derived::Value(d("0.75")));
        assert_eq!(total.hook_rate(), Derived::Value(d("26.666666666666666666666666667")));
    }

    #[test]
    fn a_group_without_cohort_rows_has_pending_roas_and_zero_coverage() {
        let units = [unit(1, "80", 4_000, 40, None)];
        let traits = Traits::from_readings([(id(1), reading("format", "film", AttributeSource::Manual, "1"))]);
        let performance = perform(&units, &traits, &["format"]);
        let film = row(&performance, "format", "film");
        assert_eq!(film.roas(), Derived::Pending);
        assert_eq!(film.cpi(), Derived::Pending);
        assert_eq!(film.installs(), Reading::Pending);
        assert_eq!(film.roas_coverage(), Derived::Value(d("0")));
        assert_eq!(film.hook_rate(), Derived::None, "no video, no Hook Rate");
        assert_eq!(performance.rows.len(), 1, "no unknown row when every unit has a value");
    }

    #[test]
    fn an_empty_scope_has_no_rows_and_no_share() {
        let performance = perform(&[], &Traits::default(), &["format"]);
        assert!(performance.rows.is_empty());
        assert_eq!(performance.total.spend(), d("0"));
        assert_eq!(performance.total.share_of(&performance.total), Derived::None);
    }
}
