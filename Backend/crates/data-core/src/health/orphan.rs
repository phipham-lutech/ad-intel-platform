// Orphan Campaign: Installs on the MMP that match no Campaign we track (FR-EVA-05). The Adjust matcher returns those
// rows as `Unmatched` instead of storing them, because a fact row needs a Campaign id; this module turns them into
// alerts so the Installs are not lost silently.

use std::collections::BTreeSet;

use serde_json::{Value, json};
use sqlx::PgConnection;

use crate::normalizers::adjust::Unmatched;

const KIND: &str = "orphan_campaign";

// One alert per Adjust app token, Adjust campaign id and reason. A row that carries Installs, or whose Installs are
// still Pending, counts; a row of zero Installs has nothing to lose.
pub fn orphan_refs(unmatched: &[Unmatched]) -> Vec<Value> {
    let keys: BTreeSet<(&str, &str, &str)> = unmatched
        .iter()
        .filter(|row| row.installs != Some(0))
        .map(|row| {
            (
                row.adjust_app_token.as_str(),
                row.campaign_external_id.as_str(),
                row.reason.as_str(),
            )
        })
        .collect();
    keys.into_iter()
        .map(|(token, campaign, reason)| {
            json!({ "adjust_app_token": token, "campaign_external_id": campaign, "reason": reason })
        })
        .collect()
}

// Opens the alerts that are not open yet and returns how many it opened.
pub async fn record(conn: &mut PgConnection, unmatched: &[Unmatched]) -> Result<u64, sqlx::Error> {
    let refs = orphan_refs(unmatched);
    if refs.is_empty() {
        return Ok(0);
    }
    let result = sqlx::query(
        "INSERT INTO data_health_alerts (kind, ref) SELECT $1, r FROM unnest($2::jsonb[]) AS r \
         ON CONFLICT (kind, ref) WHERE status = 'open' DO NOTHING",
    )
    .bind(KIND)
    .bind(&refs)
    .execute(&mut *conn)
    .await?;
    Ok(result.rows_affected())
}

// Resolves the alerts whose cause has been fixed: the Campaign is tracked now (by Ad Platform id or by the admin's
// adjust_campaign_map), or the Adjust app token belongs to an App now. The other reasons need an operator decision and
// stay open.
pub async fn resolve_matched(conn: &mut PgConnection) -> Result<u64, sqlx::Error> {
    let result = sqlx::query(
        "UPDATE data_health_alerts a SET status = 'resolved', resolved_at = now() \
         WHERE a.kind = $1 AND a.status = 'open' AND ( \
           (a.ref ->> 'reason' = 'campaign_unknown' AND ( \
              EXISTS (SELECT 1 FROM campaigns c WHERE c.external_id = a.ref ->> 'campaign_external_id') \
              OR EXISTS (SELECT 1 FROM adjust_campaign_map m \
                         WHERE m.adjust_campaign_key = a.ref ->> 'campaign_external_id'))) \
           OR (a.ref ->> 'reason' = 'unknown_app_token' AND EXISTS ( \
              SELECT 1 FROM adjust_app_map p WHERE p.adjust_app_token = a.ref ->> 'adjust_app_token')))",
    )
    .bind(KIND)
    .execute(&mut *conn)
    .await?;
    Ok(result.rows_affected())
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;
    use contracts::ingest_raw_v1::IngestRawKind;

    use super::*;
    use crate::normalizers::adjust::UnmatchedReason;

    fn row(campaign: &str, installs: Option<i64>, reason: UnmatchedReason) -> Unmatched {
        Unmatched {
            kind: IngestRawKind::Cohort,
            date: NaiveDate::from_ymd_opt(2026, 12, 12).unwrap(),
            adjust_app_token: "tok".to_owned(),
            campaign_external_id: campaign.to_owned(),
            creative_external_id: None,
            installs,
            reason,
        }
    }

    #[test]
    fn rows_of_one_campaign_and_reason_make_one_ref_and_zero_install_rows_make_none() {
        let refs = orphan_refs(&[
            row("net-1", Some(3), UnmatchedReason::CampaignUnknown),
            row("net-1", None, UnmatchedReason::CampaignUnknown),
            row("net-2", Some(0), UnmatchedReason::CampaignUnknown),
            row("net-1", Some(1), UnmatchedReason::CampaignAmbiguous),
        ]);
        assert_eq!(
            refs,
            vec![
                json!({"adjust_app_token": "tok", "campaign_external_id": "net-1", "reason": "campaign_ambiguous"}),
                json!({"adjust_app_token": "tok", "campaign_external_id": "net-1", "reason": "campaign_unknown"}),
            ]
        );
    }

    #[test]
    fn nothing_unmatched_makes_no_refs() {
        assert!(orphan_refs(&[]).is_empty());
    }
}
