import type {
  AccountListing,
  AccountState,
  AccountStatusChanges,
  BackfillDay,
  BackfillKind,
  BackfillPlan,
  CredentialStatus,
  DeliveryWatermark,
  DiscoveredAccount,
  DiscoveryCredential,
  GapHour,
  HourSyncRequest,
  ReconcileRequest,
  ReconcileRequestScope,
  ReconciliationRun,
  SavedAccount,
  SuspectHour,
  SchedulerStore,
  TrackedAccount,
  WatermarkStatus,
} from "./types";
import type { AdAccountStatus } from "@adintel/platform-clients";
import type { Pool, PoolClient } from "pg";

interface TrackedRow {
  id: string;
  platform_code: string;
  external_id: string;
  credential_id: string;
}

// An account is pulled when the admin tracks it and the platform has not reported it disabled, suspended, closed or no
// longer listed (platform_status, read when its credential is created or rotated and by account-discovery).
const PULLABLE = "a.is_tracked AND a.platform_status <> 'inactive'";

const TRACKED_FROM = `
  FROM ad_accounts a
  JOIN credentials c ON c.id = a.credential_id AND c.status = 'active'
  JOIN ad_platforms p ON p.code = a.platform_code AND p.is_active
  WHERE ${PULLABLE}`;

function trackedOf(row: TrackedRow): TrackedAccount {
  return { id: row.id, platform: row.platform_code, externalId: row.external_id, credentialId: row.credential_id };
}

// FOR SHARE makes a rotation wait until the statuses are written, so it always has the last word.
const SAME_CREDENTIAL = "SELECT 1 FROM credentials WHERE id = $1 AND status = 'active' AND secret_enc = $2 FOR SHARE";

// Only accounts this credential owns: another credential that merely sees one does not decide about it. A status that
// was not read keeps the stored one, except that NOT_LISTED no longer holds for an account that is listed again. $6
// says whether an account missing from the list is off the credential ($5 is then the whole list).
const SAVE_STATUSES = `
  WITH owned AS (
    SELECT a.id, a.platform_status AS old_status, a.platform_status_reason AS old_reason,
           r.status AS read_status, r.reason AS read_reason, a.external_id = ANY($5::text[]) AS listed
    FROM ad_accounts a
    LEFT JOIN unnest($2::text[], $3::text[], $4::text[]) AS r(external_id, status, reason)
      ON r.external_id = a.external_id
    WHERE a.credential_id = $1 AND ($6::boolean OR a.external_id = ANY($5::text[]))
    ORDER BY a.id
    FOR UPDATE OF a
  ), checked AS (
    SELECT id, old_status,
           CASE WHEN NOT listed THEN 'inactive'
                WHEN read_status IS NOT NULL THEN read_status
                WHEN old_reason = 'NOT_LISTED' THEN 'unknown'
                ELSE old_status END AS status,
           CASE WHEN NOT listed THEN
                  CASE WHEN old_status = 'inactive' THEN COALESCE(old_reason, 'NOT_LISTED') ELSE 'NOT_LISTED' END
                WHEN read_status IS NOT NULL THEN read_reason
                WHEN old_reason = 'NOT_LISTED' THEN NULL
                ELSE old_reason END AS reason
    FROM owned
  )
  UPDATE ad_accounts a
  SET platform_status = c.status, platform_status_reason = c.reason, status_checked_at = $7
  FROM checked c
  WHERE a.id = c.id
  RETURNING a.external_id, a.is_tracked, c.old_status, c.status`;

interface SavedStatusRow {
  external_id: string;
  is_tracked: boolean;
  old_status: AdAccountStatus;
  status: AdAccountStatus;
}

interface HourSyncRow {
  id: string;
  ad_account_id: string;
  reporting_date: string;
  hours: number[];
}

export class PgSchedulerStore implements SchedulerStore {
  constructor(private readonly pool: Pool) {}

