import { randomUUID } from "node:crypto";

import { Pool, type PoolClient } from "pg";

import { redisUrl } from "../../runtime/testing/redis-test-kit";

import type { CredentialStatus } from "../types";

export const databaseUrl = process.env.TEST_DATABASE_URL;

export const describePostgres: typeof describe = databaseUrl ? describe : describe.skip;

// The scheduler flows that need the real queue and the real tables need both, and the database must have every
// migration applied (the CI backend job has none, so they run where TEST_DATABASE_URL is set).
export const describeStack: typeof describe = databaseUrl && redisUrl ? describe : describe.skip;

export function connectTestPool(): Pool {
  if (!databaseUrl) {
    throw new Error("TEST_DATABASE_URL is required for the scheduler Postgres specs");
  }
  return new Pool({ connectionString: databaseUrl });
}

// The scheduler scans every tracked Ad Account of the database, so two spec files that seed accounts at the same time
// would plan and mark each other's rows. Jest runs files in parallel workers, hence one advisory lock per database.
const FIXTURE_LOCK_KEY = 70_007;
const LOCK_WAIT_MS = 120_000;

export interface SeededAccount {
  id: string;
  platform: string;
  externalId: string;
  credentialId: string;
}

export class PostgresFixtures {
  private readonly accountIds: string[] = [];
  private readonly credentialIds: string[] = [];
  private lock: PoolClient | null = null;

  constructor(readonly pool: Pool) {}

  async exclusive(): Promise<void> {
    const client = await this.pool.connect();
    await client.query(`SET lock_timeout = ${String(LOCK_WAIT_MS)}`);
    await client.query("SELECT pg_advisory_lock($1)", [FIXTURE_LOCK_KEY]);
    this.lock = client;
    await this.purgeLeftovers();
  }

  // Rows a run that was killed half way left behind: every fixture credential has the test_token kind.
  private async purgeLeftovers(): Promise<void> {
    const stale = `SELECT a.id FROM ad_accounts a LEFT JOIN credentials c ON c.id = a.credential_id
      WHERE c.kind = 'test_token' OR a.external_id ~ '^it[0-9a-f]{14}$'`;
    await this.pool.query(
      `DELETE FROM data_health_alerts WHERE ref->>'ad_account_id' IN (SELECT id::text FROM (${stale}) AS s)`,
    );
    await this.pool.query(`DELETE FROM backfill_plans WHERE ad_account_id IN (${stale})`);
    await this.pool.query(`DELETE FROM ingestion_watermarks WHERE ad_account_id IN (${stale})`);
    await this.pool.query(`DELETE FROM ad_accounts WHERE id IN (${stale})`);
    await this.pool.query("DELETE FROM credentials WHERE kind = 'test_token'");
  }

  async credential(platform: string, status: CredentialStatus = "active"): Promise<string> {
    const result = await this.pool.query<{ id: string }>(
      `INSERT INTO credentials (platform_code, kind, secret_enc, status)
       VALUES ($1, 'test_token', 'enc', $2) RETURNING id`,
      [platform, status],
    );
    const id = result.rows[0]?.id ?? "";
    this.credentialIds.push(id);
    return id;
  }

  async account(
    platform: string,
    options: { tracked?: boolean; credentialId?: string | null; credentialStatus?: CredentialStatus } = {},
  ): Promise<SeededAccount> {
    const credentialId =
      options.credentialId === undefined
        ? await this.credential(platform, options.credentialStatus ?? "active")
        : options.credentialId;
    const externalId = `it${randomUUID().replaceAll("-", "").slice(0, 14)}`;
    const result = await this.pool.query<{ id: string }>(
      `INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone, is_tracked, credential_id)
       VALUES ($1, $2, $3, 'USD', 'Asia/Ho_Chi_Minh', $4, $5) RETURNING id`,
      [platform, externalId, `Test ${externalId}`, options.tracked ?? true, credentialId],
    );
    const id = result.rows[0]?.id ?? "";
    this.accountIds.push(id);
    return { id, platform, externalId, credentialId: credentialId ?? "" };
  }

  async fillWatermarks(
    account: SeededAccount,
    from: string,
    to: string,
    hours: number[],
    status = "ok",
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind, status)
       SELECT $1, $2::uuid, d::date, h, 'delivery', $5
       FROM generate_series($3::date, $4::date, interval '1 day') AS d, unnest($6::int[]) AS h
       ON CONFLICT DO NOTHING`,
      [account.platform, account.id, from, to, status, hours],
    );
  }

  async statuses(account: SeededAccount, date: string): Promise<Map<number, string>> {
    const result = await this.pool.query<{ reporting_hour: number; status: string }>(
      `SELECT reporting_hour::int AS reporting_hour, status FROM ingestion_watermarks
       WHERE ad_account_id = $1 AND kind = 'delivery' AND reporting_date = $2::date`,
      [account.id, date],
    );
    return new Map(result.rows.map((row) => [row.reporting_hour, row.status]));
  }

  async cleanup(): Promise<void> {
    try {
      await this.deleteFixtures();
    } finally {
      this.lock?.release();
      this.lock = null;
    }
  }

  private async deleteFixtures(): Promise<void> {
    if (this.accountIds.length > 0) {
      await this.pool.query("DELETE FROM ingestion_watermarks WHERE ad_account_id = ANY($1::uuid[])", [
        this.accountIds,
      ]);
      await this.pool.query("DELETE FROM backfill_plans WHERE ad_account_id = ANY($1::uuid[])", [this.accountIds]);
      await this.pool.query("DELETE FROM data_health_alerts WHERE ref->>'ad_account_id' = ANY($1::text[])", [
        this.accountIds,
      ]);
      await this.pool.query("DELETE FROM ad_accounts WHERE id = ANY($1::uuid[])", [this.accountIds]);
    }
    if (this.credentialIds.length > 0) {
      await this.pool.query("DELETE FROM credentials WHERE id = ANY($1::uuid[])", [this.credentialIds]);
    }
  }
}
