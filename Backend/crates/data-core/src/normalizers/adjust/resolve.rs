use std::collections::{BTreeMap, HashMap, HashSet};
use std::hash::Hash;

use chrono::NaiveDate;
use contracts::ingest_raw_v1::IngestRawKind;
use rust_decimal::Decimal;
use sqlx::types::Uuid;

use crate::ingest::error::Transient;
use crate::ingest::mmp::{ActiveRevenueFact, AgeSeries, CohortFact, SkanFact};
use crate::ingest::rows::{FactRow, Os};

use super::directory::{AdjustDirectory, AppRef, CampaignRef, CreativeRef};

// A row of fact_cohort_daily: the Adjust Cohort with the ids of our own tables. A NULL `creative_id` holds the installs
// Adjust did not (or could not) break down by Creative Identity. With a `country_code` it is a row of
// fact_cohort_country_daily instead.
#[derive(Debug, Clone, PartialEq)]
pub struct CohortRecord {
    pub install_date: NaiveDate,
    pub campaign_id: Uuid,
    pub creative_id: Option<Uuid>,
    pub country_code: Option<String>,
    pub app_id: Uuid,
    pub os: Os,
    pub is_skan: bool,
    pub attributed_installs: Option<i64>,
    pub ad_rev: AgeSeries,
    pub iap_rev: AgeSeries,
    pub sub_rev: AgeSeries,
    pub retention: AgeSeries,
    pub mmp_clicks: Option<i64>,
    pub mmp_impressions: Option<i64>,
    pub finalized: bool,
}

// A row of fact_active_ad_revenue.
#[derive(Debug, Clone, PartialEq)]
pub struct ActiveRevenueRecord {
    pub reporting_date: NaiveDate,
    pub app_id: Uuid,
    pub os: Os,
    pub campaign_id: Uuid,
    pub ad_rev: Decimal,
}

// A row of fact_skan_daily.
#[derive(Debug, Clone, PartialEq)]
pub struct SkanRecord {
    pub postback_date: NaiveDate,
    pub campaign_id: Uuid,
    pub app_id: Uuid,
    pub installs: i64,
    pub conversion_values: BTreeMap<String, i64>,
    pub revenue_estimated: Option<Decimal>,
    pub estimated: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum UnmatchedReason {
    // The Adjust app token is not in adjust_app_map.
    UnknownAppToken,
    // The row's OS is not the OS of the App its token belongs to.
    OsMismatch,
    // No adjust_campaign_map entry and no Campaign with this external id: an Orphan Campaign candidate (FR-EVA-05).
    CampaignUnknown,
    // The Campaign exists but belongs to another App than the app token's.
    CampaignOfOtherApp,
    // Several Campaigns claim the same Adjust campaign id; guessing would put installs on the wrong one.
    CampaignAmbiguous,
}

impl UnmatchedReason {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::UnknownAppToken => "unknown_app_token",
            Self::OsMismatch => "os_mismatch",
            Self::CampaignUnknown => "campaign_unknown",
            Self::CampaignOfOtherApp => "campaign_of_other_app",
            Self::CampaignAmbiguous => "campaign_ambiguous",
        }
    }
}

