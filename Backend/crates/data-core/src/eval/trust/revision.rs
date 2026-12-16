use rust_decimal::Decimal;

use crate::metrics::Derived;

const PERCENT: Decimal = Decimal::from_parts(100, 0, 0, false, 0);

// One row of spend_revisions: what a day's Spend was before and after a later sync.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SpendRevision {
    pub old_spend_usd: Decimal,
    pub new_spend_usd: Decimal,
}

impl SpendRevision {
    pub fn adjustment(&self) -> Option<Decimal> {
        self.new_spend_usd.checked_sub(self.old_spend_usd)
    }
}

// 100 x (1 - |net adjustment of the revision window| / Spend of the revision window), clamped to 0-100. The
// adjustment is the signed sum of the revisions, as the spec defines it. No Spend in the window means there is nothing
// to compare against, so the result is None.
pub fn revision_stability(spend_window_usd: Decimal, revisions: &[SpendRevision]) -> Derived {
    if spend_window_usd <= Decimal::ZERO {
        return Derived::None;
    }
    let net = revisions
        .iter()
        .try_fold(Decimal::ZERO, |sum, revision| sum.checked_add(revision.adjustment()?));
    let Some(net) = net else {
        return Derived::Value(Decimal::ZERO);
    };
    let share = net
        .abs()
        .checked_div(spend_window_usd)
        .and_then(|ratio| ratio.checked_mul(PERCENT));
    match share {
        Some(share) => Derived::Value((PERCENT - share).clamp(Decimal::ZERO, PERCENT)),
        None => Derived::Value(Decimal::ZERO),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    fn revision(old: &str, new: &str) -> SpendRevision {
        SpendRevision {
            old_spend_usd: d(old),
            new_spend_usd: d(new),
        }
    }

    #[test]
    fn no_revisions_is_fully_stable() {
        assert_eq!(revision_stability(d("1000"), &[]), Derived::Value(d("100")));
    }

    #[test]
    fn a_five_percent_net_adjustment_scores_95() {
        assert_eq!(
            revision_stability(d("1000"), &[revision("400", "430"), revision("200", "220")]),
            Derived::Value(d("95"))
        );
    }

    #[test]
    fn upward_and_downward_adjustments_use_the_absolute_net() {
        let down = revision_stability(d("1000"), &[revision("500", "450")]);
        let up = revision_stability(d("1000"), &[revision("450", "500")]);

        assert_eq!(down, Derived::Value(d("95")));
        assert_eq!(up, down);
    }

    #[test]
    fn opposite_adjustments_offset_each_other() {
        assert_eq!(
            revision_stability(d("1000"), &[revision("100", "300"), revision("300", "100")]),
            Derived::Value(d("100"))
        );
    }

    #[test]
    fn an_adjustment_larger_than_the_spend_is_clamped_to_zero() {
        assert_eq!(
            revision_stability(d("100"), &[revision("0", "250")]),
            Derived::Value(Decimal::ZERO)
        );
    }

    #[test]
    fn the_result_never_exceeds_one_hundred() {
        let value = revision_stability(d("100"), &[revision("5", "5")]).value().unwrap();

        assert_eq!(value, d("100"));
    }

    #[test]
    fn no_spend_has_no_revision_stability() {
        assert_eq!(revision_stability(Decimal::ZERO, &[revision("0", "5")]), Derived::None);
        assert_eq!(revision_stability(d("-3"), &[]), Derived::None);
    }
}
