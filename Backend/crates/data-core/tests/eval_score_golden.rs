use data_core::eval::score::{
    CohortAge, Component, ComponentScores, Level, Os, PeerGroupKey, ScoreGap, ScoreOutcome, SubjectInputs,
    SubjectMetrics, Weights, score_subjects, stability_score,
};
use data_core::metrics::Derived;
use rust_decimal::Decimal;

fn d(text: &str) -> Decimal {
    text.parse().unwrap()
}

fn v(text: &str) -> Derived {
    Derived::Value(d(text))
}

fn key(platform: &str) -> PeerGroupKey {
    PeerGroupKey {
        app_id: "app-1".to_string(),
        os: Os::Android,
        platform_code: platform.to_string(),
        cohort_age: CohortAge::D7,
        level: Level::Campaign,
    }
}

fn base_metrics() -> SubjectMetrics {
    SubjectMetrics {
        stability: v("80"),
        data_trust: v("90"),
        ..SubjectMetrics::EMPTY
    }
}

fn mmp_subject(id: &str, platform: &str, roas: &str, cpi: &str, ipm: &str, retention: Derived) -> SubjectInputs {
    SubjectInputs {
        subject_id: id.to_string(),
        key: key(platform),
        platform_only: false,
        metrics: SubjectMetrics {
            roas: v(roas),
            cpi: v(cpi),
            ipm: v(ipm),
            retention,
            ..base_metrics()
        },
    }
}

fn mmp_group(platform: &str, retention: bool) -> Vec<SubjectInputs> {
    let roas = ["0.2", "0.4", "0.6", "0.8", "1.0"];
    let cpi = ["5", "4", "3", "2", "1"];
    let ipm = ["10", "20", "30", "40", "50"];
    let retention_values = ["5", "10", "15", "20", "25"];
    (0..5)
        .map(|index| {
            let kept = if retention {
                v(retention_values[index])
            } else {
                Derived::None
            };
            mmp_subject(
                &format!("{platform}-{index}"),
                platform,
                roas[index],
                cpi[index],
                ipm[index],
                kept,
            )
        })
        .collect()
}

fn platform_only_subject(
    id: &str,
    link_ctr: &str,
    ct_cvr: &str,
    hook_rate: Derived,
    platform_cpi: &str,
) -> SubjectInputs {
    SubjectInputs {
        subject_id: id.to_string(),
        key: PeerGroupKey {
            level: Level::Creative,
            ..key("meta")
        },
        platform_only: true,
        metrics: SubjectMetrics {
            link_ctr: v(link_ctr),
            ct_cvr: v(ct_cvr),
            hook_rate,
            platform_cpi: v(platform_cpi),
            ..base_metrics()
        },
    }
}

fn platform_only_group(hook: Option<[&str; 5]>) -> Vec<SubjectInputs> {
    let link_ctr = ["1", "2", "3", "4", "5"];
    let ct_cvr = ["1", "3", "2", "5", "4"];
    let platform_cpi = ["5", "4", "3", "2", "1"];
    (0..5)
        .map(|index| {
            let hook_rate = hook.map_or(Derived::Pending, |values| v(values[index]));
            platform_only_subject(
                &format!("creative-{index}"),
                link_ctr[index],
                ct_cvr[index],
                hook_rate,
                platform_cpi[index],
            )
        })
        .collect()
}

fn scores(outcomes: &[ScoreOutcome]) -> Vec<Option<Decimal>> {
    outcomes.iter().map(|outcome| outcome.score).collect()
}

fn some(values: &[&str]) -> Vec<Option<Decimal>> {
    values.iter().map(|text| Some(d(text))).collect()
}

#[test]
fn golden_mmp_score_with_full_default_weights() {
    let outcomes = score_subjects(&Weights::spec_default(), &mmp_group("meta", true));

    assert_eq!(scores(&outcomes), some(&["10", "30", "50", "70", "90"]));
    let middle = &outcomes[2];
    assert_eq!(middle.peer_size, 5);
    assert_eq!(middle.gap, None);
    assert!(!middle.platform_only);
    assert_eq!(
        middle.components,
        ComponentScores {
            rev: Some(d("50")),
            acq: Some(d("50")),
            conv: Some(d("50")),
            ret: Some(d("50")),
            stab: Some(d("50")),
            trust: Some(d("50")),
        }
    );
}

