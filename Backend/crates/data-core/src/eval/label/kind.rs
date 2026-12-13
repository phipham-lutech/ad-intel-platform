use std::fmt;
use std::str::FromStr;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Label {
    Learning,
    Candidate,
    Winner,
    Underperform,
    Fatigued,
}

impl Label {
    pub const ALL: [Self; 5] = [
        Self::Learning,
        Self::Candidate,
        Self::Winner,
        Self::Underperform,
        Self::Fatigued,
    ];

    // The text stored in evaluations.label and label_history.from_label / to_label.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Learning => "learning",
            Self::Candidate => "candidate",
            Self::Winner => "winner",
            Self::Underperform => "underperform",
            Self::Fatigued => "fatigued",
        }
    }
}

impl fmt::Display for Label {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnknownLabel(pub String);

impl fmt::Display for UnknownLabel {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "unknown label '{}'", self.0)
    }
}

impl std::error::Error for UnknownLabel {}

impl FromStr for Label {
    type Err = UnknownLabel;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        Self::ALL
            .into_iter()
            .find(|label| label.as_str() == text)
            .ok_or_else(|| UnknownLabel(text.to_owned()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_label_round_trips_through_its_stored_text() {
        for label in Label::ALL {
            assert_eq!(label.as_str().parse::<Label>(), Ok(label));
            assert_eq!(label.to_string(), label.as_str());
        }
    }

    #[test]
    fn an_unknown_text_is_rejected() {
        assert_eq!("mature".parse::<Label>(), Err(UnknownLabel("mature".to_owned())));
        assert_eq!("Winner".parse::<Label>(), Err(UnknownLabel("Winner".to_owned())));
    }
}