  async trackedAccounts(): Promise<TrackedAccount[]> {
    const result = await this.pool.query<TrackedRow>(
      `SELECT a.id, a.platform_code, a.external_id, a.credential_id ${TRACKED_FROM}
       ORDER BY a.platform_code, a.external_id`,
    );
    return result.rows.map(trackedOf);
  }

  async trackedAccount(adAccountId: string): Promise<TrackedAccount | null> {
    const result = await this.pool.query<TrackedRow>(
      `SELECT a.id, a.platform_code, a.external_id, a.credential_id ${TRACKED_FROM} AND a.id = $1`,
      [adAccountId],
    );
    const row = result.rows[0];
    return row ? trackedOf(row) : null;
  }

  async structureSyncedAccounts(date: string): Promise<ReadonlySet<string>> {
    const result = await this.pool.query<{ ad_account_id: string }>(
      `SELECT DISTINCT ad_account_id FROM ingestion_watermarks
       WHERE kind = 'structure' AND status = 'ok' AND reporting_date = $1::date AND ad_account_id IS NOT NULL`,
      [date],
    );
    return new Set(result.rows.map((row) => row.ad_account_id));
  }

  async accountState(platform: string, externalId: string): Promise<AccountState | null> {
    const result = await this.pool.query<{ is_tracked: boolean; status: CredentialStatus | null }>(
      `SELECT (${PULLABLE}) AS is_tracked, c.status
       FROM ad_accounts a LEFT JOIN credentials c ON c.id = a.credential_id
       WHERE a.platform_code = $1 AND a.external_id = $2`,
      [platform, externalId],
    );
    const row = result.rows[0];
    return row ? { tracked: row.is_tracked, credentialStatus: row.status } : null;
  }

  async deliveryWatermarks(from: string, to: string): Promise<DeliveryWatermark[]> {
    const result = await this.pool.query<{
      ad_account_id: string;
      reporting_date: string;
      reporting_hour: number;
      status: WatermarkStatus;
      hourly_unavailable: boolean;
      synced_at: Date | null;
    }>(
      `SELECT w.ad_account_id, w.reporting_date::text AS reporting_date, w.reporting_hour::int AS reporting_hour,
              w.status, w.hourly_unavailable, greatest(w.last_synced_at, w.checked_at) AS synced_at
       FROM ingestion_watermarks w
       JOIN ad_accounts a ON a.id = w.ad_account_id AND a.is_tracked AND a.platform_status <> 'inactive'
       WHERE w.kind = 'delivery' AND w.source = a.platform_code AND w.reporting_date BETWEEN $1::date AND $2::date`,
      [from, to],
    );
    return result.rows.map((row) => ({
      adAccountId: row.ad_account_id,
      reportingDate: row.reporting_date,
      reportingHour: row.reporting_hour,
      status: row.status,
      hourlyUnavailable: row.hourly_unavailable,
      syncedAtMs: row.synced_at?.getTime() ?? null,
    }));
  }

  async suspectHours(from: string, to: string): Promise<SuspectHour[]> {
    const result = await this.pool.query<{
      id: string;
      platform_code: string;
      external_id: string;
      credential_id: string;
      reporting_date: string;
      reporting_hour: number;
    }>(
      `SELECT a.id, a.platform_code, a.external_id, a.credential_id,
              w.reporting_date::text AS reporting_date, w.reporting_hour::int AS reporting_hour
       FROM ingestion_watermarks w
       JOIN ad_accounts a ON a.id = w.ad_account_id AND a.is_tracked AND a.platform_status <> 'inactive'
       WHERE w.kind = 'delivery' AND w.source = a.platform_code AND w.suspect
         AND w.reporting_date BETWEEN $1::date AND $2::date
       ORDER BY w.reporting_date DESC, w.reporting_hour DESC`,
      [from, to],
    );
    return result.rows.map((row) => ({
      account: {
        id: row.id,
        platform: row.platform_code,
        externalId: row.external_id,
        credentialId: row.credential_id,
      },
      reportingDate: row.reporting_date,
      reportingHour: row.reporting_hour,
    }));
  }