#[test]
fn golden_missing_retention_shares_its_weight_equally() {
    let outcomes = score_subjects(&Weights::spec_default(), &mmp_group("meta", false));

    assert_eq!(scores(&outcomes), some(&["12", "31", "50", "69", "88"]));
    let used = outcomes[2].weights.as_ref().unwrap();
    assert_eq!(used.get(Component::Rev), d("0.37"));
    assert_eq!(used.get(Component::Acq), d("0.22"));
    assert_eq!(used.get(Component::Conv), d("0.17"));
    assert_eq!(used.get(Component::Ret), Decimal::ZERO);
    assert_eq!(used.get(Component::Stab), d("0.12"));
    assert_eq!(used.get(Component::Trust), d("0.12"));
    assert_eq!(used.total(), Decimal::ONE);
    assert_eq!(outcomes[2].components.ret, None);
}

#[test]
fn pending_retention_is_not_shared_out_and_leaves_the_score_null() {
    let mut subjects = mmp_group("meta", true);
    for subject in &mut subjects {
        subject.metrics.retention = Derived::Pending;
    }

    let outcomes = score_subjects(&Weights::spec_default(), &subjects);

    for outcome in &outcomes {
        assert_eq!(outcome.score, None);
        assert_eq!(outcome.weights, None);
        assert_eq!(outcome.gap, Some(ScoreGap::MissingComponents(vec![Component::Ret])));
    }
}

#[test]
fn one_pending_retention_only_blocks_that_member() {
    let mut subjects = mmp_group("meta", true);
    subjects.push(mmp_subject("sixth", "meta", "0.5", "2.5", "25", Derived::Pending));

    let outcomes = score_subjects(&Weights::spec_default(), &subjects);

    assert_eq!(outcomes[5].score, None);
    assert_eq!(outcomes[5].gap, Some(ScoreGap::MissingComponents(vec![Component::Ret])));
    assert!(outcomes[..5].iter().all(|outcome| outcome.score.is_some()));
}

#[test]
fn stability_and_data_trust_are_ranked_within_the_peer_group() {
    let mut subjects = mmp_group("meta", true);
    let stability = ["60", "95", "70", "80", "90"];
    let trust = ["99", "85", "70", "70", "40"];
    for (index, subject) in subjects.iter_mut().enumerate() {
        subject.metrics.stability = v(stability[index]);
        subject.metrics.data_trust = v(trust[index]);
    }

    let outcomes = score_subjects(&Weights::spec_default(), &subjects);

    let stab: Vec<Option<Decimal>> = outcomes.iter().map(|outcome| outcome.components.stab).collect();
    let trust: Vec<Option<Decimal>> = outcomes.iter().map(|outcome| outcome.components.trust).collect();
    assert_eq!(stab, some(&["0", "100", "25", "50", "75"]));
    assert_eq!(trust, some(&["100", "75", "37.5", "37.5", "0"]));
}

#[test]
fn identical_stability_and_data_trust_rank_the_midpoint_not_their_raw_value() {
    let outcomes = score_subjects(&Weights::spec_default(), &mmp_group("meta", true));

    assert!(outcomes.iter().all(|outcome| outcome.components.stab == Some(d("50"))));
    assert!(outcomes.iter().all(|outcome| outcome.components.trust == Some(d("50"))));
}

#[test]
fn golden_peer_group_below_five_has_no_score() {
    let mut subjects = mmp_group("meta", true);
    subjects.pop();

    let outcomes = score_subjects(&Weights::spec_default(), &subjects);

    assert_eq!(outcomes.len(), 4);
    for outcome in &outcomes {
        assert_eq!(outcome.peer_size, 4);
        assert_eq!(outcome.score, None);
        assert_eq!(outcome.weights, None);
        assert_eq!(outcome.gap, Some(ScoreGap::PeerGroupTooSmall { size: 4 }));
        assert_eq!(outcome.components.rev, None);
        assert_eq!(outcome.components.acq, None);
        assert_eq!(outcome.components.conv, None);
        assert_eq!(outcome.components.ret, None);
    }
}

#[test]
fn a_peer_group_of_exactly_five_is_scored() {
    let outcomes = score_subjects(&Weights::spec_default(), &mmp_group("meta", true));

    assert!(
        outcomes
            .iter()
            .all(|outcome| outcome.score.is_some() && outcome.gap.is_none())
    );
}

