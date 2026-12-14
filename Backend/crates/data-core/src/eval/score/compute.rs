use rust_decimal::{Decimal, RoundingStrategy};

use super::peer::{MIN_PEER_SIZE, PeerGroupKey, partition};
use super::percentile::{Direction, percentile_ranks};
use super::weights::{Component, Weights};
use crate::metrics::Derived;

const PERCENT: Decimal = Decimal::from_parts(100, 0, 0, false, 0);
const SCORE_DECIMALS: u32 = 2;

// The metrics of one subject over its evaluation window, taken at the Cohort Age of its Peer Group. Pass every metric
// that is known: Peer Group members of either mode are ranked together on the metrics they share, and every metric,
// stability and Data Trust included, becomes a Component Score by its percentile rank (ADR-0004). Derived::None means
// "not available" and Derived::Pending means "not known yet"; neither is ranked, but only an unavailable optional
// component has its weight shared out. Platforms without Hook Rate leave `hook_rate` empty.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SubjectMetrics {
    pub roas: Derived,
    pub cpi: Derived,
    pub ipm: Derived,
    pub retention: Derived,
    pub platform_cpi: Derived,
    pub link_ctr: Derived,
    pub hook_rate: Derived,
    pub ct_cvr: Derived,
    // See stability_score; ranked like the other metrics.
    pub stability: Derived,
    // Data Trust; ranked like the other metrics.
    pub data_trust: Derived,
}

