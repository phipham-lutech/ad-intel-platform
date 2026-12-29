import type {
  AlertCounts,
  AlertFilter,
  AlertKind,
  AlertRecord,
  AlertStatus,
  DataHealthRepository,
  FreshnessFilter,
  FreshnessRecord,
  GapFilter,
  GapRecord,
  GapStatus,
  HoldFilter,
  HoldRecord,
  HoldStatus,
  HoldTransaction,
  PullBlock,
  ReconciliationSummaryRecord,
} from "./data-health.repository";
import type { HourSyncItem, ReconcileScope } from "./data-health.schemas";
import type { Pool, PoolClient } from "pg";

interface GapRow {
  platform_code: string;
  ad_account_id: string;
  ad_account_name: string;
  reporting_date: string;
  reporting_hour: number;
  kind: string;
  status: GapStatus;
  last_synced_at: Date | null;
}

interface HoldRow {
  id: string;
  source: string;
  ad_account_id: string;
  reporting_date: string;
  reporting_hour: number;
  kind: string;
  rule: string;
  observed: string;
  baseline: string;
  status: HoldStatus;
  resolved_by: string | null;
  created_at: Date;
}

interface FreshnessRow {
  platform_code: string;
  ad_account_id: string;
  ad_account_name: string;
  latest_ok_date: string | null;
  latest_ok_hour: number | null;
  last_synced_at: Date | null;
  rate_limited_until: Date | null;
  pull_blocked_by: PullBlock | null;
}

interface AlertRow {
  id: string;
  kind: AlertKind;
  ref: Record<string, unknown>;
  status: AlertStatus;
  created_at: Date;
}

const HOLD_COLUMNS = `id, source, ad_account_id, to_char(reporting_date, 'YYYY-MM-DD') AS reporting_date,
  reporting_hour::int AS reporting_hour, kind, rule, observed::text AS observed, baseline::text AS baseline, status,
  resolved_by, created_at`;

function toGap(row: GapRow): GapRecord {
  return {
    platform: row.platform_code,
    adAccountId: row.ad_account_id,
    adAccountName: row.ad_account_name,
    reportingDate: row.reporting_date,
    reportingHour: row.reporting_hour,
    kind: row.kind,
    status: row.status,
    lastSyncedAt: row.last_synced_at,
  };
}

function toHold(row: HoldRow): HoldRecord {
  return {
    id: row.id,
    platform: row.source,
    adAccountId: row.ad_account_id,
    reportingDate: row.reporting_date,
    reportingHour: row.reporting_hour,
    kind: row.kind,
    rule: row.rule,
    observed: row.observed,
    baseline: row.baseline,
    status: row.status,
    resolvedBy: row.resolved_by,
    createdAt: row.created_at,
  };
}

class PgHoldTransaction implements HoldTransaction {
  constructor(private readonly client: PoolClient) {}