#[test]
fn two_ad_platforms_are_never_pooled_into_one_peer_group() {
    let mut subjects: Vec<SubjectInputs> = ["a", "b", "c"]
        .iter()
        .map(|id| mmp_subject(&format!("meta-{id}"), "meta", "1", "1", "1", Derived::Pending))
        .collect();
    subjects.extend(
        ["a", "b", "c"]
            .iter()
            .map(|id| mmp_subject(&format!("tiktok-{id}"), "tiktok", "1", "1", "1", Derived::Pending)),
    );

    let outcomes = score_subjects(&Weights::spec_default(), &subjects);

    for outcome in &outcomes {
        assert_eq!(outcome.peer_size, 3);
        assert_eq!(outcome.score, None);
        assert_eq!(outcome.gap, Some(ScoreGap::PeerGroupTooSmall { size: 3 }));
    }
    assert_eq!(outcomes[0].peer_group_key.to_string(), "app-1|android|meta|d7|campaign");
    assert_eq!(
        outcomes[3].peer_group_key.to_string(),
        "app-1|android|tiktok|d7|campaign"
    );
}

#[test]
fn scores_in_one_ad_platform_do_not_move_when_another_platform_changes() {
    let meta_only = score_subjects(&Weights::spec_default(), &mmp_group("meta", true));

    let mut mixed = mmp_group("meta", true);
    mixed.extend(mmp_group("tiktok", true).into_iter().map(|mut subject| {
        subject.metrics.roas = v("90");
        subject.metrics.cpi = v("0.01");
        subject.metrics.ipm = v("900");
        subject
    }));
    let outcomes = score_subjects(&Weights::spec_default(), &mixed);

    let meta_scores: Vec<_> = outcomes[..5].iter().map(|outcome| outcome.score).collect();
    assert_eq!(meta_scores, scores(&meta_only));
    assert!(outcomes[..5].iter().all(|outcome| outcome.peer_size == 5));
    assert!(outcomes[5..].iter().all(|outcome| outcome.peer_size == 5));
    assert_eq!(outcomes[4].components.rev, Some(d("100")));
    assert_eq!(outcomes[5].components.rev, Some(d("50")));
}

#[test]
fn level_and_cohort_age_also_split_peer_groups() {
    let mut subjects = mmp_group("meta", true);
    subjects[0].key.level = Level::Creative;
    subjects[1].key.cohort_age = CohortAge::D3;

    let outcomes = score_subjects(&Weights::spec_default(), &subjects);

    assert_eq!(outcomes[0].peer_size, 1);
    assert_eq!(outcomes[1].peer_size, 1);
    assert_eq!(outcomes[2].peer_size, 3);
    assert_eq!(outcomes[3].peer_size, 3);
    assert_eq!(outcomes[4].peer_size, 3);
}

#[test]
#[cfg(debug_assertions)]
#[should_panic(expected = "one App and OS")]
fn subjects_of_several_oses_cannot_share_one_formula_version() {
    let mut subjects = mmp_group("meta", true);
    subjects[2].key.os = Os::Ios;

    score_subjects(&Weights::spec_default(), &subjects);
}

#[test]
#[cfg(debug_assertions)]
#[should_panic(expected = "one App and OS")]
fn subjects_of_several_apps_cannot_share_one_formula_version() {
    let mut subjects = mmp_group("meta", true);
    subjects[2].key.app_id = "app-2".to_string();

    score_subjects(&Weights::spec_default(), &subjects);
}

#[test]
fn golden_platform_only_redistributes_revenue_and_retention_weights() {
    let outcomes = score_subjects(&Weights::spec_default(), &platform_only_group(None));

    assert_eq!(scores(&outcomes), some(&["21.25", "38.91", "46.72", "67.66", "75.47"]));
    let fourth = &outcomes[3];
    assert!(fourth.platform_only);
    assert_eq!(fourth.components.rev, None);
    assert_eq!(fourth.components.ret, None);
    assert_eq!(fourth.components.acq, Some(d("75")));
    assert_eq!(fourth.components.conv, Some(d("87.5")));
    let used = fourth.weights.as_ref().unwrap();
    assert_eq!(used.get(Component::Rev), Decimal::ZERO);
    assert_eq!(used.get(Component::Ret), Decimal::ZERO);
    assert_eq!(used.get(Component::Acq), d("0.3125"));
    assert_eq!(used.get(Component::Conv), d("0.2625"));
    assert_eq!(used.get(Component::Stab), d("0.2125"));
    assert_eq!(used.get(Component::Trust), d("0.2125"));
    assert_eq!(used.total(), Decimal::ONE);
}

