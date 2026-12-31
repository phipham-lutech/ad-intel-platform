// What Attribute Performance and Winning Pattern share: the (Creative, App, OS, Ad Platform) units of a scope with
// their Delivery and Cohort sums, the trusted Creative Attribute values of each Creative, and the summing of units into
// one group. Each figure of a group comes from crate::metrics (ADR 0001).

use std::collections::{BTreeSet, HashMap};

use rust_decimal::Decimal;
use sqlx::types::Uuid;

use super::cohort::CohortCell;
use super::delivery::DeliveryCell;
use super::figures::Figures;
use super::report::figures::hook_rate;
use crate::eval::lift::AttributeReading;
use crate::metrics::{self, Derived, Reading};

pub mod cost;
pub mod load;
pub mod pattern;
pub mod performance;

// The value of a unit whose Creative has no trusted value for an Attribute.
pub const UNKNOWN: &str = "unknown";

const HOOK_SECONDS: &str = "hook_seconds";

#[derive(Debug, Clone)]
pub struct Unit {
    pub creative_id: Uuid,
    pub delivery: DeliveryCell,
    pub cohort: CohortCell,
    // The Creative has video Platform Media on this unit's Ad Platform: Hook Rate only applies to those.
    pub video: bool,
}

// The trusted Creative Attribute values of some Creatives (manual, or confidence >= 0.9, as Lift), each as it is
// grouped: hook_seconds by band. The seconds themselves are kept for the Hook Timing quartiles.
#[derive(Debug, Default)]
pub struct Traits {
    values: HashMap<Uuid, HashMap<String, String>>,
    seconds: HashMap<Uuid, Decimal>,
}

impl Traits {
    pub fn from_readings(readings: impl IntoIterator<Item = (Uuid, AttributeReading)>) -> Self {
        let mut traits = Self::default();
        for (creative_id, reading) in readings {
            if !reading.is_usable() {
                continue;
            }
            let Some(value) = reading.grouped_value() else {
                continue;
            };
            if reading.attribute == HOOK_SECONDS
                && let Ok(seconds) = reading.value.trim().parse::<Decimal>()
            {
                traits.seconds.insert(creative_id, seconds);
            }
            traits
                .values
                .entry(creative_id)
                .or_default()
                .insert(reading.attribute, value);
        }
        traits
    }

    pub fn value(&self, creative_id: Uuid, attribute: &str) -> &str {
        self.values
            .get(&creative_id)
            .and_then(|values| values.get(attribute))
            .map_or(UNKNOWN, String::as_str)
    }

    pub fn hook_seconds(&self, creative_id: Uuid) -> Option<Decimal> {
        self.seconds.get(&creative_id).copied()
    }
}

// Units summed into one group, numerators and denominators apart until a metric divides them (spec 7.2). CPI, IPM and
// ROAS divide by the Delivery of the units Adjust has Cohort rows for, so units Adjust has not matched to a Creative
// do not drag them down; roas_coverage tells how much of the Spend that is.
#[derive(Debug, Clone)]
pub struct Tally {
    creatives: BTreeSet<Uuid>,
    delivery: DeliveryCell,
    covered: DeliveryCell,
    cohort: CohortCell,
    video: DeliveryCell,
    has_video: bool,
}

impl Default for Tally {
    fn default() -> Self {
        Self {
            creatives: BTreeSet::new(),
            delivery: DeliveryCell::EMPTY,
            covered: DeliveryCell::EMPTY,
            cohort: CohortCell::default(),
            video: DeliveryCell::EMPTY,
            has_video: false,
        }
    }
}

impl Tally {
    pub fn add(&mut self, unit: &Unit) {
        self.creatives.insert(unit.creative_id);
        self.delivery.merge(&unit.delivery);
        if unit.cohort.has_rows() {
            self.covered.merge(&unit.delivery);
            self.cohort.merge(&unit.cohort);
        }
        if unit.video {
            self.video.merge(&unit.delivery);
            self.has_video = true;
        }
    }

    pub fn absorb(&mut self, other: &Self) {
        self.creatives.extend(other.creatives.iter().copied());
        self.delivery.merge(&other.delivery);
        self.covered.merge(&other.covered);
        self.cohort.merge(&other.cohort);
        self.video.merge(&other.video);
        self.has_video |= other.has_video;
    }

    pub fn creatives(&self) -> usize {
        self.creatives.len()
    }

    pub fn spend(&self) -> Decimal {
        self.delivery.spend_usd
    }

    pub fn impressions(&self) -> Decimal {
        self.delivery.impressions
    }

