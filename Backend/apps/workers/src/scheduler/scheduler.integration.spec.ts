import { UnrecoverableError } from "bullmq";

import { BullJobSink } from "./bull-job-sink";
import { loadSchedulerConfig } from "./config";
import { PgSchedulerStore } from "./pg-store";
import { createScheduler, type Scheduler } from "./scheduler";
import { createWorkerRuntime, type WorkerRuntime } from "../runtime/worker-runtime";
import { connectTestPool, describeStack, PostgresFixtures, type SeededAccount } from "./testing/postgres-test-kit";
import { MemoryObjectStore } from "../runtime/testing/memory-stores";
import { redisUrl, uniqueName, waitFor } from "../runtime/testing/redis-test-kit";

import type { AccountDiscoverySource } from "./discovery";
import type { PullHandler } from "../runtime/pull-processor";
import type { Job } from "bullmq";
import type { Pool } from "pg";

const NOW = Date.parse("2026-12-13T10:20:00+07:00");
const baseEnv = {
  R2_ENDPOINT: "https://r2.example.test",
  R2_ACCESS_KEY_ID: "key-id",
  R2_SECRET_ACCESS_KEY: "secret",
  R2_BUCKET_RAW: "raw-bucket",
};

const tickJob = (queue: string): Job => ({ name: "tick", data: { queue }, queueName: queue }) as unknown as Job;

