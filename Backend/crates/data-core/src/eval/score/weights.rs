use std::error::Error;
use std::fmt;
use std::str::FromStr;

use rust_decimal::Decimal;
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Component {
    Rev,
    Acq,
    Conv,
    Ret,
    Stab,
    Trust,
}

impl Component {
    pub const ALL: [Self; 6] = [Self::Rev, Self::Acq, Self::Conv, Self::Ret, Self::Stab, Self::Trust];

    pub fn key(self) -> &'static str {
        match self {
            Self::Rev => "rev",
            Self::Acq => "acq",
            Self::Conv => "conv",
            Self::Ret => "ret",
            Self::Stab => "stab",
            Self::Trust => "trust",
        }
    }

    fn index(self) -> usize {
        match self {
            Self::Rev => 0,
            Self::Acq => 1,
            Self::Conv => 2,
            Self::Ret => 3,
            Self::Stab => 4,
            Self::Trust => 5,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WeightsError {
    NotAnObject,
    MissingKey(&'static str),
    UnknownKey(String),
    NotANumber(Component),
    Negative(Component),
    SumNotOne(Decimal),
    NothingToWeigh,
}

impl fmt::Display for WeightsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotAnObject => write!(f, "weights must be a JSON object"),
            Self::MissingKey(key) => write!(f, "weights has no key {key}"),
            Self::UnknownKey(key) => write!(f, "weights has an unknown key {key}"),
            Self::NotANumber(component) => write!(f, "weight {} is not a number", component.key()),
            Self::Negative(component) => write!(f, "weight {} is negative", component.key()),
            Self::SumNotOne(total) => write!(f, "weights sum to {total}, not 1"),
            Self::NothingToWeigh => write!(f, "no component is available to carry the weight"),
        }
    }
}

impl Error for WeightsError {}

// The six Component Score weights of a Formula Version (formula_versions.weights). Non-negative, summing to 1; the
// same tolerance as the database check is accepted on input.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Weights {
    values: [Decimal; 6],
}

const SUM_TOLERANCE: Decimal = Decimal::from_parts(1, 0, 0, false, 4);

impl Weights {
    pub fn new(
        rev: Decimal,
        acq: Decimal,
        conv: Decimal,
        ret: Decimal,
        stab: Decimal,
        trust: Decimal,
    ) -> Result<Self, WeightsError> {
        let weights = Self {
            values: [rev, acq, conv, ret, stab, trust],
        };
        for component in Component::ALL {
            if weights.get(component).is_sign_negative() && !weights.get(component).is_zero() {
                return Err(WeightsError::Negative(component));
            }
        }
        let total = weights.total();
        if (total - Decimal::ONE).abs() >= SUM_TOLERANCE {
            return Err(WeightsError::SumNotOne(total));
        }
        Ok(weights)
    }

    // rev 0.35, acq 0.20, conv 0.15, ret 0.10, stab 0.10, trust 0.10.
    pub fn spec_default() -> Self {
        Self {
            values: [
                Decimal::new(35, 2),
                Decimal::new(20, 2),
                Decimal::new(15, 2),
                Decimal::new(10, 2),
                Decimal::new(10, 2),
                Decimal::new(10, 2),
            ],
        }
    }

    // Reads the stored weights object: exactly the keys rev, acq, conv, ret, stab and trust, all numbers.
    pub fn from_json(value: &Value) -> Result<Self, WeightsError> {
        let object = value.as_object().ok_or(WeightsError::NotAnObject)?;
        if let Some(unknown) = object
            .keys()
            .find(|key| Component::ALL.iter().all(|component| component.key() != *key))
        {
            return Err(WeightsError::UnknownKey(unknown.clone()));
        }
        let mut values = [Decimal::ZERO; 6];
        for component in Component::ALL {
            let entry = object
                .get(component.key())
                .ok_or(WeightsError::MissingKey(component.key()))?;
            let number = entry.as_number().ok_or(WeightsError::NotANumber(component))?;
            let parsed = Decimal::from_str(&number.to_string())
                .or_else(|_| Decimal::from_scientific(&number.to_string()))
                .map_err(|_| WeightsError::NotANumber(component))?;
            values[component.index()] = parsed;
        }
        let [rev, acq, conv, ret, stab, trust] = values;
        Self::new(rev, acq, conv, ret, stab, trust)
    }

