use std::collections::BTreeMap;
use std::str::FromStr;

use async_trait::async_trait;
use chrono::NaiveDate;
use rust_decimal::Decimal;
use sqlx::types::Uuid;

use crate::ingest::error::Transient;
use crate::ingest::mmp::{ActiveRevenueFact, AgeSeries, CohortFact, SkanFact};
use crate::ingest::rows::{FactRow, Os};

use super::*;

const TOKEN_ANDROID: &str = "tok_android";
const TOKEN_IOS: &str = "tok_ios";

fn id(n: u128) -> Uuid {
    Uuid::from_u128(n)
}

fn dec(text: &str) -> Decimal {
    Decimal::from_str(text).unwrap()
}

fn date(text: &str) -> NaiveDate {
    NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
}

fn android() -> AppRef {
    AppRef {
        app_id: id(100),
        os: Os::Android,
    }
}

fn ios() -> AppRef {
    AppRef {
        app_id: id(200),
        os: Os::Ios,
    }
}

fn campaign(n: u128, app: Option<AppRef>) -> CampaignRef {
    CampaignRef {
        campaign_id: id(n),
        app_id: app.map(|app| app.app_id),
    }
}

fn directory() -> StaticAdjustDirectory {
    StaticAdjustDirectory::new()
        .with_app(TOKEN_ANDROID, android())
        .with_app(TOKEN_IOS, ios())
        .with_campaign("net-1", campaign(1, Some(android())))
}

async fn resolved(directory: &StaticAdjustDirectory, rows: Vec<FactRow>) -> ResolvedBatch {
    resolve_batch(directory, &rows).await.unwrap()
}

fn cohort(token: &str, campaign: &str, creative: Option<&str>, installs: Option<i64>) -> CohortFact {
    CohortFact {
        install_date: date("2026-12-11"),
        adjust_app_token: token.to_owned(),
        os: None,
        campaign_external_id: campaign.to_owned(),
        creative_external_id: creative.map(str::to_owned),
        country_code: None,
        attributed_installs: installs,
        ad_rev: AgeSeries::from_values([installs.map(Decimal::from), None, None, None, None, None]),
        iap_rev: AgeSeries::default(),
        sub_rev: AgeSeries::default(),
        retention: AgeSeries::default(),
        mmp_clicks: Some(10),
        mmp_impressions: Some(100),
        finalized: false,
    }
}

fn row(fact: CohortFact) -> FactRow {
    FactRow::Cohort(Box::new(fact))
}

fn skan(token: &str, campaign: &str, installs: i64, revenue: Option<&str>) -> SkanFact {
    SkanFact {
        postback_date: date("2026-12-12"),
        adjust_app_token: token.to_owned(),
        os: None,
        campaign_external_id: campaign.to_owned(),
        installs,
        conversion_values: BTreeMap::from([("5".to_owned(), installs)]),
        revenue_estimated: revenue.map(dec),
        estimated: true,
    }
}

fn active(token: &str, campaign: &str, revenue: &str) -> ActiveRevenueFact {
    ActiveRevenueFact {
        revenue_date: date("2026-12-12"),
        adjust_app_token: token.to_owned(),
        os: None,
        campaign_external_id: campaign.to_owned(),
        ad_rev: dec(revenue),
    }
}

#[tokio::test]
async fn a_cohort_matches_the_campaign_by_the_platform_id_and_takes_app_and_os_from_the_token() {
    let batch = resolved(&directory(), vec![row(cohort(TOKEN_ANDROID, "net-1", None, Some(5)))]).await;
    assert!(batch.unmatched.is_empty());
    let record = &batch.cohorts[0];
    assert_eq!(record.campaign_id, id(1));
    assert_eq!(record.app_id, id(100));
    assert_eq!(record.os, Os::Android);
    assert_eq!(record.creative_id, None);
    assert!(!record.is_skan);
    assert_eq!(record.attributed_installs, Some(5));
}

