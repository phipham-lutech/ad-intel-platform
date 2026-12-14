use std::collections::HashMap;

use chrono::NaiveDate;
use rust_decimal::Decimal;
use sqlx::PgConnection;
use sqlx::types::Uuid;

use super::decide::{PriorHold, PriorStatus};
use super::rules::{Finding, Rule};
use crate::ingest::time::ReportingSlot;

const KIND: &str = "delivery";

// Identifies the Ad Account watermark a hold belongs to. anomaly_holds holds Ad Account watermarks only.
#[derive(Debug, Clone, Copy)]
pub struct HoldScope<'a> {
    pub source: &'a str,
    pub ad_account_id: Uuid,
}

type PriorRow = (Uuid, NaiveDate, i16, String, String, Decimal);

// The newest hold of every rule on the given Reporting Hours: open ones win, otherwise the latest released one.
pub async fn load_prior(
    conn: &mut PgConnection,
    scope: HoldScope<'_>,
    slots: &[ReportingSlot],
) -> Result<HashMap<ReportingSlot, Vec<PriorHold>>, sqlx::Error> {
    let mut found: HashMap<ReportingSlot, Vec<PriorHold>> = HashMap::new();
    if slots.is_empty() {
        return Ok(found);
    }
    let dates: Vec<NaiveDate> = slots.iter().map(|slot| slot.date).collect();
    let hours: Vec<i16> = slots.iter().map(|slot| i16::from(slot.hour)).collect();
    let rows: Vec<PriorRow> = sqlx::query_as(
        "SELECT DISTINCT ON (h.reporting_date, h.reporting_hour, h.rule) \
                h.id, h.reporting_date, h.reporting_hour, h.rule, h.status, h.observed \
         FROM anomaly_holds h \
         JOIN unnest($3::date[], $4::smallint[]) AS s(d, hr) ON s.d = h.reporting_date AND s.hr = h.reporting_hour \
         WHERE h.source = $1 AND h.ad_account_id = $2 AND h.kind = $5 \
         ORDER BY h.reporting_date, h.reporting_hour, h.rule, (h.status = 'open') DESC, h.created_at DESC",
    )
    .bind(scope.source)
    .bind(scope.ad_account_id)
    .bind(&dates)
    .bind(&hours)
    .bind(KIND)
    .fetch_all(&mut *conn)
    .await?;
    for (id, date, hour, rule, status, observed) in rows {
        let (Ok(hour), Some(rule)) = (u8::try_from(hour), Rule::parse(&rule)) else {
            continue;
        };
        let status = if status == "open" {
            PriorStatus::Open
        } else {
            PriorStatus::Released
        };
        found.entry(ReportingSlot { date, hour }).or_default().push(PriorHold {
            id,
            rule,
            status,
            observed,
        });
    }
    Ok(found)
}

// Opens a hold and the Data Health alert that points at it. The watermark row of the slot must exist already.
pub async fn create_hold(
    conn: &mut PgConnection,
    scope: HoldScope<'_>,
    slot: ReportingSlot,
    finding: &Finding,
) -> Result<Uuid, sqlx::Error> {
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO anomaly_holds \
           (source, ad_account_id, reporting_date, reporting_hour, kind, rule, observed, baseline) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id",
    )
    .bind(scope.source)
    .bind(scope.ad_account_id)
    .bind(slot.date)
    .bind(i16::from(slot.hour))
    .bind(KIND)
    .bind(finding.rule.code())
    .bind(finding.observed)
    .bind(finding.baseline)
    .fetch_one(&mut *conn)
    .await?;
    sqlx::query(
        "INSERT INTO data_health_alerts (kind, ref) \
         VALUES ('anomaly', jsonb_build_object('anomaly_hold_id', $1::text)) \
         ON CONFLICT (kind, ref) WHERE status = 'open' DO NOTHING",
    )
    .bind(id.to_string())
    .execute(&mut *conn)
    .await?;
    Ok(id)
}

// A later pull of a held hour still looks anomalous but with another number: the hold keeps the latest reading, so the
// next pull is compared with it.
pub async fn refresh_hold(conn: &mut PgConnection, id: Uuid, finding: &Finding) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE anomaly_holds SET observed = $2, baseline = $3 WHERE id = $1 AND status = 'open'")
        .bind(id)
        .bind(finding.observed)
        .bind(finding.baseline)
        .execute(&mut *conn)
        .await?;
    Ok(())
}

// Automatic release: resolved_by stays NULL, which is how the API tells it from an operator release.
pub async fn release_holds(conn: &mut PgConnection, ids: &[Uuid]) -> Result<(), sqlx::Error> {
    if ids.is_empty() {
        return Ok(());
    }
    sqlx::query(
        "UPDATE anomaly_holds SET status = 'released', resolved_at = now() WHERE id = ANY($1) AND status = 'open'",
    )
    .bind(ids)
    .execute(&mut *conn)
    .await?;
    resolve_alerts(conn, ids).await
}

pub async fn resolve_alerts(conn: &mut PgConnection, hold_ids: &[Uuid]) -> Result<(), sqlx::Error> {
    if hold_ids.is_empty() {
        return Ok(());
    }
    let texts: Vec<String> = hold_ids.iter().map(Uuid::to_string).collect();
    sqlx::query(
        "UPDATE data_health_alerts SET status = 'resolved', resolved_at = now() \
         WHERE kind = 'anomaly' AND status = 'open' AND ref ->> 'anomaly_hold_id' = ANY($1)",
    )
    .bind(&texts)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

// After an operator release has been applied, the alerts of every released hold on the slots are done.
pub async fn resolve_alerts_for_slots(
    conn: &mut PgConnection,
    scope: HoldScope<'_>,
    slots: &[ReportingSlot],
) -> Result<(), sqlx::Error> {
    if slots.is_empty() {
        return Ok(());
    }
    let dates: Vec<NaiveDate> = slots.iter().map(|slot| slot.date).collect();
    let hours: Vec<i16> = slots.iter().map(|slot| i16::from(slot.hour)).collect();
    sqlx::query(
        "UPDATE data_health_alerts SET status = 'resolved', resolved_at = now() \
         WHERE kind = 'anomaly' AND status = 'open' AND ref ->> 'anomaly_hold_id' IN ( \
           SELECT h.id::text FROM anomaly_holds h \
           JOIN unnest($3::date[], $4::smallint[]) AS s(d, hr) ON s.d = h.reporting_date AND s.hr = h.reporting_hour \
           WHERE h.source = $1 AND h.ad_account_id = $2 AND h.kind = $5 AND h.status = 'released')",
    )
    .bind(scope.source)
    .bind(scope.ad_account_id)
    .bind(&dates)
    .bind(&hours)
    .bind(KIND)
    .execute(&mut *conn)
    .await?;
    Ok(())
}