  async lockHold(id: string): Promise<HoldRecord | null> {
    const result = await this.client.query<HoldRow>(
      `SELECT ${HOLD_COLUMNS} FROM anomaly_holds WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const row = result.rows[0];
    return row === undefined ? null : toHold(row);
  }

  async markReleased(id: string, userId: string): Promise<HoldRecord> {
    const result = await this.client.query<HoldRow>(
      `UPDATE anomaly_holds SET status = 'released', resolved_at = now(), resolved_by = $2 WHERE id = $1
       RETURNING ${HOLD_COLUMNS}`,
      [id, userId],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error(`anomaly hold ${id} vanished while it was locked`);
    return toHold(row);
  }

  // The writer of anomaly alerts (data-core) puts the hold id in ref.hold_id; an alert without it stays open.
  async resolveAnomalyAlerts(holdId: string): Promise<void> {
    await this.client.query(
      `UPDATE data_health_alerts SET status = 'resolved', resolved_at = now()
       WHERE status = 'open' AND kind = 'anomaly' AND ref ->> 'hold_id' = $1`,
      [holdId],
    );
  }
}

export class PgDataHealthRepository implements DataHealthRepository {
  constructor(private readonly pool: Pool) {}

  // Ad Platform hours still missing: pending or being retried, on tracked Ad Accounts. Adjust rows have no Ad Account.
  async listGaps(filter: GapFilter): Promise<GapRecord[]> {
    const result = await this.pool.query<GapRow>(
      `SELECT w.platform_code, w.ad_account_id, a.name AS ad_account_name,
              to_char(w.reporting_date, 'YYYY-MM-DD') AS reporting_date, w.reporting_hour::int AS reporting_hour,
              w.kind, w.status, w.last_synced_at
       FROM ingestion_watermarks w
       JOIN ad_accounts a ON a.id = w.ad_account_id
       WHERE w.status IN ('pending', 'gap_retrying') AND a.is_tracked
         AND ($1::text IS NULL OR w.platform_code = $1) AND ($2::uuid IS NULL OR w.ad_account_id = $2)
       ORDER BY w.reporting_date DESC, w.reporting_hour DESC, w.platform_code, a.name, w.ad_account_id, w.kind
       OFFSET $3 LIMIT $4`,
      [filter.platform ?? null, filter.adAccountId ?? null, filter.offset, filter.limit],
    );
    return result.rows.map(toGap);
  }

  // Every tracked Ad Account, even one without a successful delivery pull yet (its fields are null then). The newest
  // hour and the newest sync come from the Account's ok delivery watermarks only, read in one pass for the whole page.
  async listFreshness(filter: FreshnessFilter): Promise<FreshnessRecord[]> {
    const result = await this.pool.query<FreshnessRow>(
      `WITH page AS (
         SELECT a.id, a.platform_code, a.name, a.rate_limited_until, a.credential_id
         FROM ad_accounts a
         WHERE a.is_tracked AND ($1::text IS NULL OR a.platform_code = $1)
         ORDER BY a.name, a.id
         OFFSET $2 LIMIT $3
       ), pulled AS (
         SELECT w.ad_account_id, max(w.reporting_date + make_interval(hours => w.reporting_hour)) AS latest_ok,
                max(greatest(w.last_synced_at, w.checked_at)) AS last_synced_at
         FROM ingestion_watermarks w
         WHERE w.ad_account_id IN (SELECT id FROM page) AND w.kind = 'delivery' AND w.status = 'ok'
         GROUP BY w.ad_account_id
       )
       SELECT page.platform_code, page.id AS ad_account_id, page.name AS ad_account_name,
              to_char(pulled.latest_ok, 'YYYY-MM-DD') AS latest_ok_date,
              extract(hour FROM pulled.latest_ok)::int AS latest_ok_hour, pulled.last_synced_at,
              CASE WHEN page.rate_limited_until > now() THEN page.rate_limited_until END AS rate_limited_until,
              CASE WHEN c.id IS NULL THEN 'credential_missing'
                   WHEN c.status <> 'active' THEN 'credential_' || c.status END AS pull_blocked_by
       FROM page LEFT JOIN pulled ON pulled.ad_account_id = page.id
       LEFT JOIN credentials c ON c.id = page.credential_id
       ORDER BY page.name, page.id`,
      [filter.platform ?? null, filter.offset, filter.limit],
    );
    return result.rows.map((row) => ({
      platform: row.platform_code,
      adAccountId: row.ad_account_id,
      adAccountName: row.ad_account_name,
      latestOkDate: row.latest_ok_date,
      latestOkHour: row.latest_ok_hour,
      lastSyncedAt: row.last_synced_at,
      rateLimitedUntil: row.rate_limited_until,
      pullBlockedBy: row.pull_blocked_by,
    }));
  }

  async listHolds(filter: HoldFilter): Promise<HoldRecord[]> {
    const result = await this.pool.query<HoldRow>(
      `SELECT ${HOLD_COLUMNS} FROM anomaly_holds
       WHERE status = $1 AND ($2::text IS NULL OR source = $2) AND ($3::uuid IS NULL OR ad_account_id = $3)
       ORDER BY created_at DESC, id
       OFFSET $4 LIMIT $5`,
      [filter.status, filter.platform ?? null, filter.adAccountId ?? null, filter.offset, filter.limit],
    );
    return result.rows.map(toHold);
  }

  async listAlerts(filter: AlertFilter): Promise<AlertRecord[]> {
    const result = await this.pool.query<AlertRow>(
      `SELECT id, kind, ref, status, created_at FROM data_health_alerts
       WHERE status = $1 AND ($2::text IS NULL OR kind = $2)
       ORDER BY created_at DESC, id
       OFFSET $3 LIMIT $4`,
      [filter.status, filter.kind ?? null, filter.offset, filter.limit],
    );
    return result.rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      ref: row.ref,
      status: row.status,
      createdAt: row.created_at,
    }));
  }

  // Alerts carry their Ad Platform in ref.platform, when they have one at all. An alert without it is global and counts
  // under every platform, the same way the alert list is filtered on the page.
  async countOpen(platform: string | undefined): Promise<Partial<AlertCounts>> {
    const result = await this.pool.query<{ kind: AlertKind; total: number }>(
      `SELECT 'gap' AS kind, count(*)::int AS total
       FROM ingestion_watermarks w
       JOIN ad_accounts a ON a.id = w.ad_account_id
       WHERE w.status IN ('pending', 'gap_retrying') AND a.is_tracked AND ($1::text IS NULL OR w.platform_code = $1)
       UNION ALL
       SELECT 'anomaly', count(*)::int FROM anomaly_holds WHERE status = 'open' AND ($1::text IS NULL OR source = $1)
       UNION ALL
       SELECT kind, count(*)::int FROM data_health_alerts
       WHERE status = 'open' AND kind NOT IN ('gap', 'anomaly')
         AND ($1::text IS NULL OR ref ->> 'platform' IS NULL OR ref ->> 'platform' = $1)
       GROUP BY kind`,
      [platform ?? null],
    );
    return Object.fromEntries(result.rows.map((row) => [row.kind, row.total]));
  }

  async reconciliationSummary(): Promise<ReconciliationSummaryRecord> {
    const result = await this.pool.query<{
      last_run_at: Date | null;
      last_failed_at: Date | null;
      last_error: string | null;
      suspect_hours: string;
    }>(
      `WITH last_ok AS (SELECT max(finished_at) AS at FROM reconciliation_runs WHERE status = 'ok'),
            last_failed AS (
              SELECT finished_at AS at, error FROM reconciliation_runs WHERE status = 'failed'
              ORDER BY finished_at DESC LIMIT 1
            )
       SELECT (SELECT at FROM last_ok) AS last_run_at,
              (SELECT at FROM last_failed) AS last_failed_at,
              (SELECT f.error FROM last_failed f, last_ok o WHERE o.at IS NULL OR f.at > o.at) AS last_error,
              (SELECT count(*) FROM ingestion_watermarks w
                 JOIN ad_accounts a ON a.id = w.ad_account_id AND a.is_tracked
                WHERE w.kind = 'delivery' AND w.source = a.platform_code AND w.suspect) AS suspect_hours`,
    );
    const row = result.rows[0];
    return {
      lastRunAt: row?.last_run_at?.toISOString() ?? null,
      lastFailedAt: row?.last_failed_at?.toISOString() ?? null,
      lastError: row?.last_error ?? null,
      suspectHours: Number(row?.suspect_hours ?? 0),
    };
  }

  async queueReconcile(requestedBy: string, adAccountId: string | null, scope: ReconcileScope): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO reconcile_requests (requested_by, ad_account_id, scope)
       SELECT $1, $2, $3 WHERE NOT EXISTS (SELECT 1 FROM reconcile_requests WHERE status IN ('queued', 'running'))
       ON CONFLICT DO NOTHING`,
      [requestedBy, adAccountId, scope],
    );
    return (result.rowCount ?? 0) === 1;
  }

  async queueHourSync(requestedBy: string, items: readonly HourSyncItem[]): Promise<boolean> {
    const result = await this.pool.query(
      `WITH items AS (
         SELECT * FROM jsonb_to_recordset($2::jsonb) AS item(ad_account_id uuid, reporting_date date, hours smallint[])
       )
       INSERT INTO hour_sync_requests (requested_by, ad_account_id, reporting_date, hours)
       SELECT $1, ad_account_id, reporting_date, hours FROM items
       WHERE NOT EXISTS (
         SELECT 1 FROM items i WHERE NOT EXISTS (SELECT 1 FROM ad_accounts a WHERE a.id = i.ad_account_id)
       )`,
      [requestedBy, JSON.stringify(items)],
    );
    return result.rowCount === items.length;
  }

  async transaction<T>(work: (tx: HoldTransaction) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const value = await work(new PgHoldTransaction(client));
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