#[tokio::test]
async fn the_adjust_campaign_map_beats_the_platform_id() {
    let dir = directory()
        .with_adjust_key("net-1", campaign(2, Some(android())))
        .with_campaign("net-1", campaign(1, Some(android())));
    let batch = resolved(&dir, vec![row(cohort(TOKEN_ANDROID, "net-1", None, Some(5)))]).await;
    assert_eq!(batch.cohorts[0].campaign_id, id(2));
}

#[tokio::test]
async fn a_campaign_without_an_app_yet_is_matched_and_gets_the_app_of_the_token() {
    let dir = directory().with_campaign("net-9", campaign(9, None));
    let batch = resolved(&dir, vec![row(cohort(TOKEN_ANDROID, "net-9", None, Some(1)))]).await;
    assert_eq!(batch.cohorts[0].campaign_id, id(9));
    assert_eq!(batch.cohorts[0].app_id, id(100));
}

#[tokio::test]
async fn rows_that_match_nothing_are_returned_with_the_reason_and_not_stored() {
    let dir = directory()
        .with_campaign("net-ios", campaign(5, Some(ios())))
        .with_campaign("net-twice", campaign(6, Some(android())))
        .with_campaign("net-twice", campaign(7, None));
    let mut wrong_os = cohort(TOKEN_ANDROID, "net-1", None, Some(1));
    wrong_os.os = Some(Os::Ios);
    let rows = vec![
        row(cohort("tok_unknown", "net-1", None, Some(1))),
        row(wrong_os),
        row(cohort(TOKEN_ANDROID, "net-missing", None, Some(2))),
        row(cohort(TOKEN_ANDROID, "net-ios", None, Some(3))),
        row(cohort(TOKEN_ANDROID, "net-twice", None, None)),
        FactRow::Skan(skan("tok_unknown", "net-1", 4, None)),
        FactRow::ActiveRevenue(active(TOKEN_ANDROID, "net-missing", "1")),
    ];
    let batch = resolved(&dir, rows).await;
    assert!(batch.cohorts.is_empty() && batch.skan.is_empty() && batch.active_revenue.is_empty());
    let reasons: Vec<UnmatchedReason> = batch.unmatched.iter().map(|row| row.reason).collect();
    assert_eq!(
        reasons,
        vec![
            UnmatchedReason::UnknownAppToken,
            UnmatchedReason::OsMismatch,
            UnmatchedReason::CampaignUnknown,
            UnmatchedReason::CampaignOfOtherApp,
            UnmatchedReason::CampaignAmbiguous,
            UnmatchedReason::UnknownAppToken,
            UnmatchedReason::CampaignUnknown,
        ]
    );
    assert_eq!(
        batch.unmatched[2].installs,
        Some(2),
        "the installs an Orphan Campaign would show"
    );
    assert_eq!(batch.unmatched[4].installs, None);
    assert_eq!(batch.unmatched[5].installs, Some(4));
    assert_eq!(
        batch.unmatched[6].kind,
        contracts::ingest_raw_v1::IngestRawKind::ActiveAdRevenue
    );
    assert_eq!(UnmatchedReason::CampaignUnknown.as_str(), "campaign_unknown");
}

#[tokio::test]
async fn a_creative_matches_through_the_ads_of_the_campaign_before_platform_media() {
    let dir = directory()
        .with_creative(
            "ad-1",
            CreativeRef {
                creative_id: id(31),
                campaign_id: Some(id(1)),
            },
        )
        .with_creative(
            "ad-1",
            CreativeRef {
                creative_id: id(32),
                campaign_id: Some(id(77)),
            },
        )
        .with_creative(
            "media-1",
            CreativeRef {
                creative_id: id(33),
                campaign_id: None,
            },
        );
    let batch = resolved(
        &dir,
        vec![
            row(cohort(TOKEN_ANDROID, "net-1", Some("ad-1"), Some(1))),
            row(cohort(TOKEN_ANDROID, "net-1", Some("media-1"), Some(2))),
        ],
    )
    .await;
    assert_eq!(
        batch.cohorts[0].creative_id,
        Some(id(31)),
        "the ad of another Campaign is not used"
    );
    assert_eq!(batch.cohorts[1].creative_id, Some(id(33)));
}