  async claimReconcileRequest(): Promise<ReconcileRequest | null> {
    const result = await this.pool.query<{ id: string; ad_account_id: string | null; scope: ReconcileRequestScope }>(
      `UPDATE reconcile_requests SET status = 'running', started_at = now()
       WHERE id = (SELECT id FROM reconcile_requests WHERE status = 'queued' ORDER BY requested_at
                   FOR UPDATE SKIP LOCKED LIMIT 1)
       RETURNING id, ad_account_id, scope`,
    );
    const row = result.rows[0];
    return row === undefined ? null : { id: row.id, adAccountId: row.ad_account_id, scope: row.scope };
  }

  async finishReconcileRequest(id: string, status: "done" | "failed", error: string | null): Promise<void> {
    await this.pool.query(`UPDATE reconcile_requests SET status = $2, finished_at = now(), error = $3 WHERE id = $1`, [
      id,
      status,
      error,
    ]);
  }

  async openHourSyncs(): Promise<HourSyncRequest[]> {
    const result = await this.pool.query<HourSyncRow>(
      `SELECT id, ad_account_id, reporting_date::text AS reporting_date, hours FROM hour_sync_requests
       WHERE handled_at IS NULL ORDER BY requested_at, id`,
    );
    return result.rows.map((row) => ({
      id: row.id,
      adAccountId: row.ad_account_id,
      reportingDate: row.reporting_date,
      hours: row.hours,
    }));
  }

  async finishHourSyncs(ids: readonly string[]): Promise<void> {
    await this.pool.query("UPDATE hour_sync_requests SET handled_at = now() WHERE id = ANY($1::uuid[])", [ids]);
  }

