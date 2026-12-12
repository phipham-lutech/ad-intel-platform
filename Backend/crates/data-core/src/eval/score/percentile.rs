use rust_decimal::Decimal;

use super::peer::MIN_PEER_SIZE;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Direction {
    HigherIsBetter,
    LowerIsBetter,
}

const PERCENT: Decimal = Decimal::from_parts(100, 0, 0, false, 0);

// Percent rank (0-100) of every defined value among the defined values of its Peer Group. Equal values share the
// average of the ranks they span, so identical peers all land on 50. The best value is 100 and the worst is 0 in the
// given direction. Missing values stay None and are not counted; with fewer than MIN_PEER_SIZE defined values nobody
// is ranked.
pub fn percentile_ranks(values: &[Option<Decimal>], direction: Direction) -> Vec<Option<Decimal>> {
    let mut sorted: Vec<Decimal> = values.iter().flatten().copied().collect();
    let count = sorted.len();
    if count < MIN_PEER_SIZE {
        return vec![None; values.len()];
    }
    sorted.sort_unstable();
    let span = Decimal::from(2 * (count - 1));
    values
        .iter()
        .map(|value| {
            let value = (*value)?;
            let below = sorted.partition_point(|other| *other < value);
            let not_above = sorted.partition_point(|other| *other <= value);
            let equal = not_above - below;
            let worse = match direction {
                Direction::HigherIsBetter => below,
                Direction::LowerIsBetter => count - not_above,
            };
            let doubled_rank = Decimal::from(2 * worse + equal - 1);
            PERCENT.checked_mul(doubled_rank)?.checked_div(span)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    fn defined(values: &[&str]) -> Vec<Option<Decimal>> {
        values.iter().map(|text| Some(d(text))).collect()
    }

    fn ranks(values: &[Option<Decimal>], direction: Direction) -> Vec<Option<String>> {
        percentile_ranks(values, direction)
            .into_iter()
            .map(|rank| rank.map(|value| value.normalize().to_string()))
            .collect()
    }

    fn strings(values: &[&str]) -> Vec<Option<String>> {
        values.iter().map(|text| Some((*text).to_string())).collect()
    }

    #[test]
    fn distinct_values_are_spread_from_zero_to_one_hundred() {
        let values = defined(&["30", "10", "50", "20", "40"]);

        assert_eq!(
            ranks(&values, Direction::HigherIsBetter),
            strings(&["50", "0", "100", "25", "75"])
        );
    }

    #[test]
    fn lower_is_better_mirrors_the_ranking() {
        let values = defined(&["30", "10", "50", "20", "40"]);

        assert_eq!(
            ranks(&values, Direction::LowerIsBetter),
            strings(&["50", "100", "0", "75", "25"])
        );
    }

    #[test]
    fn ties_share_the_average_of_the_ranks_they_span() {
        let values = defined(&["1", "2", "2", "3", "4"]);

        assert_eq!(
            ranks(&values, Direction::HigherIsBetter),
            strings(&["0", "37.5", "37.5", "75", "100"])
        );
        assert_eq!(
            ranks(&values, Direction::LowerIsBetter),
            strings(&["100", "62.5", "62.5", "25", "0"])
        );
    }

    #[test]
    fn identical_values_all_rank_fifty() {
        let values = defined(&["7", "7", "7", "7", "7", "7"]);

        assert_eq!(ranks(&values, Direction::HigherIsBetter), strings(&["50"; 6]));
    }

    #[test]
    fn fewer_than_five_defined_values_are_not_ranked() {
        let values = defined(&["1", "2", "3", "4"]);

        assert_eq!(percentile_ranks(&values, Direction::HigherIsBetter), vec![None; 4]);
    }

    #[test]
    fn missing_values_are_skipped_and_do_not_count_toward_the_minimum() {
        let mut values = defined(&["1", "2", "3", "4"]);
        values.insert(2, None);
        assert_eq!(percentile_ranks(&values, Direction::HigherIsBetter), vec![None; 5]);

        values.push(Some(d("5")));
        let ranked = ranks(&values, Direction::HigherIsBetter);
        assert_eq!(ranked[2], None);
        assert_eq!(ranked[0], Some("0".to_string()));
        assert_eq!(ranked[5], Some("100".to_string()));
    }

    #[test]
    fn every_rank_stays_inside_zero_to_one_hundred() {
        let values = defined(&["-3", "0", "0", "2.5", "2.5", "2.5", "9", "1000"]);

        for direction in [Direction::HigherIsBetter, Direction::LowerIsBetter] {
            for rank in percentile_ranks(&values, direction).into_iter().flatten() {
                assert!(rank >= Decimal::ZERO && rank <= PERCENT, "{rank}");
            }
        }
    }

    #[test]
    fn an_empty_slice_gives_an_empty_result() {
        assert!(percentile_ranks(&[], Direction::HigherIsBetter).is_empty());
    }
}