// An Adjust row that matched no tracked Campaign. It is not stored in a fact table (they need a Campaign id); the
// caller decides what to do with it, for example the Orphan Campaign detection of EVA-006.
#[derive(Debug, Clone, PartialEq)]
pub struct Unmatched {
    pub kind: IngestRawKind,
    pub date: NaiveDate,
    pub adjust_app_token: String,
    pub campaign_external_id: String,
    pub creative_external_id: Option<String>,
    pub installs: Option<i64>,
    pub reason: UnmatchedReason,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct ResolvedBatch {
    pub cohorts: Vec<CohortRecord>,
    pub active_revenue: Vec<ActiveRevenueRecord>,
    pub skan: Vec<SkanRecord>,
    pub unmatched: Vec<Unmatched>,
}

#[derive(Default)]
pub struct Lookups {
    pub apps: HashMap<String, AppRef>,
    pub by_adjust_key: HashMap<String, Vec<CampaignRef>>,
    pub by_external_id: HashMap<String, Vec<CampaignRef>>,
    pub creatives: HashMap<String, Vec<CreativeRef>>,
}

struct Matched {
    app: AppRef,
    campaign: CampaignRef,
}

fn candidates_of_app(candidates: Option<&Vec<CampaignRef>>, app_id: Uuid) -> Vec<CampaignRef> {
    candidates
        .into_iter()
        .flatten()
        .filter(|campaign| campaign.app_id.is_none_or(|owner| owner == app_id))
        .copied()
        .collect()
}

impl Lookups {
    // The App comes from the Adjust app token. The Campaign comes from the explicit adjust_campaign_map first and from
    // the Ad Platform's own campaign id second; a Campaign with an App other than the token's is never taken.
    fn match_campaign(&self, token: &str, os: Option<Os>, campaign_key: &str) -> Result<Matched, UnmatchedReason> {
        let app = *self.apps.get(token).ok_or(UnmatchedReason::UnknownAppToken)?;
        if os.is_some_and(|row_os| row_os != app.os) {
            return Err(UnmatchedReason::OsMismatch);
        }
        let sources = [
            self.by_adjust_key.get(campaign_key),
            self.by_external_id.get(campaign_key),
        ];
        for source in sources {
            let fits = candidates_of_app(source, app.app_id);
            match fits.as_slice() {
                [] => {}
                [only] => {
                    return Ok(Matched { app, campaign: *only });
                }
                _ => return Err(UnmatchedReason::CampaignAmbiguous),
            }
        }
        if sources
            .iter()
            .any(|source| source.is_some_and(|found| !found.is_empty()))
        {
            Err(UnmatchedReason::CampaignOfOtherApp)
        } else {
            Err(UnmatchedReason::CampaignUnknown)
        }
    }