describeStack("scheduler on Redis and Postgres (needs REDIS_URL and TEST_DATABASE_URL)", () => {
  jest.setTimeout(30_000);

  let pool: Pool;
  let fixtures: PostgresFixtures;
  let runtime: WorkerRuntime;
  let scheduler: Scheduler;
  let discoverySource: AccountDiscoverySource;

  const config = loadSchedulerConfig({ SCHEDULER_BACKFILL_DAYS: "19" });

  beforeAll(async () => {
    pool = connectTestPool();
    fixtures = new PostgresFixtures(pool);
    await fixtures.exclusive();
  }, 130_000);

  afterAll(async () => {
    await fixtures.cleanup();
    await pool.end();
  });

  beforeEach(() => {
    runtime = createWorkerRuntime({
      source: { ...baseEnv, REDIS_URL: redisUrl ?? "" },
      objectStore: new MemoryObjectStore(),
      queuePrefix: uniqueName("bull-sched"),
      streamName: uniqueName("ingest.raw.test"),
      backoffBaseMs: 5,
    });
    discoverySource = { listAccounts: () => Promise.resolve({ accounts: [], listedIds: [], exact: true }) };
    scheduler = createScheduler({
      store: new PgSchedulerStore(pool),
      sink: new BullJobSink((name) => runtime.queue(name)),
      config,
      sources: { meta: { listAccounts: (credential, options) => discoverySource.listAccounts(credential, options) } },
      now: () => NOW,
    });
  });

  afterEach(async () => {
    await runtime.close();
  });

  async function queued(queue: "delivery-hot" | "delivery-stabilize" | "backfill"): Promise<Job[]> {
    return runtime.queue(queue).getJobs(["waiting", "prioritized", "delayed", "active"]);
  }

  async function settled(queue: "backfill"): Promise<void> {
    await waitFor(async () => ((await queued(queue)).length === 0 ? true : undefined));
  }

  describe("Gap recovery", () => {
    it("pushes a job for exactly the missing 03:00 hour on the next scan and marks it gap_retrying", async () => {
      const account = await fixtures.account("meta");
      await fixtures.fillWatermarks(account, "2026-11-13", "2026-12-12", [...Array(24).keys()]);
      await fixtures.fillWatermarks(account, "2026-12-13", "2026-12-13", [...Array(9).keys()]);
      await pool.query(
        `DELETE FROM ingestion_watermarks
         WHERE ad_account_id = $1 AND reporting_date = '2026-12-12'::date AND reporting_hour = 3`,
        [account.id],
      );

      await scheduler.tick("gap-recovery")(tickJob("gap-recovery"));

      const jobs = (await queued("delivery-hot")).filter(
        (job) => (job.data as { accountId: string }).accountId === account.externalId,
      );
      expect(jobs).toHaveLength(1);
      expect(jobs[0]?.data).toMatchObject({ date: "2026-12-12", kind: "delivery", hours: [3], tier: "hot" });
      expect((await fixtures.statuses(account, "2026-12-12")).get(3)).toBe("gap_retrying");
      expect((await fixtures.statuses(account, "2026-12-12")).get(4)).toBe("ok");
    });
  });

  describe("untracked Ad Account", () => {
    it("raises untracked_account for a new Ad Account with Spend, once, and closes it when tracked", async () => {
      const credentialId = await fixtures.credential("meta");
      const external = `it-new-${credentialId.slice(0, 8)}`;
      discoverySource = {
        listAccounts: (credential) =>
          Promise.resolve({
            listedIds: credential.id === credentialId ? [external] : [],
            exact: true,
            accounts:
              credential.id === credentialId
                ? [
                    {
                      externalId: external,
                      name: "New account",
                      currency: "VND",
                      timezone: "Asia/Ho_Chi_Minh",
                      recentSpend: "152.40",
                    },
                  ]
                : [],
          }),
      };
      const alertsOf = async (): Promise<{ status: string; ref: Record<string, string> }[]> =>
        (
          await pool.query<{ status: string; ref: Record<string, string> }>(
            `SELECT a.status, a.ref FROM data_health_alerts a JOIN ad_accounts x ON x.id::text = a.ref->>'ad_account_id'
             WHERE a.kind = 'untracked_account' AND x.external_id = $1`,
            [external],
          )
        ).rows;

      await scheduler.tick("account-discovery")(tickJob("account-discovery"));
      await scheduler.tick("account-discovery")(tickJob("account-discovery"));

      const saved = await pool.query<{ id: string; is_tracked: boolean; last_seen_spend_at: Date | null }>(
        "SELECT id, is_tracked, last_seen_spend_at FROM ad_accounts WHERE platform_code = 'meta' AND external_id = $1",
        [external],
      );
      expect(saved.rows[0]).toMatchObject({ is_tracked: false });
      expect(saved.rows[0]?.last_seen_spend_at?.getTime()).toBe(NOW);
      expect(await alertsOf()).toEqual([
        { status: "open", ref: { ad_account_id: saved.rows[0]?.id, platform: "meta" } },
      ]);

      await pool.query("UPDATE ad_accounts SET is_tracked = true WHERE external_id = $1 AND platform_code = 'meta'", [
        external,
      ]);
      await scheduler.tick("account-discovery")(tickJob("account-discovery"));
      expect((await alertsOf()).map((alert) => alert.status)).toEqual(["resolved"]);
      await pool.query("DELETE FROM data_health_alerts WHERE ref->>'ad_account_id' = $1", [saved.rows[0]?.id]);
      await pool.query("DELETE FROM ad_accounts WHERE id = $1", [saved.rows[0]?.id]);
    });
  });

  describe("backfill with a credential revoked half way", () => {
    // today is 2026-12-13, so the 19 day backfill covers 2026-11-24 .. 2026-11-28 (T-19 .. T-15)
    const days = ["2026-11-28", "2026-11-27", "2026-11-26", "2026-11-25", "2026-11-24"];

    function puller(
      account: SeededAccount,
      behavior: { revokeOn: string | null },
    ): {
      handler: PullHandler<string>;
      pulled: string[];
      writes: Map<string, number>;
    } {
      const pulled: string[] = [];
      const writes = new Map<string, number>();
      const write = async (kind: string, date: string, hours: number[]): Promise<void> => {
        for (const hour of hours) {
          const key = `${kind}|${date}|${String(hour)}`;
          writes.set(key, (writes.get(key) ?? 0) + 1);
        }
        await pool.query(
          `UPDATE ingestion_watermarks SET status = 'ok', last_synced_at = now()
           WHERE ad_account_id = $1 AND kind = $4 AND reporting_date = $2::date
             AND reporting_hour = ANY($3::int[])`,
          [account.id, date, hours, kind],
        );
      };
      const handler: PullHandler<string> = async (data) => {
        const hours = (data as { hours?: number[] }).hours ?? [0];
        if (data.kind !== "delivery") {
          pulled.push(`${data.kind}:${data.date}`);
          await write(data.kind, data.date, hours);
          return "pulled";
        }
        pulled.push(`${data.date}:${String((data as { hours?: number[] }).hours?.length ?? "all")}`);
        if (behavior.revokeOn === data.date) {
          // the first ten hours land, then the platform rejects the credential and the puller stops
          await write(data.kind, data.date, hours.slice(0, 10));
          await pool.query("UPDATE credentials SET status = 'error' WHERE id = $1", [account.credentialId]);
          throw new UnrecoverableError("credential revoked");
        }
        await write(data.kind, data.date, hours);
        return "pulled";
      };
      return { handler, pulled, writes };
    }

    it("stops, keeps the unfinished days pending and finishes them after a credential swap", async () => {
      const account = await fixtures.account("meta");
      const behavior = { revokeOn: "2026-11-26" as string | null };
      const { handler, pulled, writes } = puller(account, behavior);
      runtime.startQueueWorker("backfill", scheduler.queueHandlers("backfill", { meta: handler }));

      const first = await scheduler.runBackfill(account.id);
      await settled("backfill");

      // delivery and delivery_country; the by-country days queue after the delivery days
      expect(first).toMatchObject({ planned: 2, jobs: 10 });
      expect(pulled).toEqual(["2026-11-28:24", "2026-11-27:24", "2026-11-26:24"]);
      expect((await pool.query("SELECT status FROM credentials WHERE id = $1", [account.credentialId])).rows).toEqual([
        { status: "error" },
      ]);
      const statusOf = async (date: string): Promise<string[]> =>
        [...new Set((await fixtures.statuses(account, date)).values())].sort();
      expect(await statusOf("2026-11-28")).toEqual(["ok"]);
      expect(await statusOf("2026-11-27")).toEqual(["ok"]);
      expect(await statusOf("2026-11-26")).toEqual(["ok", "pending"]);
      expect(await statusOf("2026-11-25")).toEqual(["pending"]);
      expect(await statusOf("2026-11-24")).toEqual(["pending"]);

      const whileRevoked = await scheduler.runBackfill(account.id);
      expect(whileRevoked.jobs).toBe(0);
      expect(await queued("backfill")).toEqual([]);

      const replacement = await fixtures.credential("meta");
      await pool.query("UPDATE ad_accounts SET credential_id = $1 WHERE id = $2", [replacement, account.id]);
      behavior.revokeOn = null;
      pulled.length = 0;

      const resumed = await scheduler.runBackfill(account.id);
      await settled("backfill");

      expect(resumed).toMatchObject({ planned: 0, jobs: 8 });
      expect(pulled).toEqual([
        "2026-11-26:14",
        "2026-11-25:24",
        "2026-11-24:24",
        ...days.map((date) => `delivery_country:${date}`),
      ]);
      for (const date of days) {
        expect(await statusOf(date)).toEqual(["ok"]);
      }
      expect([...writes.values()].every((count) => count === 1)).toBe(true);
      expect(writes.size).toBe(5 * 24 + 5);

      const done = await scheduler.runBackfill(account.id);
      expect(done).toMatchObject({ jobs: 0 });
      const plan = await pool.query<{ completed_at: Date | null }>(
        "SELECT completed_at FROM backfill_plans WHERE ad_account_id = $1",
        [account.id],
      );
      expect(plan.rows).toHaveLength(2);
      expect(plan.rows.every((row) => row.completed_at !== null)).toBe(true);
    });
  });
});