  async recordReconciliation(run: ReconciliationRun): Promise<void> {
    await this.pool.query(
      `INSERT INTO reconciliation_runs (window_from, window_to, compared, changed, skipped, max_delta, status, error)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [run.windowFrom, run.windowTo, run.compared, run.changed, run.skipped, run.maxDelta, run.status, run.error],
    );
  }

  async dropSupersededHours(from: string, to: string): Promise<void> {
    await this.pool.query(
      `DELETE FROM ingestion_watermarks w
       USING ingestion_watermarks d
       WHERE w.kind = 'delivery' AND d.kind = 'delivery' AND w.source = d.source AND w.account_ref = d.account_ref
         AND w.reporting_date = d.reporting_date AND d.reporting_hour = 0 AND d.hourly_unavailable AND d.status = 'ok'
         AND w.reporting_hour <> 0 AND w.status IN ('pending', 'gap_retrying')
         AND w.reporting_date BETWEEN $1::date AND $2::date`,
      [from, to],
    );
  }

  async markGapHours(gaps: readonly GapHour[]): Promise<void> {
    if (gaps.length === 0) {
      return;
    }
    await this.pool.query(
      `INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind, status)
       SELECT t.source, t.ad_account_id, t.reporting_date, t.reporting_hour, 'delivery', 'gap_retrying'
       FROM unnest($1::text[], $2::uuid[], $3::date[], $4::smallint[])
         AS t (source, ad_account_id, reporting_date, reporting_hour)
       ON CONFLICT (source, account_ref, reporting_date, reporting_hour, kind)
       DO UPDATE SET status = 'gap_retrying' WHERE ingestion_watermarks.status = 'pending'`,
      [
        gaps.map((gap) => gap.account.platform),
        gaps.map((gap) => gap.account.id),
        gaps.map((gap) => gap.reportingDate),
        gaps.map((gap) => gap.reportingHour),
      ],
    );
  }

  async plannedAccountIds(kind: BackfillKind): Promise<ReadonlySet<string>> {
    const result = await this.pool.query<{ ad_account_id: string }>(
      "SELECT ad_account_id FROM backfill_plans WHERE kind = $1",
      [kind],
    );
    return new Set(result.rows.map((row) => row.ad_account_id));
  }

  async createBackfillPlan(plan: BackfillPlan): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await this.seed(client, plan);
      await client.query(
        `INSERT INTO backfill_plans (ad_account_id, kind, window_from, window_to) VALUES ($1, $4, $2::date, $3::date)
         ON CONFLICT (ad_account_id, kind) DO UPDATE SET
           window_from = LEAST(backfill_plans.window_from, EXCLUDED.window_from),
           window_to = GREATEST(backfill_plans.window_to, EXCLUDED.window_to),
           planned_at = now(),
           completed_at = NULL`,
        [plan.account.id, plan.windowFrom, plan.windowTo, plan.kind],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async seed(client: PoolClient, plan: BackfillPlan): Promise<void> {
    await client.query(
      `INSERT INTO ingestion_watermarks
         (source, ad_account_id, reporting_date, reporting_hour, kind, status, hourly_unavailable)
       SELECT $1, $2::uuid, t.reporting_date, t.reporting_hour, $6, 'pending', t.hourly_unavailable
       FROM unnest($3::date[], $4::smallint[], $5::boolean[]) AS t (reporting_date, reporting_hour, hourly_unavailable)
       ON CONFLICT (source, account_ref, reporting_date, reporting_hour, kind) DO NOTHING`,
      [
        plan.account.platform,
        plan.account.id,
        plan.seeds.map((seed) => seed.reportingDate),
        plan.seeds.map((seed) => seed.reportingHour),
        plan.seeds.map((seed) => seed.hourlyUnavailable),
        plan.kind,
      ],
    );
  }

  async openBackfillDays(adAccountId?: string): Promise<BackfillDay[]> {
    const result = await this.pool.query<
      TrackedRow & { kind: BackfillKind; reporting_date: string; hours: number[]; hourly_unavailable: boolean }
    >(
      `SELECT a.id, a.platform_code, a.external_id, a.credential_id, bp.kind, w.reporting_date::text AS reporting_date,
              array_agg(w.reporting_hour::int ORDER BY w.reporting_hour) AS hours,
              bool_or(w.hourly_unavailable) AS hourly_unavailable
       FROM backfill_plans bp
       JOIN ad_accounts a ON a.id = bp.ad_account_id AND a.is_tracked AND a.platform_status <> 'inactive'
       JOIN credentials c ON c.id = a.credential_id AND c.status = 'active'
       JOIN ad_platforms p ON p.code = a.platform_code AND p.is_active
       JOIN ingestion_watermarks w ON w.ad_account_id = a.id AND w.source = a.platform_code AND w.kind = bp.kind
         AND w.reporting_date BETWEEN bp.window_from AND bp.window_to AND w.status IN ('pending', 'gap_retrying')
       WHERE bp.completed_at IS NULL AND ($1::uuid IS NULL OR a.id = $1::uuid)
       GROUP BY a.id, a.platform_code, a.external_id, a.credential_id, bp.kind, w.reporting_date
       ORDER BY a.id, bp.kind = 'delivery' DESC, w.reporting_date DESC`,
      [adAccountId ?? null],
    );
    return result.rows.map((row) => ({
      kind: row.kind,
      account: trackedOf(row),
      reportingDate: row.reporting_date,
      hours: row.hours,
      hourlyUnavailable: row.hourly_unavailable,
    }));
  }

  async completeFinishedPlans(): Promise<number> {
    const result = await this.pool.query(
      `UPDATE backfill_plans bp SET completed_at = now()
       WHERE bp.completed_at IS NULL AND NOT EXISTS (
         SELECT 1 FROM ingestion_watermarks w
         WHERE w.ad_account_id = bp.ad_account_id AND w.kind = bp.kind
           AND w.reporting_date BETWEEN bp.window_from AND bp.window_to
           AND w.status IN ('pending', 'gap_retrying'))`,
    );
    return result.rowCount ?? 0;
  }

  async activeCredentials(): Promise<DiscoveryCredential[]> {
    const result = await this.pool.query<{
      id: string;
      platform_code: string;
      kind: string;
      secret_enc: string;
      meta: Record<string, unknown>;
    }>("SELECT id, platform_code, kind, secret_enc, meta FROM credentials WHERE status = 'active' ORDER BY created_at");
    return result.rows.map((row) => ({
      id: row.id,
      platform: row.platform_code,
      kind: row.kind,
      secretEnc: row.secret_enc,
      meta: row.meta,
    }));
  }

  async upsertDiscoveredAccount(
    credential: DiscoveryCredential,
    account: DiscoveredAccount,
    seenSpendAt: Date | null,
  ): Promise<SavedAccount> {
    const result = await this.pool.query<{ id: string; is_tracked: boolean }>(
      `INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone, credential_id, last_seen_spend_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (platform_code, external_id) DO UPDATE SET
         name = EXCLUDED.name,
         credential_id = COALESCE(ad_accounts.credential_id, EXCLUDED.credential_id),
         last_seen_spend_at = COALESCE(EXCLUDED.last_seen_spend_at, ad_accounts.last_seen_spend_at)
       RETURNING id, is_tracked`,
      [
        credential.platform,
        account.externalId,
        account.name,
        account.currency,
        account.timezone,
        credential.id,
        seenSpendAt,
      ],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error(`ad account ${account.externalId} was not stored`);
    }
    return { id: row.id, isTracked: row.is_tracked };
  }

  async saveAccountStatuses(
    credential: DiscoveryCredential,
    listing: AccountListing,
    checkedAt: Date,
  ): Promise<AccountStatusChanges | null> {
    const read = new Map<string, DiscoveredAccount>();
    for (const account of listing.accounts) {
      if (account.status === "active" || account.status === "inactive") read.set(account.externalId, account);
    }
    const readings = [...read.values()];
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const same = await client.query(SAME_CREDENTIAL, [credential.id, credential.secretEnc]);
      if (same.rowCount === 0) {
        await client.query("ROLLBACK");
        return null;
      }
      const saved = await client.query<SavedStatusRow>(SAVE_STATUSES, [
        credential.id,
        readings.map((account) => account.externalId),
        readings.map((account) => account.status),
        readings.map((account) => account.statusReason ?? null),
        listing.listedIds,
        // An empty list is taken for a platform fault, not for every account being gone.
        listing.exact && listing.listedIds.length > 0,
        checkedAt,
      ]);
      await client.query("COMMIT");
      const tracked = saved.rows.filter((row) => row.is_tracked);
      return {
        stopped: tracked
          .filter((row) => row.old_status !== "inactive" && row.status === "inactive")
          .map((row) => row.external_id),
        resumed: tracked
          .filter((row) => row.old_status === "inactive" && row.status !== "inactive")
          .map((row) => row.external_id),
      };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async openUntrackedAlert(adAccountId: string, platform: string): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO data_health_alerts (kind, ref) VALUES ('untracked_account', $1::jsonb)
       ON CONFLICT (kind, ref) WHERE status = 'open' DO NOTHING`,
      [JSON.stringify({ ad_account_id: adAccountId, platform })],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async resolveUntrackedAlerts(adAccountIds: readonly string[]): Promise<number> {
    if (adAccountIds.length === 0) {
      return 0;
    }
    const result = await this.pool.query(
      `UPDATE data_health_alerts SET status = 'resolved', resolved_at = now()
       WHERE kind = 'untracked_account' AND status = 'open' AND ref->>'ad_account_id' = ANY($1::text[])`,
      [adAccountIds],
    );
    return result.rowCount ?? 0;
  }

  async resolveTrackedAccountAlerts(): Promise<number> {
    const result = await this.pool.query(
      `UPDATE data_health_alerts SET status = 'resolved', resolved_at = now()
       WHERE kind = 'untracked_account' AND status = 'open'
         AND ref->>'ad_account_id' IN (SELECT id::text FROM ad_accounts WHERE is_tracked)`,
    );
    return result.rowCount ?? 0;
  }
}