impl SubjectMetrics {
    pub const EMPTY: Self = Self {
        roas: Derived::None,
        cpi: Derived::None,
        ipm: Derived::None,
        retention: Derived::None,
        platform_cpi: Derived::None,
        link_ctr: Derived::None,
        hook_rate: Derived::None,
        ct_cvr: Derived::None,
        stability: Derived::None,
        data_trust: Derived::None,
    };
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SubjectInputs {
    pub subject_id: String,
    pub key: PeerGroupKey,
    // Creative without Adjust data at creative level: scored on Ad Platform metrics only.
    pub platform_only: bool,
    pub metrics: SubjectMetrics,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ComponentScores {
    pub rev: Option<Decimal>,
    pub acq: Option<Decimal>,
    pub conv: Option<Decimal>,
    pub ret: Option<Decimal>,
    pub stab: Option<Decimal>,
    pub trust: Option<Decimal>,
}

impl ComponentScores {
    pub fn get(&self, component: Component) -> Option<Decimal> {
        match component {
            Component::Rev => self.rev,
            Component::Acq => self.acq,
            Component::Conv => self.conv,
            Component::Ret => self.ret,
            Component::Stab => self.stab,
            Component::Trust => self.trust,
        }
    }

    fn set(&mut self, component: Component, value: Option<Decimal>) {
        match component {
            Component::Rev => self.rev = value,
            Component::Acq => self.acq = value,
            Component::Conv => self.conv = value,
            Component::Ret => self.ret = value,
            Component::Stab => self.stab = value,
            Component::Trust => self.trust = value,
        }
    }
}

// Why a Score is NULL.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ScoreGap {
    PeerGroupTooSmall { size: usize },
    MissingComponents(Vec<Component>),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScoreOutcome {
    pub subject_id: String,
    pub peer_group_key: PeerGroupKey,
    pub peer_size: usize,
    pub platform_only: bool,
    pub components: ComponentScores,
    // The weights the Score was built with, after redistribution; None when there is no Score.
    pub weights: Option<Weights>,
    // 0-100, two decimals, half rounded away from zero (evaluations.score is numeric(5,2)).
    pub score: Option<Decimal>,
    pub gap: Option<ScoreGap>,
}

// Scores every subject in its own Peer Group and returns the outcomes in input order. `weights` is the Formula Version
// of the App and OS the subjects belong to, so every subject must share one App and OS; call once per App and OS. A
// Peer Group is App x OS x Ad Platform x Cohort Age x level, so subjects of different Ad Platforms are never ranked
// against each other.
pub fn score_subjects(weights: &Weights, subjects: &[SubjectInputs]) -> Vec<ScoreOutcome> {
    debug_assert!(
        one_formula_scope(subjects),
        "score_subjects takes the subjects of one App and OS"
    );
    let groups = partition(subjects.iter().enumerate(), |(_, subject)| &subject.key);
    let mut outcomes: Vec<Option<ScoreOutcome>> = vec![None; subjects.len()];
    for members in groups.values() {
        let size = members.len();
        let ranks = (size >= MIN_PEER_SIZE).then(|| Ranks::of(members));
        for (position, (index, subject)) in members.iter().enumerate() {
            if let Some(slot) = outcomes.get_mut(*index) {
                *slot = Some(score_member(weights, size, subject, ranks.as_ref(), position));
            }
        }
    }
    outcomes.into_iter().flatten().collect()
}

fn one_formula_scope(subjects: &[SubjectInputs]) -> bool {
    let mut keys = subjects.iter().map(|subject| (&subject.key.app_id, subject.key.os));
    let Some(first) = keys.next() else {
        return true;
    };
    keys.all(|other| other == first)
}

// Percentile of each ranked metric for every member of one group, in member order.
struct Ranks {
    roas: Vec<Option<Decimal>>,
    cpi: Vec<Option<Decimal>>,
    ipm: Vec<Option<Decimal>>,
    retention: Vec<Option<Decimal>>,
    platform_cpi: Vec<Option<Decimal>>,
    link_ctr: Vec<Option<Decimal>>,
    hook_rate: Vec<Option<Decimal>>,
    ct_cvr: Vec<Option<Decimal>>,
    stability: Vec<Option<Decimal>>,
    data_trust: Vec<Option<Decimal>>,
}

impl Ranks {
    fn of(members: &[(usize, &SubjectInputs)]) -> Self {
        let column = |pick: fn(&SubjectMetrics) -> Derived, direction: Direction| {
            let values: Vec<Option<Decimal>> = members
                .iter()
                .map(|(_, subject)| pick(&subject.metrics).value())
                .collect();
            percentile_ranks(&values, direction)
        };
        Self {
            roas: column(|metrics| metrics.roas, Direction::HigherIsBetter),
            cpi: column(|metrics| metrics.cpi, Direction::LowerIsBetter),
            ipm: column(|metrics| metrics.ipm, Direction::HigherIsBetter),
            retention: column(|metrics| metrics.retention, Direction::HigherIsBetter),
            platform_cpi: column(|metrics| metrics.platform_cpi, Direction::LowerIsBetter),
            link_ctr: column(|metrics| metrics.link_ctr, Direction::HigherIsBetter),
            hook_rate: column(|metrics| metrics.hook_rate, Direction::HigherIsBetter),
            ct_cvr: column(|metrics| metrics.ct_cvr, Direction::HigherIsBetter),
            stability: column(|metrics| metrics.stability, Direction::HigherIsBetter),
            data_trust: column(|metrics| metrics.data_trust, Direction::HigherIsBetter),
        }
    }

    fn at(column: &[Option<Decimal>], position: usize) -> Option<Decimal> {
        column.get(position).copied().flatten()
    }

    // Mean of the Link CTR, Hook Rate and CT CVR percentiles. Hook Rate is optional (not every platform reports it);
    // without Link CTR or CT CVR there is no conversion score.
    fn platform_conv(&self, position: usize) -> Option<Decimal> {
        let link_ctr = Self::at(&self.link_ctr, position)?;
        let ct_cvr = Self::at(&self.ct_cvr, position)?;
        let hook_rate = Self::at(&self.hook_rate, position);
        let parts: Vec<Decimal> = [Some(link_ctr), hook_rate, Some(ct_cvr)]
            .into_iter()
            .flatten()
            .collect();
        parts.iter().sum::<Decimal>().checked_div(Decimal::from(parts.len()))
    }
}

const MMP_COMPONENTS: [Component; 6] = Component::ALL;
const PLATFORM_ONLY_COMPONENTS: [Component; 4] = [Component::Acq, Component::Conv, Component::Stab, Component::Trust];

// The one component whose absence is tolerated by sharing its weight out (spec 7.3 builder call): retention is not
// always available from Adjust, and a platform-only creative may have no ROAS series to measure stability on. A Pending
// input is not an absence: the Score stays NULL until the value arrives, so it never changes silently later.
fn optional_component(subject: &SubjectInputs) -> Option<Component> {
    let (component, input) = if subject.platform_only {
        (Component::Stab, subject.metrics.stability)
    } else {
        (Component::Ret, subject.metrics.retention)
    };
    (!input.is_pending()).then_some(component)
}

fn score_member(
    weights: &Weights,
    peer_size: usize,
    subject: &SubjectInputs,
    ranks: Option<&Ranks>,
    position: usize,
) -> ScoreOutcome {
    let mut components = ComponentScores::default();
    let without_score = |components: ComponentScores, gap: ScoreGap| ScoreOutcome {
        subject_id: subject.subject_id.clone(),
        peer_group_key: subject.key.clone(),
        peer_size,
        platform_only: subject.platform_only,
        components,
        weights: None,
        score: None,
        gap: Some(gap),
    };
    let Some(ranks) = ranks else {
        return without_score(components, ScoreGap::PeerGroupTooSmall { size: peer_size });
    };

    let at = Ranks::at;
    if subject.platform_only {
        components.set(Component::Acq, at(&ranks.platform_cpi, position));
        components.set(Component::Conv, ranks.platform_conv(position));
    } else {
        components.set(Component::Rev, at(&ranks.roas, position));
        components.set(Component::Acq, at(&ranks.cpi, position));
        components.set(Component::Conv, at(&ranks.ipm, position));
        components.set(Component::Ret, at(&ranks.retention, position));
    }
    components.set(Component::Stab, at(&ranks.stability, position));
    components.set(Component::Trust, at(&ranks.data_trust, position));

    let applicable: &[Component] = if subject.platform_only {
        &PLATFORM_ONLY_COMPONENTS
    } else {
        &MMP_COMPONENTS
    };
    let optional = optional_component(subject);
    let weighted = |component: &Component| !weights.get(*component).is_zero();
    let missing: Vec<Component> = applicable
        .iter()
        .copied()
        .filter(|component| Some(*component) != optional && weighted(component) && components.get(*component).is_none())
        .collect();
    if !missing.is_empty() {
        return without_score(components, ScoreGap::MissingComponents(missing));
    }
    let available: Vec<Component> = applicable
        .iter()
        .copied()
        .filter(|component| components.get(*component).is_some())
        .collect();
    let Ok(effective) = weights.redistribute(&available) else {
        let all_weighted = applicable.iter().copied().filter(weighted).collect();
        return without_score(components, ScoreGap::MissingComponents(all_weighted));
    };

    let total: Decimal = available
        .iter()
        .map(|component| effective.get(*component) * components.get(*component).unwrap_or(Decimal::ZERO))
        .sum();
    let score = total
        .clamp(Decimal::ZERO, PERCENT)
        .round_dp_with_strategy(SCORE_DECIMALS, RoundingStrategy::MidpointAwayFromZero);
    ScoreOutcome {
        subject_id: subject.subject_id.clone(),
        peer_group_key: subject.key.clone(),
        peer_size,
        platform_only: subject.platform_only,
        components,
        weights: Some(effective),
        score: Some(score),
        gap: None,
    }
}