#[tokio::test]
async fn an_ambiguous_or_unknown_creative_folds_into_the_campaign_row_without_a_creative() {
    let dir = directory()
        .with_creative(
            "ad-x",
            CreativeRef {
                creative_id: id(31),
                campaign_id: Some(id(1)),
            },
        )
        .with_creative(
            "ad-x",
            CreativeRef {
                creative_id: id(32),
                campaign_id: Some(id(1)),
            },
        );
    let batch = resolved(
        &dir,
        vec![
            row(cohort(TOKEN_ANDROID, "net-1", None, Some(4))),
            row(cohort(TOKEN_ANDROID, "net-1", Some("ad-x"), Some(3))),
            row(cohort(TOKEN_ANDROID, "net-1", Some("ad-unknown"), Some(2))),
        ],
    )
    .await;
    assert_eq!(batch.cohorts.len(), 1, "one primary key, one row");
    let record = &batch.cohorts[0];
    assert_eq!(record.creative_id, None);
    assert_eq!(record.attributed_installs, Some(9));
    assert_eq!(record.mmp_clicks, Some(30));
    assert_eq!(record.mmp_impressions, Some(300));
    assert_eq!(record.ad_rev.values()[0], Some(dec("9")), "d0 is known in every part");
    assert_eq!(record.ad_rev.values()[1], None, "d1 is Pending in every part");
}

#[tokio::test]
async fn two_adjust_creatives_of_one_creative_identity_become_one_row() {
    let dir = directory()
        .with_creative(
            "ad-a",
            CreativeRef {
                creative_id: id(31),
                campaign_id: Some(id(1)),
            },
        )
        .with_creative(
            "ad-b",
            CreativeRef {
                creative_id: id(31),
                campaign_id: Some(id(1)),
            },
        );
    let mut first = cohort(TOKEN_ANDROID, "net-1", Some("ad-a"), Some(4));
    first.ad_rev = AgeSeries::from_values([Some(dec("1.5")), Some(dec("2")), None, None, None, None]);
    first.finalized = true;
    let mut second = cohort(TOKEN_ANDROID, "net-1", Some("ad-b"), Some(6));
    second.ad_rev = AgeSeries::from_values([Some(dec("0")), Some(dec("3")), None, None, None, None]);
    second.finalized = false;
    let batch = resolved(&dir, vec![row(first), row(second)]).await;
    assert_eq!(batch.cohorts.len(), 1);
    let record = &batch.cohorts[0];
    assert_eq!(record.creative_id, Some(id(31)));
    assert_eq!(record.attributed_installs, Some(10));
    assert_eq!(record.ad_rev.values()[0], Some(dec("1.5")));
    assert_eq!(record.ad_rev.values()[1], Some(dec("5")));
    assert!(!record.finalized, "finalized only when every part is");
}

#[tokio::test]
async fn pending_stays_pending_when_rows_are_merged_and_zero_stays_zero() {
    let dir = directory().with_creative(
        "ad-a",
        CreativeRef {
            creative_id: id(31),
            campaign_id: Some(id(1)),
        },
    );
    let mut known = cohort(TOKEN_ANDROID, "net-1", Some("ad-a"), Some(0));
    known.mmp_clicks = Some(0);
    let mut pending = cohort(TOKEN_ANDROID, "net-1", Some("ad-a"), None);
    pending.mmp_clicks = None;
    let both_zero = resolved(&dir, vec![row(known.clone()), row(known.clone())]).await;
    assert_eq!(both_zero.cohorts[0].attributed_installs, Some(0));
    assert_eq!(both_zero.cohorts[0].ad_rev.values()[0], Some(dec("0")));
    let with_pending = resolved(&dir, vec![row(known), row(pending)]).await;
    assert_eq!(with_pending.cohorts[0].attributed_installs, None);
    assert_eq!(with_pending.cohorts[0].mmp_clicks, None);
    assert_eq!(with_pending.cohorts[0].ad_rev.values()[0], None);
}