#[test]
fn platform_only_conv_averages_link_ctr_hook_rate_and_ct_cvr_percentiles() {
    let outcomes = score_subjects(
        &Weights::spec_default(),
        &platform_only_group(Some(["50", "40", "30", "20", "10"])),
    );

    let first = d("100") / d("3");
    assert_eq!(outcomes[0].components.conv, Some(first));
    assert_eq!(
        outcomes[3].components.conv,
        Some((d("75") + d("25") + d("100")) / d("3"))
    );
}

#[test]
fn platform_only_conv_drops_hook_rate_when_too_few_platforms_report_it() {
    let mut subjects = platform_only_group(Some(["50", "40", "30", "20", "10"]));
    subjects[4].metrics.hook_rate = Derived::Pending;

    let outcomes = score_subjects(&Weights::spec_default(), &subjects);

    assert_eq!(outcomes[3].components.conv, Some(d("87.5")));
}

#[test]
fn platform_only_ignores_mmp_metrics() {
    let mut subjects = platform_only_group(None);
    for subject in &mut subjects {
        subject.metrics.roas = v("3");
        subject.metrics.cpi = v("3");
        subject.metrics.ipm = v("3");
        subject.metrics.retention = v("3");
    }

    let outcomes = score_subjects(&Weights::spec_default(), &subjects);

    assert_eq!(scores(&outcomes), some(&["21.25", "38.91", "46.72", "67.66", "75.47"]));
}

#[test]
fn platform_only_without_a_stability_series_shares_that_weight_too() {
    let mut subjects = platform_only_group(None);
    for subject in &mut subjects {
        subject.metrics.stability = Derived::None;
    }

    let outcomes = score_subjects(&Weights::spec_default(), &subjects);

    let used = outcomes[3].weights.as_ref().unwrap();
    assert_eq!(used.get(Component::Stab), Decimal::ZERO);
    assert_eq!(used.total(), Decimal::ONE);
    assert!(outcomes[3].score.is_some());
    assert_eq!(outcomes[3].gap, None);
}

#[test]
fn platform_only_with_a_pending_stability_has_no_score() {
    let mut subjects = platform_only_group(None);
    subjects.push(platform_only_subject("creative-5", "3", "3", Derived::Pending, "3"));
    subjects[5].metrics.stability = Derived::Pending;

    let outcomes = score_subjects(&Weights::spec_default(), &subjects);

    assert_eq!(outcomes[5].score, None);
    assert_eq!(
        outcomes[5].gap,
        Some(ScoreGap::MissingComponents(vec![Component::Stab]))
    );
    assert!(outcomes[..5].iter().all(|outcome| outcome.score.is_some()));
}

#[test]
fn platform_only_and_mmp_subjects_share_one_peer_group() {
    let mut subjects = mmp_group("meta", true);
    subjects.push(SubjectInputs {
        subject_id: "po".to_string(),
        key: key("meta"),
        platform_only: true,
        metrics: SubjectMetrics {
            platform_cpi: v("2.5"),
            link_ctr: v("2"),
            ct_cvr: v("2"),
            ..base_metrics()
        },
    });
    for (index, subject) in subjects.iter_mut().take(5).enumerate() {
        subject.metrics.platform_cpi = v(&(5 - index).to_string());
        subject.metrics.link_ctr = v(&(index + 1).to_string());
        subject.metrics.ct_cvr = v(&(index + 1).to_string());
    }

    let outcomes = score_subjects(&Weights::spec_default(), &subjects);

    assert!(outcomes.iter().all(|outcome| outcome.peer_size == 6));
    assert!(outcomes[5].platform_only);
    assert!(outcomes[5].score.is_some());
    assert!(!outcomes[0].platform_only);
}

#[test]
fn a_member_missing_a_required_component_gets_no_score_but_peers_do() {
    let mut subjects = mmp_group("meta", true);
    subjects.push(mmp_subject("sixth", "meta", "0.5", "2.5", "25", v("12")));
    subjects[5].metrics.roas = Derived::Pending;

    let outcomes = score_subjects(&Weights::spec_default(), &subjects);

    assert_eq!(outcomes[5].score, None);
    assert_eq!(outcomes[5].gap, Some(ScoreGap::MissingComponents(vec![Component::Rev])));
    assert!(outcomes[..5].iter().all(|outcome| outcome.score.is_some()));
}

