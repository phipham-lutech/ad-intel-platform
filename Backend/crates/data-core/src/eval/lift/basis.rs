use crate::eval::label::Label;

// What a Lift row counts as a win, and so which Evaluations it may be built from (spec 7.5). The two bases are never
// pooled: a Creative with Adjust data counts only towards `Mmp`, a platform-only Creative only towards `PlatformOnly`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Basis {
    // Evaluations backed by Adjust: a win is a winner.
    Mmp,
    // Platform-only Evaluations never exceed candidate, so a candidate is counted as the win.
    PlatformOnly,
}

impl Basis {
    pub fn of_evaluation(platform_only: bool) -> Self {
        if platform_only { Self::PlatformOnly } else { Self::Mmp }
    }

    // The text stored in lift_results.basis.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Mmp => "mmp",
            Self::PlatformOnly => "platform_only",
        }
    }

    pub fn counts_as_win(self, label: Label) -> bool {
        match self {
            Self::Mmp => label == Label::Winner,
            Self::PlatformOnly => label == Label::Candidate,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_evaluation_picks_its_basis_from_the_platform_only_flag() {
        assert_eq!(Basis::of_evaluation(false), Basis::Mmp);
        assert_eq!(Basis::of_evaluation(true), Basis::PlatformOnly);
    }

    #[test]
    fn mmp_counts_only_winners_and_platform_only_counts_candidates() {
        let wins = |basis: Basis| {
            Label::ALL
                .into_iter()
                .filter(|label| basis.counts_as_win(*label))
                .collect::<Vec<_>>()
        };
        assert_eq!(wins(Basis::Mmp), vec![Label::Winner]);
        assert_eq!(wins(Basis::PlatformOnly), vec![Label::Candidate]);
    }

    #[test]
    fn the_stored_text_matches_the_lift_results_check() {
        assert_eq!(Basis::Mmp.as_str(), "mmp");
        assert_eq!(Basis::PlatformOnly.as_str(), "platform_only");
    }
}