#[tokio::test]
async fn skan_and_active_revenue_resolve_to_their_own_records_and_merge_on_the_primary_key() {
    let dir = directory().with_adjust_key("alias", campaign(1, Some(android())));
    let batch = resolved(
        &dir,
        vec![
            FactRow::Skan(skan(TOKEN_ANDROID, "net-1", 2, Some("1.50"))),
            FactRow::Skan(skan(TOKEN_ANDROID, "alias", 3, None)),
            FactRow::ActiveRevenue(active(TOKEN_ANDROID, "net-1", "0")),
            FactRow::ActiveRevenue(active(TOKEN_ANDROID, "alias", "2.25")),
        ],
    )
    .await;
    assert!(batch.cohorts.is_empty());
    assert_eq!(batch.skan.len(), 1);
    assert_eq!(batch.skan[0].campaign_id, id(1));
    assert_eq!(batch.skan[0].installs, 5);
    assert_eq!(
        serde_json::to_value(&batch.skan[0].conversion_values).unwrap(),
        serde_json::json!({"5": 5})
    );
    assert_eq!(batch.skan[0].revenue_estimated, Some(dec("1.50")));
    assert!(batch.skan[0].estimated);
    assert_eq!(batch.active_revenue.len(), 1);
    assert_eq!(batch.active_revenue[0].ad_rev, dec("2.25"));
    assert_eq!(batch.active_revenue[0].app_id, id(100));
}

#[tokio::test]
async fn delivery_rows_and_empty_batches_need_no_lookup() {
    struct Failing;
    #[async_trait]
    impl AdjustDirectory for Failing {
        async fn apps_by_token(&self, _: &[String]) -> Result<std::collections::HashMap<String, AppRef>, Transient> {
            Err(Transient::new("adjust_app_lookup", "database is down"))
        }
        async fn campaigns_by_adjust_key(
            &self,
            _: &[String],
        ) -> Result<std::collections::HashMap<String, Vec<CampaignRef>>, Transient> {
            unreachable!("not reached when the app lookup fails")
        }
        async fn campaigns_by_external_id(
            &self,
            _: &[String],
        ) -> Result<std::collections::HashMap<String, Vec<CampaignRef>>, Transient> {
            unreachable!("not reached when the app lookup fails")
        }
        async fn creatives_by_external_id(
            &self,
            _: &[String],
        ) -> Result<std::collections::HashMap<String, Vec<CreativeRef>>, Transient> {
            unreachable!("not reached when the app lookup fails")
        }
    }
    assert_eq!(resolve_batch(&Failing, &[]).await.unwrap(), ResolvedBatch::default());
    let err = resolve_batch(&Failing, &[row(cohort(TOKEN_ANDROID, "net-1", None, Some(1)))])
        .await
        .unwrap_err();
    assert_eq!(err.stage, "adjust_app_lookup");
}

#[tokio::test]
async fn country_rows_keep_their_country_and_merge_only_within_it() {
    let dir = directory().with_adjust_key("alias", campaign(1, Some(android())));
    let in_country = |campaign: &str, country: &str, installs: i64| {
        let mut fact = cohort(TOKEN_ANDROID, campaign, None, Some(installs));
        fact.country_code = Some(country.to_owned());
        row(fact)
    };
    let batch = resolved(
        &dir,
        vec![
            in_country("net-1", "US", 2),
            in_country("alias", "US", 3),
            in_country("net-1", "ZZ", 4),
        ],
    )
    .await;
    let mut totals: Vec<_> = batch
        .cohorts
        .iter()
        .map(|record| {
            (
                record.country_code.clone(),
                record.campaign_id,
                record.attributed_installs,
            )
        })
        .collect();
    totals.sort();
    assert_eq!(
        totals,
        vec![
            (Some("US".to_owned()), id(1), Some(5)),
            (Some("ZZ".to_owned()), id(1), Some(4))
        ]
    );
}
