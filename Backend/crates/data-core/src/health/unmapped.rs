// Unmapped Campaign: a Campaign that has Spend but no App (spec 7.5b). Its Spend stays out of Cost Export until an
// admin assigns the App. The writer opens the alert when it first creates such a Campaign; the sweep covers the ones
// that lost their App later and resolves the alerts of Campaigns that have an App now.

use sqlx::PgConnection;

const KIND: &str = "unmapped_campaign";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Sweep {
    pub opened: u64,
    pub resolved: u64,
}

// The ref is the same {campaign_id} object the writer uses, so both sides share one open alert per Campaign. A Campaign
// whose alert is open is skipped before its facts are read: that is nearly every Unmapped Campaign on every sweep.
pub async fn sweep(conn: &mut PgConnection) -> Result<Sweep, sqlx::Error> {
    let resolved = sqlx::query(
        "UPDATE data_health_alerts a SET status = 'resolved', resolved_at = now() \
         WHERE a.kind = $1 AND a.status = 'open' AND EXISTS ( \
           SELECT 1 FROM campaigns c WHERE c.id::text = a.ref ->> 'campaign_id' AND c.app_id IS NOT NULL)",
    )
    .bind(KIND)
    .execute(&mut *conn)
    .await?
    .rows_affected();
    let opened = sqlx::query(
        "INSERT INTO data_health_alerts (kind, ref) \
         SELECT $1, jsonb_build_object('campaign_id', c.id::text) FROM campaigns c \
         WHERE c.app_id IS NULL AND NOT EXISTS ( \
           SELECT 1 FROM data_health_alerts a WHERE a.kind = $1 AND a.status = 'open' \
             AND a.ref = jsonb_build_object('campaign_id', c.id::text)) AND EXISTS ( \
           SELECT 1 FROM fact_delivery_hourly f WHERE f.campaign_id = c.id AND f.app_id IS NULL AND f.spend_usd > 0) \
         ON CONFLICT (kind, ref) WHERE status = 'open' DO NOTHING",
    )
    .bind(KIND)
    .execute(&mut *conn)
    .await?
    .rows_affected();
    Ok(Sweep { opened, resolved })
}
