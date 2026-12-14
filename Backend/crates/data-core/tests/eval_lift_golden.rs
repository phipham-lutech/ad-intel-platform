use data_core::eval::label::Label;
use data_core::eval::lift::{
    AttributeReading, AttributeSource, Basis, LiftRow, LiftSample, compute_lift, hook_seconds_bucket,
};
use data_core::eval::score::{CohortAge, Os};
use rust_decimal::Decimal;

const APP: &str = "00000000-0000-0000-0000-0000000000a1";

fn d(text: &str) -> Decimal {
    text.parse().unwrap()
}

fn reading(attribute: &str, value: &str, source: AttributeSource, confidence: &str) -> AttributeReading {
    AttributeReading {
        attribute: attribute.to_owned(),
        value: value.to_owned(),
        source,
        confidence: d(confidence),
    }
}

fn sample(platform_only: bool, label: Label, attributes: Vec<AttributeReading>) -> LiftSample {
    LiftSample {
        app_id: APP.to_owned(),
        os: Os::Android,
        platform_code: "meta".to_owned(),
        cohort_age: CohortAge::D7,
        platform_only,
        label,
        attributes,
    }
}

fn format_of(value: &str) -> Vec<AttributeReading> {
    vec![reading("format", value, AttributeSource::Naming, "1")]
}

// `count` Creatives with the same attribute, `wins` of them labelled `win_label` and the rest `other_label`.
fn batch(
    platform_only: bool,
    attributes: &[AttributeReading],
    count: usize,
    wins: usize,
    win_label: Label,
    other_label: Label,
) -> Vec<LiftSample> {
    (0..count)
        .map(|index| {
            let label = if index < wins { win_label } else { other_label };
            sample(platform_only, label, attributes.to_vec())
        })
        .collect()
}

fn find<'a>(rows: &'a [LiftRow], basis: Basis, attribute: &str, value: &str) -> Option<&'a LiftRow> {
    rows.iter()
        .find(|row| row.basis == basis && row.attribute == attribute && row.value == value)
}

// ugc: 16 winners of 40. motion: 12 winners of 60. Hand computed:
//   Win_Rate(ugc) = 0.4, Win_Rate(not ugc) = 0.2, Lift = 2
//   Wilson(16/40) = [0.263481, 0.554044], Wilson(12/60) = [0.118284, 0.317820]
//   CI = [0.263481 / 0.317820, 0.554044 / 0.118284] = [0.829025, 4.684017]
// and the mirror image for motion.
fn golden_samples() -> Vec<LiftSample> {
    let mut samples = batch(false, &format_of("ugc"), 40, 16, Label::Winner, Label::Underperform);
    samples.extend(batch(
        false,
        &format_of("motion"),
        60,
        12,
        Label::Winner,
        Label::Candidate,
    ));
    samples
}

#[test]
fn golden_lift_and_wilson_interval_for_each_value_of_an_attribute() {
    let rows = compute_lift(&golden_samples());
    assert_eq!(rows.len(), 2);

    let ugc = find(&rows, Basis::Mmp, "format", "ugc").unwrap();
    assert_eq!((ugc.with_n, ugc.without_n), (40, 60));
    assert_eq!((ugc.win_rate_with, ugc.win_rate_without), (d("0.4"), d("0.2")));
    assert_eq!(ugc.lift, Some(d("2")));
    assert_eq!((ugc.ci_low, ugc.ci_high), (Some(d("0.829025")), Some(d("4.684017"))));

    let motion = find(&rows, Basis::Mmp, "format", "motion").unwrap();
    assert_eq!((motion.with_n, motion.without_n), (60, 40));
    assert_eq!((motion.win_rate_with, motion.win_rate_without), (d("0.2"), d("0.4")));
    assert_eq!(motion.lift, Some(d("0.5")));
    assert_eq!(
        (motion.ci_low, motion.ci_high),
        (Some(d("0.213492")), Some(d("1.206236")))
    );

    assert_eq!(ugc.app_id, APP);
    assert_eq!(
        (ugc.os, ugc.platform_code.as_str(), ugc.cohort_age),
        (Os::Android, "meta", CohortAge::D7)
    );
}

#[test]
fn golden_lift_at_the_minimum_sample_size() {
    // 5 of 20 against 3 of 25: Lift 2.083333, Wilson(5/20) = [0.111860, 0.468705], Wilson(3/25) = [0.041667, 0.299562]
    let mut samples = batch(false, &format_of("ugc"), 20, 5, Label::Winner, Label::Underperform);
    samples.extend(batch(
        false,
        &format_of("motion"),
        25,
        3,
        Label::Winner,
        Label::Underperform,
    ));
    let rows = compute_lift(&samples);
    let ugc = find(&rows, Basis::Mmp, "format", "ugc").unwrap();
    assert_eq!((ugc.with_n, ugc.without_n), (20, 25));
    assert_eq!(ugc.lift, Some(d("2.083333")));
    assert_eq!((ugc.ci_low, ugc.ci_high), (Some(d("0.373412")), Some(d("11.248719"))));
}