    pub fn share_of(&self, whole: &Self) -> Derived {
        metrics::share(Reading::Known(self.spend()), Reading::Known(whole.spend()))
    }

    pub fn ctr(&self) -> Derived {
        metrics::ctr(&self.delivery.totals())
    }

    pub fn cpm(&self) -> Derived {
        metrics::cpm(&self.delivery.totals())
    }

    fn installed(&self) -> Figures {
        Figures::new(&self.covered, &self.cohort)
    }

    pub fn installs(&self) -> Reading {
        self.installed().installs()
    }

    pub fn cpi(&self) -> Derived {
        self.installed().cpi()
    }

    pub fn ipm(&self) -> Derived {
        self.installed().ipm()
    }

    pub fn roas(&self) -> Derived {
        self.installed().roas()
    }

    pub fn roas_coverage(&self) -> Derived {
        metrics::share(Reading::Known(self.covered.spend_usd), Reading::Known(self.spend()))
    }

    // In percent, over the video units only. Callers answer it only for one Ad Platform: hook views are counted
    // differently per Ad Platform (Meta 3s, TikTok 2s).
    pub fn hook_rate(&self) -> Derived {
        hook_rate(&self.video.totals(), self.has_video, metrics::hook_rate)
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::eval::lift::AttributeSource;

    pub fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    pub fn id(n: u128) -> Uuid {
        Uuid::from_u128(n)
    }

    pub fn reading(attribute: &str, value: &str, source: AttributeSource, confidence: &str) -> AttributeReading {
        AttributeReading {
            attribute: attribute.to_owned(),
            value: value.to_owned(),
            source,
            confidence: d(confidence),
        }
    }

    // A unit of `creative`; `cohort` is (Attributed Installs, Counted Revenue) when Adjust has rows for it.
    pub fn unit(creative: u128, spend: &str, impressions: i64, clicks: i64, cohort: Option<(i64, &str)>) -> Unit {
        Unit {
            creative_id: id(creative),
            delivery: DeliveryCell {
                spend_usd: d(spend),
                impressions: Decimal::from(impressions),
                link_clicks: Decimal::from(clicks),
                ..DeliveryCell::EMPTY
            },
            cohort: cohort.map_or_else(CohortCell::default, |(installs, revenue)| CohortCell {
                cohort_rows: 1,
                installs: Some(Decimal::from(installs)),
                counted_rev: Some(d(revenue)),
                ad_rev: Some(d(revenue)),
                iap_rev: Some(Decimal::ZERO),
                sub_rev: Some(Decimal::ZERO),
                ..CohortCell::default()
            }),
            video: false,
        }
    }

    pub fn video(mut unit: Unit, hook_views: i64) -> Unit {
        unit.video = true;
        unit.delivery.hook_views = Some(Decimal::from(hook_views));
        unit
    }

    #[test]
    fn only_trusted_values_count_and_the_rest_is_unknown() {
        let traits = Traits::from_readings([
            (
                id(1),
                reading("hook_type", "cliffhanger", AttributeSource::Manual, "0.5"),
            ),
            (id(2), reading("hook_type", "conflict", AttributeSource::Ai, "0.95")),
            (id(3), reading("hook_type", "conflict", AttributeSource::Ai, "0.7")),
        ]);
        assert_eq!(
            traits.value(id(1), "hook_type"),
            "cliffhanger",
            "manual wins at any confidence"
        );
        assert_eq!(traits.value(id(2), "hook_type"), "conflict");
        assert_eq!(traits.value(id(3), "hook_type"), UNKNOWN, "below 0.9 is not trusted");
        assert_eq!(traits.value(id(4), "format"), UNKNOWN);
    }

    #[test]
    fn hook_seconds_group_by_band_and_keep_the_seconds() {
        let traits = Traits::from_readings([
            (id(1), reading(HOOK_SECONDS, "1.5", AttributeSource::Naming, "0.95")),
            (id(2), reading(HOOK_SECONDS, "soon", AttributeSource::Manual, "1")),
            (id(3), reading(HOOK_SECONDS, "4", AttributeSource::Ai, "0.5")),
        ]);
        assert_eq!(traits.value(id(1), HOOK_SECONDS), "1-2");
        assert_eq!(traits.hook_seconds(id(1)), Some(d("1.5")));
        assert_eq!(
            traits.value(id(2), HOOK_SECONDS),
            UNKNOWN,
            "a value that is not a number has no band"
        );
        assert_eq!(traits.hook_seconds(id(2)), None);
        assert_eq!(traits.hook_seconds(id(3)), None, "untrusted seconds are not used");
    }
}