#[test]
fn a_component_with_fewer_than_five_ranked_values_cannot_be_scored_for_anyone() {
    let mut subjects = mmp_group("meta", true);
    subjects[0].metrics.roas = Derived::None;

    let outcomes = score_subjects(&Weights::spec_default(), &subjects);

    for outcome in &outcomes {
        assert_eq!(outcome.score, None);
        assert_eq!(outcome.gap, Some(ScoreGap::MissingComponents(vec![Component::Rev])));
    }
}

#[test]
fn mmp_without_stability_or_trust_has_no_score() {
    let mut subjects = mmp_group("meta", true);
    subjects.push(mmp_subject("sixth", "meta", "0.5", "2.5", "25", v("12")));
    subjects[0].metrics.stability = Derived::Pending;
    subjects[1].metrics.data_trust = Derived::None;

    let outcomes = score_subjects(&Weights::spec_default(), &subjects);

    assert_eq!(
        outcomes[0].gap,
        Some(ScoreGap::MissingComponents(vec![Component::Stab]))
    );
    assert_eq!(
        outcomes[1].gap,
        Some(ScoreGap::MissingComponents(vec![Component::Trust]))
    );
    assert!(outcomes[2].score.is_some());
}

#[test]
fn a_zero_weighted_component_is_not_required_and_receives_nothing() {
    let weights = Weights::new(d("0.5"), d("0.2"), d("0.2"), d("0.1"), Decimal::ZERO, Decimal::ZERO).unwrap();
    let mut subjects = mmp_group("meta", true);
    for subject in &mut subjects {
        subject.metrics.stability = Derived::Pending;
        subject.metrics.data_trust = Derived::Pending;
    }

    let outcomes = score_subjects(&weights, &subjects);

    assert_eq!(scores(&outcomes), some(&["0", "25", "50", "75", "100"]));
    assert_eq!(outcomes[0].weights.as_ref().unwrap().total(), Decimal::ONE);
}

#[test]
fn out_of_scale_stability_and_data_trust_still_rank_inside_zero_to_one_hundred() {
    let mut subjects = mmp_group("meta", true);
    subjects[0].metrics.stability = v("140");
    subjects[0].metrics.data_trust = v("-20");

    let outcomes = score_subjects(&Weights::spec_default(), &subjects);

    assert_eq!(outcomes[0].components.stab, Some(d("100")));
    assert_eq!(outcomes[0].components.trust, Some(Decimal::ZERO));
}

#[test]
fn outcomes_follow_the_input_order_across_interleaved_groups() {
    let meta = mmp_group("meta", true);
    let tiktok = mmp_group("tiktok", true);
    let mut interleaved = Vec::new();
    for (left, right) in meta.into_iter().zip(tiktok) {
        interleaved.push(right);
        interleaved.push(left);
    }

    let outcomes = score_subjects(&Weights::spec_default(), &interleaved);

    let ids: Vec<&str> = outcomes.iter().map(|outcome| outcome.subject_id.as_str()).collect();
    let expected: Vec<&str> = interleaved.iter().map(|subject| subject.subject_id.as_str()).collect();
    assert_eq!(ids, expected);
    assert_eq!(outcomes[1].score, Some(d("10")));
    assert_eq!(outcomes[0].score, Some(d("10")));
}

#[test]
fn identical_peers_score_the_midpoint_rank() {
    let subjects: Vec<SubjectInputs> = (0..5)
        .map(|index| mmp_subject(&format!("same-{index}"), "meta", "1", "2", "3", Derived::None))
        .collect();

    let outcomes = score_subjects(&Weights::spec_default(), &subjects);

    assert!(outcomes.iter().all(|outcome| outcome.components.rev == Some(d("50"))));
}

#[test]
fn an_empty_input_gives_no_outcomes() {
    assert!(score_subjects(&Weights::spec_default(), &[]).is_empty());
}

#[test]
fn stability_series_feeds_the_stability_component() {
    let series = [v("1"), v("1"), v("1")];

    assert_eq!(stability_score(&series), v("100"));
}