#[test]
fn a_side_below_twenty_creatives_produces_no_row() {
    // ugc has 19 Creatives: its own side is too small, and the same 19 are motion's "without" side
    let mut samples = batch(false, &format_of("ugc"), 19, 9, Label::Winner, Label::Underperform);
    samples.extend(batch(
        false,
        &format_of("motion"),
        60,
        12,
        Label::Winner,
        Label::Underperform,
    ));
    assert!(compute_lift(&samples).is_empty());
}

#[test]
fn twenty_on_each_side_is_enough_and_nineteen_on_the_other_side_is_not() {
    let mut enough = batch(false, &format_of("ugc"), 20, 8, Label::Winner, Label::Underperform);
    enough.extend(batch(
        false,
        &format_of("motion"),
        20,
        4,
        Label::Winner,
        Label::Underperform,
    ));
    let rows = compute_lift(&enough);
    assert_eq!(rows.len(), 2);

    let mut short = batch(false, &format_of("ugc"), 40, 16, Label::Winner, Label::Underperform);
    short.extend(batch(
        false,
        &format_of("motion"),
        19,
        4,
        Label::Winner,
        Label::Underperform,
    ));
    assert!(compute_lift(&short).is_empty());
}

#[test]
fn learning_creatives_are_not_counted_on_either_side() {
    let mut samples = golden_samples();
    samples.extend(batch(false, &format_of("ugc"), 30, 0, Label::Winner, Label::Learning));
    let rows = compute_lift(&samples);
    let ugc = find(&rows, Basis::Mmp, "format", "ugc").unwrap();
    assert_eq!((ugc.with_n, ugc.without_n), (40, 60));
    assert_eq!(ugc.lift, Some(d("2")));
}

#[test]
fn only_manual_or_confident_attributes_are_used() {
    let weak = [reading("format", "ugc", AttributeSource::Enrichment, "0.899")];
    let strong = [reading("format", "ugc", AttributeSource::Enrichment, "0.9")];
    let manual = [reading("format", "ugc", AttributeSource::Manual, "0.1")];

    let mut weak_only = batch(false, &weak, 40, 16, Label::Winner, Label::Underperform);
    weak_only.extend(batch(
        false,
        &format_of("motion"),
        60,
        12,
        Label::Winner,
        Label::Underperform,
    ));
    assert!(
        compute_lift(&weak_only).is_empty(),
        "the ugc Creatives are not usable, one side is empty"
    );

    let mut mixed = batch(false, &strong, 20, 8, Label::Winner, Label::Underperform);
    mixed.extend(batch(false, &manual, 20, 8, Label::Winner, Label::Underperform));
    mixed.extend(batch(false, &weak, 100, 100, Label::Winner, Label::Underperform));
    mixed.extend(batch(
        false,
        &format_of("motion"),
        60,
        12,
        Label::Winner,
        Label::Underperform,
    ));
    let rows = compute_lift(&mixed);
    let ugc = find(&rows, Basis::Mmp, "format", "ugc").unwrap();
    assert_eq!(
        (ugc.with_n, ugc.without_n),
        (40, 60),
        "the 0.899 Creatives are in neither side"
    );
    assert_eq!(ugc.win_rate_with, d("0.4"));
}

#[test]
fn a_platform_only_candidate_is_a_win_and_the_bases_never_mix() {
    // mmp: winners only. platform_only: candidates only.
    let ugc = format_of("ugc");
    let motion = format_of("motion");
    let mut samples = batch(false, &ugc, 40, 16, Label::Winner, Label::Candidate);
    samples.extend(batch(false, &motion, 60, 12, Label::Winner, Label::Candidate));
    samples.extend(batch(true, &ugc, 30, 3, Label::Candidate, Label::Underperform));
    samples.extend(batch(true, &motion, 30, 15, Label::Candidate, Label::Underperform));
    let rows = compute_lift(&samples);
    assert_eq!(rows.len(), 4);

    let mmp = find(&rows, Basis::Mmp, "format", "ugc").unwrap();
    assert_eq!(
        (mmp.with_n, mmp.without_n),
        (40, 60),
        "platform-only Creatives are not in the mmp counts"
    );
    assert_eq!(mmp.lift, Some(d("2")));

    let platform = find(&rows, Basis::PlatformOnly, "format", "ugc").unwrap();
    assert_eq!((platform.with_n, platform.without_n), (30, 30));
    assert_eq!(
        (platform.win_rate_with, platform.win_rate_without),
        (d("0.1"), d("0.5"))
    );
    assert_eq!(platform.lift, Some(d("0.2")));
}