    pub fn get(&self, component: Component) -> Decimal {
        self.values[component.index()]
    }

    pub fn total(&self) -> Decimal {
        self.values.iter().sum()
    }

    // Keeps the weight of every available component and hands the weight of the others out in equal shares to the
    // available components that carry weight (all available ones when none does). The residue of the division is
    // added to the heaviest recipient, so the result always sums to exactly 1.
    pub fn redistribute(&self, available: &[Component]) -> Result<Self, WeightsError> {
        if available.is_empty() {
            return Err(WeightsError::NothingToWeigh);
        }
        let mut next = [Decimal::ZERO; 6];
        let mut pool = Decimal::ZERO;
        for component in Component::ALL {
            if available.contains(&component) {
                next[component.index()] = self.get(component);
            } else {
                pool += self.get(component);
            }
        }
        let weighted: Vec<Component> = Component::ALL
            .into_iter()
            .filter(|component| available.contains(component) && !self.get(*component).is_zero())
            .collect();
        let recipients: Vec<Component> = if weighted.is_empty() {
            Component::ALL
                .into_iter()
                .filter(|component| available.contains(component))
                .collect()
        } else {
            weighted
        };
        let share = pool
            .checked_div(Decimal::from(recipients.len()))
            .ok_or(WeightsError::NothingToWeigh)?;
        for component in &recipients {
            next[component.index()] += share;
        }
        let residue = Decimal::ONE - next.iter().sum::<Decimal>();
        let heaviest = recipients
            .iter()
            .copied()
            .reduce(|best, candidate| {
                if next[candidate.index()] > next[best.index()] {
                    candidate
                } else {
                    best
                }
            })
            .ok_or(WeightsError::NothingToWeigh)?;
        next[heaviest.index()] += residue;
        Ok(Self { values: next })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    #[test]
    fn the_spec_default_sums_to_one() {
        let weights = Weights::spec_default();

        assert_eq!(weights.total(), Decimal::ONE);
        assert_eq!(weights.get(Component::Rev), d("0.35"));
        assert_eq!(weights.get(Component::Trust), d("0.10"));
    }

    #[test]
    fn new_rejects_negative_weights_and_a_sum_away_from_one() {
        let negative = Weights::new(d("1.1"), d("-0.1"), d("0"), d("0"), d("0"), d("0"));
        assert_eq!(negative, Err(WeightsError::Negative(Component::Acq)));

        let heavy = Weights::new(d("0.5"), d("0.5"), d("0.5"), d("0"), d("0"), d("0"));
        assert_eq!(heavy, Err(WeightsError::SumNotOne(d("1.5"))));
    }

    #[test]
    fn new_accepts_the_database_tolerance() {
        assert!(Weights::new(d("0.35"), d("0.2"), d("0.15"), d("0.1"), d("0.1"), d("0.09995")).is_ok());
    }

    #[test]
    fn from_json_reads_the_stored_object() {
        let stored = json!({"rev": 0.35, "acq": 0.2, "conv": 0.15, "ret": 0.1, "stab": 0.1, "trust": 0.1});

        assert_eq!(Weights::from_json(&stored), Ok(Weights::spec_default()));
    }

    #[test]
    fn from_json_rejects_malformed_objects() {
        assert_eq!(Weights::from_json(&json!([1])), Err(WeightsError::NotAnObject));
        assert_eq!(
            Weights::from_json(&json!({"rev": 1, "acq": 0, "conv": 0, "ret": 0, "stab": 0})),
            Err(WeightsError::MissingKey("trust"))
        );
        assert_eq!(
            Weights::from_json(&json!({"rev": 1, "acq": 0, "conv": 0, "ret": 0, "stab": 0, "trust": 0, "x": 0})),
            Err(WeightsError::UnknownKey("x".to_string()))
        );
        assert_eq!(
            Weights::from_json(&json!({"rev": "1", "acq": 0, "conv": 0, "ret": 0, "stab": 0, "trust": 0})),
            Err(WeightsError::NotANumber(Component::Rev))
        );
    }

    #[test]
    fn redistribution_keeps_available_weights_and_splits_the_rest_equally() {
        let available = [
            Component::Rev,
            Component::Acq,
            Component::Conv,
            Component::Stab,
            Component::Trust,
        ];

        let next = Weights::spec_default().redistribute(&available).unwrap();

        assert_eq!(next.get(Component::Ret), Decimal::ZERO);
        assert_eq!(next.get(Component::Rev), d("0.37"));
        assert_eq!(next.get(Component::Acq), d("0.22"));
        assert_eq!(next.get(Component::Conv), d("0.17"));
        assert_eq!(next.get(Component::Stab), d("0.12"));
        assert_eq!(next.get(Component::Trust), d("0.12"));
    }

    #[test]
    fn redistribution_sums_to_exactly_one_for_every_subset_of_components() {
        let weights = Weights::spec_default();
        for mask in 1u8..64 {
            let available: Vec<Component> = Component::ALL
                .into_iter()
                .enumerate()
                .filter(|(position, _)| mask & (1 << position) != 0)
                .map(|(_, component)| component)
                .collect();

            let next = weights.redistribute(&available).unwrap();

            assert_eq!(next.total(), Decimal::ONE, "{available:?}");
            for component in Component::ALL {
                assert!(next.get(component) >= Decimal::ZERO);
                if !available.contains(&component) {
                    assert_eq!(next.get(component), Decimal::ZERO);
                }
            }
        }
    }

    #[test]
    fn redistribution_absorbs_the_division_residue() {
        let next = Weights::spec_default()
            .redistribute(&[Component::Acq, Component::Conv, Component::Trust])
            .unwrap();

        assert_eq!(next.total(), Decimal::ONE);
        assert!(next.get(Component::Acq) > d("0.38"));
    }

    #[test]
    fn redistribution_normalises_a_sum_inside_the_tolerance() {
        let weights = Weights::new(d("0.35"), d("0.2"), d("0.15"), d("0.1"), d("0.1"), d("0.09995")).unwrap();

        let next = weights.redistribute(&Component::ALL).unwrap();

        assert_eq!(next.total(), Decimal::ONE);
    }

    #[test]
    fn zero_weighted_components_receive_nothing_while_others_can() {
        let weights = Weights::new(d("0.5"), d("0.2"), d("0.2"), d("0.1"), d("0"), d("0")).unwrap();

        let next = weights
            .redistribute(&[Component::Rev, Component::Acq, Component::Stab])
            .unwrap();

        assert_eq!(next.get(Component::Stab), Decimal::ZERO);
        assert_eq!(next.get(Component::Rev), d("0.65"));
        assert_eq!(next.get(Component::Acq), d("0.35"));
        assert_eq!(next.total(), Decimal::ONE);
    }

    #[test]
    fn when_only_zero_weighted_components_remain_they_share_the_weight() {
        let weights = Weights::new(d("1"), d("0"), d("0"), d("0"), d("0"), d("0")).unwrap();

        let next = weights.redistribute(&[Component::Acq, Component::Trust]).unwrap();

        assert_eq!(next.get(Component::Acq), d("0.5"));
        assert_eq!(next.get(Component::Trust), d("0.5"));
    }

    #[test]
    fn redistribution_with_nothing_available_is_an_error() {
        assert_eq!(
            Weights::spec_default().redistribute(&[]),
            Err(WeightsError::NothingToWeigh)
        );
    }
}
