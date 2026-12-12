use super::reading::Derived;

// One entry per consecutive day, oldest first; a day without data must be passed as Derived::None. The first entry
// has no previous day, so its velocity is None.
pub fn velocity(series: &[Derived]) -> Vec<Derived> {
    series
        .iter()
        .enumerate()
        .map(
            |(day, current)| match day.checked_sub(1).and_then(|previous| series.get(previous)) {
                Some(previous) => current.minus(*previous),
                None => Derived::None,
            },
        )
        .collect()
}

pub fn acceleration(series: &[Derived]) -> Vec<Derived> {
    velocity(&velocity(series))
}
