import { randomUUID } from "node:crypto";

import { Redis } from "ioredis";
import { Pool } from "pg";

import { DataHealthService } from "./data-health.service";
import { EVENTS_STREAM, RedisHoldEventPublisher } from "./hold-event.publisher";
import { PgDataHealthRepository } from "./pg-data-health-repository";
import { acquireDatabaseTestLock, DATABASE_HOOK_TIMEOUT_MS } from "../iam/auth/testing/database-test-lock";

import type { HoldEventPublisher } from "./hold-event.publisher";
import type { DatabaseTestLock } from "../iam/auth/testing/database-test-lock";

const databaseUrl = process.env.TEST_DATABASE_URL;
const redisUrl = process.env.TEST_REDIS_URL;
const suite = databaseUrl && redisUrl ? describe : describe.skip;

if (!databaseUrl || !redisUrl)
  console.warn("TEST_DATABASE_URL/TEST_REDIS_URL not set: data health integration skipped");

const TAG = "api002-dh-";
const ROLE_CODE = "api002_dh_role";
const OPERATOR = randomUUID();

suite("data health against real Postgres and Redis", () => {
  let pool: Pool;
  let redis: Redis;
  let lock: DatabaseTestLock;
  const audit = (): void => undefined;
  const serviceWith = (events: HoldEventPublisher): DataHealthService =>
    new DataHealthService(new PgDataHealthRepository(pool), events);

  async function cleanup(): Promise<void> {
    await pool.query(
      "DELETE FROM hour_sync_requests WHERE ad_account_id IN (SELECT id FROM ad_accounts WHERE name LIKE $1)",
      [`${TAG}%`],
    );
    await pool.query("DELETE FROM users WHERE email LIKE $1", [`${TAG}%`]);
    await pool.query("DELETE FROM roles WHERE code = $1", [ROLE_CODE]);
    await pool.query("DELETE FROM data_health_alerts WHERE ref::text LIKE $1", [`%${TAG}%`]);
    await pool.query(
      "DELETE FROM anomaly_holds WHERE ad_account_id IN (SELECT id FROM ad_accounts WHERE name LIKE $1)",
      [`${TAG}%`],
    );
    await pool.query(
      "DELETE FROM ingestion_watermarks WHERE ad_account_id IN (SELECT id FROM ad_accounts WHERE name LIKE $1)",
      [`${TAG}%`],
    );
    await pool.query("DELETE FROM ad_accounts WHERE name LIKE $1", [`${TAG}%`]);
    await pool.query("DELETE FROM credentials WHERE kind LIKE $1", [`${TAG}%`]);
  }

  async function addAccount(tracked = true): Promise<string> {
    const result = await pool.query<{ id: string }>(
      `INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone, is_tracked)
       VALUES ('meta', $1, $2, 'USD', 'UTC', $3) RETURNING id`,
      [`${TAG}${randomUUID()}`, `${TAG}account`, tracked],
    );
    return result.rows[0]?.id ?? "";
  }

  async function addWatermark(accountId: string, hour: number, status: string): Promise<void> {
    await pool.query(
      `INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind, status)
       VALUES ('meta', $1, '2026-12-12', $2, 'delivery', $3)`,
      [accountId, hour, status],
    );
  }

  async function addHold(accountId: string, hour = 9): Promise<string> {
    await addWatermark(accountId, hour, "anomaly_hold");
    const result = await pool.query<{ id: string }>(
      `INSERT INTO anomaly_holds (source, ad_account_id, reporting_date, reporting_hour, kind, rule, observed, baseline)
       VALUES ('meta', $1, '2026-12-12', $2, 'delivery', 'SPEND_SPIKE', 5120, 640) RETURNING id`,
      [accountId, hour],
    );
    return result.rows[0]?.id ?? "";
  }

  async function streamEventsFor(holdId: string): Promise<Record<string, unknown>[]> {
    const entries = await redis.xrevrange(EVENTS_STREAM, "+", "-", "COUNT", 200);
    const found: Record<string, unknown>[] = [];
    for (const [id, fields] of entries) {
      const payload = JSON.parse(fields[fields.indexOf("payload") + 1] ?? "{}") as Record<string, unknown>;
      if (payload.hold_id !== holdId) continue;
      found.push(payload);
      await redis.xdel(EVENTS_STREAM, id);
    }
    return found;
  }

  beforeAll(async () => {
    lock = await acquireDatabaseTestLock(databaseUrl ?? "");
    pool = new Pool({ connectionString: databaseUrl });
    redis = new Redis(redisUrl ?? "");
    await cleanup();
  }, DATABASE_HOOK_TIMEOUT_MS);

  afterEach(cleanup);

  afterAll(async () => {
    await cleanup();
    redis.disconnect();
    await pool.end();
    await lock.release();
  });

  it("reports suspect hours of tracked accounts and the last reconciliation run", async () => {
    const accountId = await addAccount();
    await pool.query(
      `INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind, status, suspect)
       VALUES ('meta', $1, '2026-12-12', 9, 'delivery', 'ok', true),
              ('meta', $1, '2026-12-12', 10, 'delivery', 'ok', false)`,
      [accountId],
    );
    const before = await new PgDataHealthRepository(pool).reconciliationSummary();
    expect(before.suspectHours).toBeGreaterThanOrEqual(1);

    await pool.query(
      `INSERT INTO reconciliation_runs (window_from, window_to, compared, changed, skipped, finished_at)
       VALUES ('2026-12-05', '2026-12-11', 7, 0, 0, '2999-01-01T00:00:00Z')`,
    );
    const clean = await new PgDataHealthRepository(pool).reconciliationSummary();
    expect(clean.lastRunAt).toBe("2999-01-01T00:00:00.000Z");
    expect(clean.lastError).toBeNull();

    await pool.query(
      `INSERT INTO reconciliation_runs (window_from, window_to, compared, changed, skipped, finished_at, status, error)
       VALUES ('2026-12-05', '2026-12-11', 0, 0, 0, '2999-01-02T00:00:00Z', 'failed', 'db down')`,
    );
    const failed = await new PgDataHealthRepository(pool).reconciliationSummary();
    expect(failed).toMatchObject({
      lastRunAt: "2999-01-01T00:00:00.000Z",
      lastFailedAt: "2999-01-02T00:00:00.000Z",
      lastError: "db down",
    });

    await pool.query(
      `INSERT INTO reconciliation_runs (window_from, window_to, compared, changed, skipped, finished_at)
       VALUES ('2026-12-05', '2026-12-11', 7, 0, 0, '2999-01-03T00:00:00Z')`,
    );
    const recovered = await new PgDataHealthRepository(pool).reconciliationSummary();
    expect(recovered).toMatchObject({
      lastRunAt: "2999-01-03T00:00:00.000Z",
      lastFailedAt: "2999-01-02T00:00:00.000Z",
      lastError: null,
    });
    await pool.query("DELETE FROM reconciliation_runs WHERE window_from = '2026-12-05' AND window_to = '2026-12-11'");
  });

  it("lists only pending and retried hours of tracked Ad Accounts, newest first, with the account name", async () => {
    const tracked = await addAccount();
    const untracked = await addAccount(false);
    await addWatermark(tracked, 3, "gap_retrying");
    await addWatermark(tracked, 5, "pending");
    await addWatermark(tracked, 7, "ok");
    await addWatermark(untracked, 4, "gap_retrying");

    const page = await serviceWith(new RedisHoldEventPublisher(redis)).listGaps({ ad_account_id: tracked });

    expect(page.items.map((gap) => [gap.reporting_hour, gap.status, gap.ad_account_name, gap.platform])).toEqual([
      [5, "pending", `${TAG}account`, "meta"],
      [3, "gap_retrying", `${TAG}account`, "meta"],
    ]);
    expect(page.items[0]?.reporting_date).toBe("2026-12-12");
    expect(page.next_cursor).toBeNull();
  });

  it("reports a rate limit wait only while it lasts", async () => {
    const waiting = await addAccount();
    const over = await addAccount();
    await pool.query("UPDATE ad_accounts SET rate_limited_until = now() + interval '5 minutes' WHERE id = $1", [
      waiting,
    ]);
    await pool.query("UPDATE ad_accounts SET rate_limited_until = now() - interval '1 minute' WHERE id = $1", [over]);

    const rows = await new PgDataHealthRepository(pool).listFreshness({ platform: undefined, offset: 0, limit: 1_000 });

    const untilOf = (id: string) => rows.find((row) => row.adAccountId === id)?.rateLimitedUntil;
    expect(untilOf(waiting)?.getTime()).toBeGreaterThan(Date.now());
    expect(untilOf(over)).toBeNull();
  });

  it("says why nothing is pulled for an Ad Account whose credential is not active", async () => {
    const blockedBy = new Map<string, string | null>();
    for (const status of ["active", "error", "disabled"]) {
      const id = await addAccount();
      await pool.query(
        `WITH credential AS (
           INSERT INTO credentials (platform_code, kind, secret_enc, status) VALUES ('meta', $2, 'x', $3) RETURNING id
         )
         UPDATE ad_accounts SET credential_id = (SELECT id FROM credential) WHERE id = $1`,
        [id, `${TAG}${status}`, status],
      );
      blockedBy.set(id, status === "active" ? null : `credential_${status}`);
    }
    blockedBy.set(await addAccount(), "credential_missing");

    const rows = await new PgDataHealthRepository(pool).listFreshness({ platform: undefined, offset: 0, limit: 1_000 });

    const listed = rows.filter((row) => blockedBy.has(row.adAccountId));
    expect(new Map(listed.map((row) => [row.adAccountId, row.pullBlockedBy]))).toEqual(blockedBy);
  });

  it("takes the newest hour from the ok delivery pulls only, and leaves an account without one empty", async () => {
    const pulled = await addAccount();
    const never = await addAccount();
    await addWatermark(pulled, 23, "ok");
    await pool.query(
      `INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind, status)
       VALUES ('meta', $1, '2026-12-13', 0, 'delivery', 'ok'),
              ('meta', $1, '2026-12-13', 5, 'delivery', 'pending')`,
      [pulled],
    );
    await pool.query(
      `UPDATE ingestion_watermarks SET checked_at = '2026-12-13T02:00:00Z', last_synced_at = '2026-12-13T01:00:00Z'
       WHERE ad_account_id = $1 AND reporting_hour = 23`,
      [pulled],
    );
    await pool.query(
      `UPDATE ingestion_watermarks SET checked_at = '2026-12-13T01:30:00Z', last_synced_at = NULL
       WHERE ad_account_id = $1 AND reporting_hour = 0`,
      [pulled],
    );
    await addWatermark(never, 9, "pending");

    const rows = await new PgDataHealthRepository(pool).listFreshness({ platform: "meta", offset: 0, limit: 1_000 });

    const rowOf = (id: string) => rows.find((row) => row.adAccountId === id);
    expect(rowOf(pulled)).toMatchObject({
      latestOkDate: "2026-12-13",
      latestOkHour: 0,
      lastSyncedAt: new Date("2026-12-13T02:00:00Z"),
    });
    expect(rowOf(never)).toMatchObject({ latestOkDate: null, latestOkHour: null, lastSyncedAt: null });
  });

  it("lists holds with the numbers as decimal text and pages through them", async () => {
    const account = await addAccount();
    await addHold(account, 8);
    await addHold(account, 9);
    const service = serviceWith(new RedisHoldEventPublisher(redis));

    const first = await service.listHolds({ ad_account_id: account, limit: "1" });
    const second = await service.listHolds({ ad_account_id: account, limit: "1", cursor: first.next_cursor });

    expect(first.items).toHaveLength(1);
    expect(first.items[0]).toMatchObject({ platform: "meta", rule: "SPEND_SPIKE", status: "open", resolved_by: null });
    expect(first.items[0]?.observed).toBe("5120.000000");
    expect(first.next_cursor).not.toBeNull();
    expect(second.items).toHaveLength(1);
    expect(second.next_cursor).toBeNull();
    expect(second.items[0]?.id).not.toBe(first.items[0]?.id);
  });

  it("lists open alerts of a kind and leaves resolved ones out", async () => {
    await pool.query(
      `INSERT INTO data_health_alerts (kind, ref, status, resolved_at)
       VALUES ('enrichment_down', $1::jsonb, 'open', NULL), ('enrichment_down', $2::jsonb, 'resolved', now())`,
      [JSON.stringify({ note: `${TAG}open` }), JSON.stringify({ note: `${TAG}done` })],
    );

    const page = await serviceWith(new RedisHoldEventPublisher(redis)).listAlerts({
      kind: "enrichment_down",
      limit: "200",
    });

    expect(page.items.filter((alert) => JSON.stringify(alert.ref).includes(TAG)).map((alert) => alert.ref)).toEqual([
      { note: `${TAG}open` },
    ]);
  });

  it("counts open gaps, holds and alerts per kind, with untagged alerts under every platform", async () => {
    const repository = new PgDataHealthRepository(pool);
    const before = await repository.countOpen(undefined);
    const beforeMeta = await repository.countOpen("meta");
    const tracked = await addAccount();
    const untracked = await addAccount(false);
    await addWatermark(tracked, 3, "gap_retrying");
    await addWatermark(tracked, 4, "ok");
    await addWatermark(untracked, 5, "pending");
    await addHold(tracked, 9);
    await pool.query(
      `INSERT INTO data_health_alerts (kind, ref, status, resolved_at)
       VALUES ('orphan_campaign', $1::jsonb, 'open', NULL), ('orphan_campaign', $2::jsonb, 'open', NULL),
              ('orphan_campaign', $3::jsonb, 'resolved', now()), ('gap', $1::jsonb, 'open', NULL)`,
      [JSON.stringify({ note: TAG }), JSON.stringify({ note: TAG, platform: "tiktok" }), JSON.stringify({ note: TAG })],
    );

    const after = await repository.countOpen(undefined);
    const afterMeta = await repository.countOpen("meta");
    const delta = (next: Record<string, number | undefined>, prev: Record<string, number | undefined>, kind: string) =>
      (next[kind] ?? 0) - (prev[kind] ?? 0);

    expect(delta(after, before, "gap")).toBe(1);
    expect(delta(after, before, "anomaly")).toBe(1);
    expect(delta(after, before, "orphan_campaign")).toBe(2);
    expect(delta(afterMeta, beforeMeta, "gap")).toBe(1);
    expect(delta(afterMeta, beforeMeta, "orphan_campaign")).toBe(1);
  });

  it("queues the picked hours of every Ad Account, or none when one is unknown", async () => {
    const [first, second] = [await addAccount(), await addAccount()];
    const role = await pool.query<{ id: string }>("INSERT INTO roles (code, name) VALUES ($1, $1) RETURNING id", [
      ROLE_CODE,
    ]);
    const user = await pool.query<{ id: string }>(
      "INSERT INTO users (email, display_name, password_hash, role_id) VALUES ($1, 'Tester', 'x', $2) RETURNING id",
      [`${TAG}user@example.test`, role.rows[0]?.id],
    );
    const userId = user.rows[0]?.id ?? "";
    const repository = new PgDataHealthRepository(pool);
    const items = [
      { ad_account_id: first, reporting_date: "2026-12-12", hours: [7, 8] },
      { ad_account_id: second, reporting_date: "2026-12-13", hours: [23] },
    ];
    const queued = () =>
      pool.query(
        `SELECT ad_account_id, to_char(reporting_date, 'YYYY-MM-DD') AS reporting_date, hours, handled_at
         FROM hour_sync_requests WHERE requested_by = $1 ORDER BY reporting_date`,
        [userId],
      );

    const unknown = { ad_account_id: randomUUID(), reporting_date: "2026-12-12", hours: [1] };
    await expect(repository.queueHourSync(userId, [...items, unknown])).resolves.toBe(false);
    expect((await queued()).rows).toEqual([]);

    await expect(repository.queueHourSync(userId, items)).resolves.toBe(true);
    expect((await queued()).rows).toEqual(items.map((item) => ({ ...item, handled_at: null })));
  });

  it("releases a hold, resolves its alert and puts anomaly.released on the events stream", async () => {
    const account = await addAccount();
    const holdId = await addHold(account);
    await pool.query("INSERT INTO data_health_alerts (kind, ref) VALUES ('anomaly', $1::jsonb)", [
      JSON.stringify({ hold_id: holdId, note: TAG }),
    ]);

    const released = await serviceWith(new RedisHoldEventPublisher(redis)).release(holdId, OPERATOR, audit);

    expect(released).toMatchObject({ id: holdId, status: "released", resolved_by: OPERATOR });
    const row = await pool.query<{ status: string; resolved_by: string; resolved_at: Date | null }>(
      "SELECT status, resolved_by, resolved_at FROM anomaly_holds WHERE id = $1",
      [holdId],
    );
    expect(row.rows[0]).toMatchObject({ status: "released", resolved_by: OPERATOR });
    expect(row.rows[0]?.resolved_at).not.toBeNull();
    const alert = await pool.query<{ status: string }>(
      "SELECT status FROM data_health_alerts WHERE ref ->> 'hold_id' = $1",
      [holdId],
    );
    expect(alert.rows[0]?.status).toBe("resolved");
    const events = await streamEventsFor(holdId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      schema_version: 1,
      type: "anomaly.released",
      hold_id: holdId,
      platform_code: "meta",
      ad_account_id: account,
      reporting_date: "2026-12-12",
      reporting_hour: 9,
      kind: "delivery",
      rule: "SPEND_SPIKE",
      released_by: OPERATOR,
    });
  });

  it("refuses a second release and keeps the hold open when the event cannot be published", async () => {
    const account = await addAccount();
    const holdId = await addHold(account);
    const failing: HoldEventPublisher = { publishAnomalyReleased: () => Promise.reject(new Error("redis down")) };

    await expect(serviceWith(failing).release(holdId, OPERATOR, audit)).rejects.toThrow("redis down");
    const still = await pool.query<{ status: string }>("SELECT status FROM anomaly_holds WHERE id = $1", [holdId]);
    expect(still.rows[0]?.status).toBe("open");

    const service = serviceWith(new RedisHoldEventPublisher(redis));
    await service.release(holdId, OPERATOR, audit);
    await expect(service.release(holdId, OPERATOR, audit)).rejects.toMatchObject({
      response: { code: "ANOMALY_HOLD_ALREADY_RELEASED" },
    });
    expect(await streamEventsFor(holdId)).toHaveLength(1);
  });
});