#[test]
fn a_candidate_does_not_win_on_the_mmp_basis_and_a_winner_does_not_exist_on_the_other() {
    let mut samples = batch(false, &format_of("ugc"), 30, 0, Label::Winner, Label::Candidate);
    samples.extend(batch(
        false,
        &format_of("motion"),
        30,
        0,
        Label::Winner,
        Label::Candidate,
    ));
    let rows = compute_lift(&samples);
    let ugc = find(&rows, Basis::Mmp, "format", "ugc").unwrap();
    assert_eq!((ugc.win_rate_with, ugc.win_rate_without), (d("0"), d("0")));
    assert_eq!(ugc.lift, None);
}

#[test]
fn a_zero_win_rate_without_the_value_has_no_lift_and_an_open_upper_bound() {
    // 4 of 20 against 0 of 30: Lift is undefined, Wilson(4/20) low = 0.080656, Wilson(0/30) high = 0.113517
    let mut samples = batch(false, &format_of("ugc"), 20, 4, Label::Winner, Label::Underperform);
    samples.extend(batch(
        false,
        &format_of("motion"),
        30,
        0,
        Label::Winner,
        Label::Underperform,
    ));
    let rows = compute_lift(&samples);
    let ugc = find(&rows, Basis::Mmp, "format", "ugc").unwrap();
    assert_eq!(ugc.lift, None);
    assert_eq!(ugc.ci_low, Some(d("0.710522")));
    assert_eq!(ugc.ci_high, None);
}

#[test]
fn a_zero_win_rate_with_the_value_has_lift_zero() {
    let mut samples = batch(false, &format_of("ugc"), 20, 0, Label::Winner, Label::Underperform);
    samples.extend(batch(
        false,
        &format_of("motion"),
        30,
        6,
        Label::Winner,
        Label::Underperform,
    ));
    let rows = compute_lift(&samples);
    let ugc = find(&rows, Basis::Mmp, "format", "ugc").unwrap();
    assert_eq!(ugc.lift, Some(d("0")));
    assert_eq!(ugc.ci_low, Some(d("0")));
    assert_eq!(ugc.ci_high, Some(d("1.695218")));
}

#[test]
fn rows_are_split_by_app_os_platform_and_cohort_age() {
    let mut samples = golden_samples();
    for other in batch(false, &format_of("ugc"), 40, 20, Label::Winner, Label::Underperform) {
        samples.push(LiftSample { os: Os::Ios, ..other });
    }
    for other in batch(false, &format_of("motion"), 40, 4, Label::Winner, Label::Underperform) {
        samples.push(LiftSample { os: Os::Ios, ..other });
    }
    for other in golden_samples() {
        samples.push(LiftSample {
            platform_code: "tiktok".to_owned(),
            cohort_age: CohortAge::D3,
            ..other
        });
    }
    let rows = compute_lift(&samples);
    assert_eq!(rows.len(), 6);
    let ios = rows.iter().find(|row| row.os == Os::Ios && row.value == "ugc").unwrap();
    assert_eq!((ios.with_n, ios.without_n, ios.lift), (40, 40, Some(d("5"))));
    let tiktok = rows
        .iter()
        .find(|row| row.platform_code == "tiktok" && row.value == "ugc")
        .unwrap();
    assert_eq!(
        (tiktok.cohort_age, tiktok.with_n, tiktok.without_n),
        (CohortAge::D3, 40, 60)
    );
}

#[test]
fn hook_seconds_are_compared_by_band_not_by_exact_value() {
    let hook = |seconds: &str| vec![reading("hook_seconds", seconds, AttributeSource::Naming, "1")];
    let mut samples = batch(false, &hook("1"), 10, 5, Label::Winner, Label::Underperform);
    samples.extend(batch(false, &hook("2.5"), 10, 5, Label::Winner, Label::Underperform));
    samples.extend(batch(false, &hook("4"), 25, 5, Label::Winner, Label::Underperform));
    samples.extend(batch(false, &hook("soon"), 40, 40, Label::Winner, Label::Underperform));
    let rows = compute_lift(&samples);
    assert_eq!(rows.len(), 2);
    let short = find(&rows, Basis::Mmp, "hook_seconds", "0-3").unwrap();
    assert_eq!((short.with_n, short.without_n), (20, 25));
    assert_eq!((short.win_rate_with, short.win_rate_without), (d("0.5"), d("0.2")));
    assert_eq!(short.lift, Some(d("2.5")));
    assert!(find(&rows, Basis::Mmp, "hook_seconds", "3-6").is_some());
    assert_eq!(hook_seconds_bucket("4"), Some("3-6"));
}

#[test]
fn computing_twice_gives_the_same_rows_in_the_same_order() {
    let mut samples = golden_samples();
    samples.reverse();
    assert_eq!(compute_lift(&golden_samples()), compute_lift(&samples));
}