    // An ad of the Campaign beats a Platform Media reference. When the id is ambiguous or unknown the row has no
    // Creative: its installs stay in the Campaign's NULL-creative row instead of landing on a guessed Creative.
    fn match_creative(&self, campaign_id: Uuid, creative_key: Option<&str>) -> Option<Uuid> {
        let refs = self.creatives.get(creative_key?)?;
        let only = |scope: &dyn Fn(&CreativeRef) -> bool| {
            let ids: HashSet<Uuid> = refs.iter().filter(|r| scope(r)).map(|r| r.creative_id).collect();
            (ids.len() == 1).then(|| ids.into_iter().next()).flatten()
        };
        let own_ads = refs.iter().any(|r| r.campaign_id == Some(campaign_id));
        if own_ads {
            return only(&|r| r.campaign_id == Some(campaign_id));
        }
        only(&|r| r.campaign_id.is_none())
    }
}

fn known_sum(left: Option<i64>, right: Option<i64>) -> Option<i64> {
    left.zip(right).map(|(left, right)| left.saturating_add(right))
}

// Pending propagates: a total with one Pending part is Pending.
fn merge_cohort(into: &mut CohortRecord, other: CohortRecord) {
    into.attributed_installs = known_sum(into.attributed_installs, other.attributed_installs);
    into.ad_rev = into.ad_rev.plus(&other.ad_rev);
    into.iap_rev = into.iap_rev.plus(&other.iap_rev);
    into.sub_rev = into.sub_rev.plus(&other.sub_rev);
    into.retention = into.retention.plus(&other.retention);
    into.mmp_clicks = known_sum(into.mmp_clicks, other.mmp_clicks);
    into.mmp_impressions = known_sum(into.mmp_impressions, other.mmp_impressions);
    into.finalized = into.finalized && other.finalized;
}

fn merge_skan(into: &mut SkanRecord, other: SkanRecord) {
    into.installs = into.installs.saturating_add(other.installs);
    for (value, count) in other.conversion_values {
        let slot = into.conversion_values.entry(value).or_insert(0);
        *slot = slot.saturating_add(count);
    }
    into.revenue_estimated = match (into.revenue_estimated, other.revenue_estimated) {
        (Some(left), Some(right)) => Some(left.checked_add(right).unwrap_or(Decimal::MAX)),
        (left, right) => left.or(right),
    };
    into.estimated = into.estimated || other.estimated;
}

// Records with the same primary key become one, in order of first appearance: two Adjust creative ids that resolve to
// the same Creative Identity, or two Adjust campaign keys of the same Campaign, must not hit one row twice.
fn merge_by_key<T, K: Hash + Eq>(records: Vec<T>, key: impl Fn(&T) -> K, merge: impl Fn(&mut T, T)) -> Vec<T> {
    let mut index: HashMap<K, usize> = HashMap::new();
    let mut merged: Vec<T> = Vec::with_capacity(records.len());
    for record in records {
        match index.get(&key(&record)) {
            Some(at) => merge(&mut merged[*at], record),
            None => {
                index.insert(key(&record), merged.len());
                merged.push(record);
            }
        }
    }
    merged
}

fn unmatched_cohort(fact: &CohortFact, reason: UnmatchedReason) -> Unmatched {
    Unmatched {
        kind: IngestRawKind::Cohort,
        date: fact.install_date,
        adjust_app_token: fact.adjust_app_token.clone(),
        campaign_external_id: fact.campaign_external_id.clone(),
        creative_external_id: fact.creative_external_id.clone(),
        installs: fact.attributed_installs,
        reason,
    }
}

fn unmatched_active(fact: &ActiveRevenueFact, reason: UnmatchedReason) -> Unmatched {
    Unmatched {
        kind: IngestRawKind::ActiveAdRevenue,
        date: fact.revenue_date,
        adjust_app_token: fact.adjust_app_token.clone(),
        campaign_external_id: fact.campaign_external_id.clone(),
        creative_external_id: None,
        installs: None,
        reason,
    }
}

fn unmatched_skan(fact: &SkanFact, reason: UnmatchedReason) -> Unmatched {
    Unmatched {
        kind: IngestRawKind::Skan,
        date: fact.postback_date,
        adjust_app_token: fact.adjust_app_token.clone(),
        campaign_external_id: fact.campaign_external_id.clone(),
        creative_external_id: None,
        installs: Some(fact.installs),
        reason,
    }
}

// Matches every MMP fact to our Campaign, App and Creative with the lookups already read. Delivery and structure
// facts are not MMP rows and are ignored.
pub fn resolve(lookups: &Lookups, rows: &[FactRow]) -> ResolvedBatch {
    let mut cohorts = Vec::new();
    let mut active = Vec::new();
    let mut skan = Vec::new();
    let mut unmatched = Vec::new();
    for row in rows {
        match row {
            FactRow::Delivery(_) | FactRow::CountryDelivery(_) | FactRow::Structure(_) => {}
            FactRow::Cohort(fact) => {
                match lookups.match_campaign(&fact.adjust_app_token, fact.os, &fact.campaign_external_id) {
                    Ok(found) => cohorts.push(CohortRecord {
                        install_date: fact.install_date,
                        campaign_id: found.campaign.campaign_id,
                        creative_id: lookups
                            .match_creative(found.campaign.campaign_id, fact.creative_external_id.as_deref()),
                        country_code: fact.country_code.clone(),
                        app_id: found.app.app_id,
                        os: found.app.os,
                        is_skan: false,
                        attributed_installs: fact.attributed_installs,
                        ad_rev: fact.ad_rev,
                        iap_rev: fact.iap_rev,
                        sub_rev: fact.sub_rev,
                        retention: fact.retention,
                        mmp_clicks: fact.mmp_clicks,
                        mmp_impressions: fact.mmp_impressions,
                        finalized: fact.finalized,
                    }),
                    Err(reason) => unmatched.push(unmatched_cohort(fact, reason)),
                }
            }
            FactRow::ActiveRevenue(fact) => {
                match lookups.match_campaign(&fact.adjust_app_token, fact.os, &fact.campaign_external_id) {
                    Ok(found) => active.push(ActiveRevenueRecord {
                        reporting_date: fact.revenue_date,
                        app_id: found.app.app_id,
                        os: found.app.os,
                        campaign_id: found.campaign.campaign_id,
                        ad_rev: fact.ad_rev,
                    }),
                    Err(reason) => unmatched.push(unmatched_active(fact, reason)),
                }
            }
            FactRow::Skan(fact) => {
                match lookups.match_campaign(&fact.adjust_app_token, fact.os, &fact.campaign_external_id) {
                    Ok(found) => skan.push(SkanRecord {
                        postback_date: fact.postback_date,
                        campaign_id: found.campaign.campaign_id,
                        app_id: found.app.app_id,
                        installs: fact.installs,
                        conversion_values: fact.conversion_values.clone(),
                        revenue_estimated: fact.revenue_estimated,
                        estimated: fact.estimated,
                    }),
                    Err(reason) => unmatched.push(unmatched_skan(fact, reason)),
                }
            }
        }
    }
    ResolvedBatch {
        cohorts: merge_by_key(
            cohorts,
            |record| {
                (
                    record.install_date,
                    record.campaign_id,
                    record.creative_id,
                    record.country_code.clone(),
                )
            },
            merge_cohort,
        ),
        active_revenue: merge_by_key(
            active,
            |record| (record.reporting_date, record.campaign_id),
            |into, other| into.ad_rev = into.ad_rev.checked_add(other.ad_rev).unwrap_or(Decimal::MAX),
        ),
        skan: merge_by_key(skan, |record| (record.postback_date, record.campaign_id), merge_skan),
        unmatched,
    }
}

fn distinct(values: impl Iterator<Item = String>) -> Vec<String> {
    let set: HashSet<String> = values.collect();
    let mut list: Vec<String> = set.into_iter().collect();
    list.sort();
    list
}

// Reads what matching needs in at most four queries for the whole batch, then matches in memory. A lookup that fails
// is transient: the message stays pending and is processed again.
pub async fn resolve_batch(directory: &dyn AdjustDirectory, rows: &[FactRow]) -> Result<ResolvedBatch, Transient> {
    let mut tokens = Vec::new();
    let mut campaigns = Vec::new();
    let mut creatives = Vec::new();
    for row in rows {
        match row {
            FactRow::Delivery(_) | FactRow::CountryDelivery(_) | FactRow::Structure(_) => {}
            FactRow::Cohort(fact) => {
                tokens.push(fact.adjust_app_token.clone());
                campaigns.push(fact.campaign_external_id.clone());
                creatives.extend(fact.creative_external_id.clone());
            }
            FactRow::ActiveRevenue(fact) => {
                tokens.push(fact.adjust_app_token.clone());
                campaigns.push(fact.campaign_external_id.clone());
            }
            FactRow::Skan(fact) => {
                tokens.push(fact.adjust_app_token.clone());
                campaigns.push(fact.campaign_external_id.clone());
            }
        }
    }
    let tokens = distinct(tokens.into_iter());
    let campaigns = distinct(campaigns.into_iter());
    let creatives = distinct(creatives.into_iter());
    if tokens.is_empty() {
        return Ok(ResolvedBatch::default());
    }
    let lookups = Lookups {
        apps: directory.apps_by_token(&tokens).await?,
        by_adjust_key: directory.campaigns_by_adjust_key(&campaigns).await?,
        by_external_id: directory.campaigns_by_external_id(&campaigns).await?,
        creatives: if creatives.is_empty() {
            HashMap::new()
        } else {
            directory.creatives_by_external_id(&creatives).await?
        },
    };
    Ok(resolve(&lookups, rows))
}
