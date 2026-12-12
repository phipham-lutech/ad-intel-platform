use rust_decimal::Decimal;

// A stored measurement. Pending means the source has not delivered it yet (NULL in the fact table); it is never
// the same thing as a delivered zero.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reading {
    Pending,
    Known(Decimal),
}

impl Reading {
    pub const ZERO: Self = Self::Known(Decimal::ZERO);

    pub fn from_option(value: Option<Decimal>) -> Self {
        value.map_or(Self::Pending, Self::Known)
    }

    pub fn is_pending(self) -> bool {
        matches!(self, Self::Pending)
    }

    // Any Pending operand makes the sum Pending. Overflow saturates, which only garbage input can reach.
    pub fn plus(self, other: Self) -> Self {
        match (self, other) {
            (Self::Known(a), Self::Known(b)) => Self::Known(a.checked_add(b).unwrap_or_else(|| saturated(a))),
            _ => Self::Pending,
        }
    }
}

fn saturated(operand: Decimal) -> Decimal {
    if operand.is_sign_negative() {
        Decimal::MIN
    } else {
        Decimal::MAX
    }
}

impl From<Decimal> for Reading {
    fn from(value: Decimal) -> Self {
        Self::Known(value)
    }
}

// The outcome of a derived metric. None means the metric is not defined (zero denominator); Pending means an input
// has not arrived. Pending wins over None when both apply.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Derived {
    Value(Decimal),
    Pending,
    None,
}

impl Derived {
    pub fn value(self) -> Option<Decimal> {
        match self {
            Self::Value(value) => Some(value),
            Self::Pending | Self::None => None,
        }
    }

    pub fn is_pending(self) -> bool {
        matches!(self, Self::Pending)
    }

    // self - previous, used for the day-over-day change of a metric.
    pub fn minus(self, previous: Self) -> Self {
        match (self, previous) {
            (Self::Pending, _) | (_, Self::Pending) => Self::Pending,
            (Self::Value(current), Self::Value(earlier)) => {
                current.checked_sub(earlier).map_or(Self::None, Self::Value)
            }
            _ => Self::None,
        }
    }
}

// A numerator and denominator kept apart until the very end, so rows can be summed before they are divided.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ratio {
    pub numerator: Reading,
    pub denominator: Reading,
}

impl Ratio {
    pub fn plus(self, other: Self) -> Self {
        Self {
            numerator: self.numerator.plus(other.numerator),
            denominator: self.denominator.plus(other.denominator),
        }
    }

    // numerator / denominator * scale. Pending in either part gives Pending, otherwise a zero denominator gives None.
    pub fn evaluate(self, scale: Decimal) -> Derived {
        match (self.numerator, self.denominator) {
            (Reading::Known(numerator), Reading::Known(denominator)) => {
                if denominator.is_zero() {
                    return Derived::None;
                }
                numerator
                    .checked_mul(scale)
                    .and_then(|scaled| scaled.checked_div(denominator))
                    .map_or(Derived::None, Derived::Value)
            }
            _ => Derived::Pending,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn k(value: i64) -> Reading {
        Reading::Known(Decimal::from(value))
    }

    #[test]
    fn plus_adds_known_readings() {
        assert_eq!(k(2).plus(k(3)), k(5));
        assert_eq!(Reading::ZERO.plus(Reading::ZERO), Reading::ZERO);
    }

    #[test]
    fn plus_with_pending_is_pending_even_next_to_zero() {
        assert_eq!(k(2).plus(Reading::Pending), Reading::Pending);
        assert_eq!(Reading::Pending.plus(Reading::ZERO), Reading::Pending);
        assert_eq!(Reading::Pending.plus(Reading::Pending), Reading::Pending);
    }

    #[test]
    fn plus_saturates_instead_of_panicking() {
        let big = Reading::Known(Decimal::MAX);
        assert_eq!(big.plus(k(1)), big);
        let small = Reading::Known(Decimal::MIN);
        assert_eq!(small.plus(k(-1)), small);
    }

    #[test]
    fn evaluate_overflow_is_none() {
        let ratio = Ratio {
            numerator: Reading::Known(Decimal::MAX),
            denominator: k(1),
        };
        assert_eq!(ratio.evaluate(Decimal::from(1000)), Derived::None);
    }

    #[test]
    fn minus_overflow_is_none() {
        assert_eq!(
            Derived::Value(Decimal::MAX).minus(Derived::Value(Decimal::MIN)),
            Derived::None
        );
    }
}
