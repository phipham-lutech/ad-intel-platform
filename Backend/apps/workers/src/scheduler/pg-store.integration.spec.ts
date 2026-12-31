import { PgSchedulerStore } from "./pg-store";
import { connectTestPool, describePostgres, PostgresFixtures } from "./testing/postgres-test-kit";

import type { AccountListing, DiscoveredAccount, DiscoveryCredential, TrackedAccount } from "./types";
import type { Pool } from "pg";

function trackedOf(account: {
  id: string;
  platform: string;
  externalId: string;
  credentialId: string;
}): TrackedAccount {
  return {
    id: account.id,
    platform: account.platform,
    externalId: account.externalId,
    credentialId: account.credentialId,
  };
}

describePostgres("PgSchedulerStore on Postgres (needs TEST_DATABASE_URL with every migration applied)", () => {
  let pool: Pool;
  let fixtures: PostgresFixtures;
  let store: PgSchedulerStore;

  beforeAll(async () => {
    pool = connectTestPool();
    fixtures = new PostgresFixtures(pool);
    store = new PgSchedulerStore(pool);
    await fixtures.exclusive();
  }, 130_000);

  afterAll(async () => {
    await fixtures.cleanup();
    await pool.end();
  });

  it("lists a tracked Ad Account with an active credential and nothing else", async () => {
    const active = await fixtures.account("meta");
    const untracked = await fixtures.account("meta", { tracked: false });
    const revoked = await fixtures.account("google", { credentialStatus: "error" });
    const noCredential = await fixtures.account("tiktok", { credentialId: null });

    const ids = new Set((await store.trackedAccounts()).map((account) => account.id));

    expect(ids.has(active.id)).toBe(true);
    for (const other of [untracked, revoked, noCredential]) {
      expect(ids.has(other.id)).toBe(false);
    }
    expect(await store.trackedAccount(active.id)).toEqual(trackedOf(active));
    expect(await store.trackedAccount(revoked.id)).toBeNull();
  });

  it("lists the Ad Accounts whose structure was read on a day", async () => {
    const read = await fixtures.account("meta");
    const waiting = await fixtures.account("meta");
    const deliveryOnly = await fixtures.account("meta");
    const insert = (account: { platform: string; id: string }, kind: string, status: string) =>
      pool.query(
        `INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind, status)
         VALUES ($1, $2, '2026-12-12', 0, $3, $4)`,
        [account.platform, account.id, kind, status],
      );
    await insert(read, "structure", "ok");
    await insert(waiting, "structure", "pending");
    await insert(deliveryOnly, "delivery", "ok");

    const synced = await store.structureSyncedAccounts("2026-12-12");

    expect([read, waiting, deliveryOnly].map((account) => synced.has(account.id))).toEqual([true, false, false]);
    expect((await store.structureSyncedAccounts("2026-12-13")).has(read.id)).toBe(false);
  });

  it("reads the tracked and credential state of an Ad Account by platform and external id", async () => {
    const account = await fixtures.account("meta");
    expect(await store.accountState("meta", account.externalId)).toEqual({ tracked: true, credentialStatus: "active" });
    await pool.query("UPDATE credentials SET status = 'error' WHERE id = $1", [account.credentialId]);
    expect(await store.accountState("meta", account.externalId)).toEqual({ tracked: true, credentialStatus: "error" });
    expect(await store.accountState("meta", "nope")).toBeNull();
  });

  it("marks missing and pending hours gap_retrying and leaves ok and Anomaly Hold hours as they are", async () => {
    const account = await fixtures.account("meta");
    await fixtures.fillWatermarks(account, "2026-12-12", "2026-12-12", [1], "ok");
    await fixtures.fillWatermarks(account, "2026-12-12", "2026-12-12", [2], "anomaly_hold");
    await fixtures.fillWatermarks(account, "2026-12-12", "2026-12-12", [3], "pending");
    const gap = (hour: number): { account: TrackedAccount; reportingDate: string; reportingHour: number } => ({
      account: trackedOf(account),
      reportingDate: "2026-12-12",
      reportingHour: hour,
    });

    await store.markGapHours([gap(1), gap(2), gap(3), gap(4)]);

    expect(await fixtures.statuses(account, "2026-12-12")).toEqual(
      new Map([
        [1, "ok"],
        [2, "anomaly_hold"],
        [3, "gap_retrying"],
        [4, "gap_retrying"],
      ]),
    );
  });

  it("reads the sync time as the later of the last write and the last unchanged check", async () => {
    const account = await fixtures.account("google");
    await fixtures.fillWatermarks(account, "2026-12-12", "2026-12-12", [0, 1], "ok");
    await fixtures.pool.query(
      `UPDATE ingestion_watermarks SET last_synced_at = '2026-12-12T03:00:00Z', checked_at = '2026-12-12T04:00:00Z'
       WHERE ad_account_id = $1 AND reporting_hour = 0`,
      [account.id],
    );

    const rows = (await store.deliveryWatermarks("2026-12-12", "2026-12-12")).filter(
      (row) => row.adAccountId === account.id,
    );

    expect(new Map(rows.map((row) => [row.reportingHour, row.syncedAtMs]))).toEqual(
      new Map([
        [0, Date.parse("2026-12-12T04:00:00Z")],
        [1, null],
      ]),
    );
  });

  it("reads the delivery Watermarks of tracked Ad Accounts in a date range", async () => {
    const account = await fixtures.account("google");
    await fixtures.fillWatermarks(account, "2026-12-10", "2026-12-12", [0, 1], "ok");

    const rows = (await store.deliveryWatermarks("2026-12-11", "2026-12-12")).filter(
      (row) => row.adAccountId === account.id,
    );

    expect(rows).toHaveLength(4);
    expect(rows.every((row) => row.status === "ok" && !row.hourlyUnavailable)).toBe(true);
    expect(rows.map((row) => row.reportingDate).sort()).toEqual([
      "2026-12-11",
      "2026-12-11",
      "2026-12-12",
      "2026-12-12",
    ]);
  });

  it("writes a clean and a failed reconciliation run with their status and error", async () => {
    const window = { windowFrom: "2026-11-01", windowTo: "2026-11-07", changed: 0, skipped: 0, maxDelta: "0" };
    await store.recordReconciliation({ ...window, compared: 14, status: "ok", error: null });
    await store.recordReconciliation({ ...window, compared: 0, status: "failed", error: "db down" });

    const rows = await pool.query<{ compared: number; status: string; error: string | null }>(
      `SELECT compared, status, error FROM reconciliation_runs
       WHERE window_from = '2026-11-01' AND window_to = '2026-11-07' ORDER BY compared DESC`,
    );
    await pool.query("DELETE FROM reconciliation_runs WHERE window_from = '2026-11-01' AND window_to = '2026-11-07'");
    expect(rows.rows).toEqual([
      { compared: 14, status: "ok", error: null },
      { compared: 0, status: "failed", error: "db down" },
    ]);
  });

  it("claims a sync request once, with its scope, and defaults the scope to the whole window", async () => {
    const role = await pool.query<{ id: string }>(
      "INSERT INTO roles (code, name) VALUES ('it_sync', 'it_sync') RETURNING id",
    );
    const user = await pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, password_hash, role_id)
       VALUES ('it-sync@example.test', 'Tester', 'x', $1) RETURNING id`,
      [role.rows[0]?.id],
    );
    const userId = user.rows[0]?.id;
    try {
      await pool.query("INSERT INTO reconcile_requests (requested_by, scope) VALUES ($1, 'today')", [userId]);
      const today = await store.claimReconcileRequest();
      expect(today).toMatchObject({ adAccountId: null, scope: "today" });
      expect(await store.claimReconcileRequest()).toBeNull();
      await store.finishReconcileRequest(today?.id ?? "", "done", null);

      await pool.query("INSERT INTO reconcile_requests (requested_by) VALUES ($1)", [userId]);
      expect(await store.claimReconcileRequest()).toMatchObject({ scope: "window" });
    } finally {
      await pool.query("DELETE FROM reconcile_requests WHERE requested_by = $1", [userId]);
      await pool.query("DELETE FROM users WHERE id = $1", [userId]);
      await pool.query("DELETE FROM roles WHERE id = $1", [role.rows[0]?.id]);
    }
  });

  describe("backfill plan", () => {
    const seeds = [
      { reportingDate: "2026-12-04", reportingHour: 0, hourlyUnavailable: false },
      { reportingDate: "2026-12-04", reportingHour: 1, hourlyUnavailable: false },
      { reportingDate: "2026-12-01", reportingHour: 0, hourlyUnavailable: true },
    ];

    it("seeds pending Watermarks and the plan together, and reads the open days newest first", async () => {
      const account = await fixtures.account("tiktok");
      await store.createBackfillPlan({
        kind: "delivery",
        account: trackedOf(account),
        windowFrom: "2026-12-01",
        windowTo: "2026-12-04",
        seeds,
      });

      expect((await store.plannedAccountIds("delivery")).has(account.id)).toBe(true);
      expect((await store.plannedAccountIds("delivery_country")).has(account.id)).toBe(false);
      expect(await fixtures.statuses(account, "2026-12-04")).toEqual(
        new Map([
          [0, "pending"],
          [1, "pending"],
        ]),
      );
      const days = await store.openBackfillDays(account.id);
      expect(days.map((day) => [day.reportingDate, day.hours, day.hourlyUnavailable])).toEqual([
        ["2026-12-04", [0, 1], false],
        ["2026-12-01", [0], true],
      ]);
    });

    it("does not overwrite a finished hour when the same window is planned again", async () => {
      const account = await fixtures.account("meta");
      const plan = {
        kind: "delivery" as const,
        account: trackedOf(account),
        windowFrom: "2026-12-01",
        windowTo: "2026-12-04",
        seeds,
      };
      await store.createBackfillPlan(plan);
      await pool.query(
        `UPDATE ingestion_watermarks SET status = 'ok', last_synced_at = now()
         WHERE ad_account_id = $1 AND reporting_date = '2026-12-04'::date AND reporting_hour = 0`,
        [account.id],
      );

      await store.createBackfillPlan(plan);

      expect(await fixtures.statuses(account, "2026-12-04")).toEqual(
        new Map([
          [0, "ok"],
          [1, "pending"],
        ]),
      );
      expect((await store.openBackfillDays(account.id)).map((day) => [day.reportingDate, day.hours])).toEqual([
        ["2026-12-04", [1]],
        ["2026-12-01", [0]],
      ]);
    });

    it("hides the days of an Ad Account with a revoked credential and shows them again with a new one", async () => {
      const account = await fixtures.account("meta");
      await store.createBackfillPlan({
        kind: "delivery",
        account: trackedOf(account),
        windowFrom: "2026-12-01",
        windowTo: "2026-12-04",
        seeds,
      });
      await pool.query("UPDATE credentials SET status = 'error' WHERE id = $1", [account.credentialId]);
      expect(await store.openBackfillDays(account.id)).toEqual([]);
      expect(await fixtures.statuses(account, "2026-12-04")).toEqual(
        new Map([
          [0, "pending"],
          [1, "pending"],
        ]),
      );

      const replacement = await fixtures.credential("meta");
      await pool.query("UPDATE ad_accounts SET credential_id = $1 WHERE id = $2", [replacement, account.id]);

      expect(await store.openBackfillDays(account.id)).toHaveLength(2);
    });

    it("completes a plan only when no hour of its window is pending or gap_retrying", async () => {
      const account = await fixtures.account("meta");
      await store.createBackfillPlan({
        kind: "delivery",
        account: trackedOf(account),
        windowFrom: "2026-12-01",
        windowTo: "2026-12-04",
        seeds,
      });
      await store.completeFinishedPlans();
      const open = async (): Promise<boolean> =>
        (
          await pool.query("SELECT 1 FROM backfill_plans WHERE ad_account_id = $1 AND completed_at IS NULL", [
            account.id,
          ])
        ).rowCount === 1;
      expect(await open()).toBe(true);

      await pool.query("UPDATE ingestion_watermarks SET status = 'ok' WHERE ad_account_id = $1", [account.id]);
      await store.completeFinishedPlans();

      expect(await open()).toBe(false);
      expect(await store.openBackfillDays(account.id)).toEqual([]);
    });

    it("plans delivery_country next to a finished delivery plan, and opens and completes it on its own", async () => {
      const account = await fixtures.account("meta");
      await store.createBackfillPlan({
        kind: "delivery",
        account: trackedOf(account),
        windowFrom: "2026-12-01",
        windowTo: "2026-12-04",
        seeds,
      });
      await pool.query("UPDATE ingestion_watermarks SET status = 'ok' WHERE ad_account_id = $1", [account.id]);
      await store.completeFinishedPlans();

      await store.createBackfillPlan({
        kind: "delivery_country",
        account: trackedOf(account),
        windowFrom: "2026-12-01",
        windowTo: "2026-12-02",
        seeds: [
          { reportingDate: "2026-12-02", reportingHour: 0, hourlyUnavailable: false },
          { reportingDate: "2026-12-01", reportingHour: 0, hourlyUnavailable: false },
        ],
      });

      expect((await store.plannedAccountIds("delivery_country")).has(account.id)).toBe(true);
      const days = await store.openBackfillDays(account.id);
      expect(days.map((day) => [day.kind, day.reportingDate, day.hours])).toEqual([
        ["delivery_country", "2026-12-02", [0]],
        ["delivery_country", "2026-12-01", [0]],
      ]);
      expect(await store.completeFinishedPlans()).toBe(0);

      await pool.query("UPDATE ingestion_watermarks SET status = 'ok' WHERE ad_account_id = $1", [account.id]);
      expect(await store.completeFinishedPlans()).toBe(1);
      expect(await store.openBackfillDays(account.id)).toEqual([]);
    });
  });

  describe("discovery", () => {
    const discovered = (externalId: string): DiscoveredAccount => ({
      externalId,
      name: "Found",
      currency: "VND",
      timezone: "Asia/Ho_Chi_Minh",
      recentSpend: "10",
    });

    it("stores a new Ad Account untracked, keeps the flags of a known one and its currency", async () => {
      const credentialId = await fixtures.credential("meta");
      const credential = { id: credentialId, platform: "meta", kind: "test_token", secretEnc: "enc", meta: {} };
      const external = `it-found-${credentialId.slice(0, 8)}`;

      const created = await store.upsertDiscoveredAccount(
        credential,
        discovered(external),
        new Date("2026-12-13T00:00:00Z"),
      );
      expect(created.isTracked).toBe(false);
      await pool.query("UPDATE ad_accounts SET is_tracked = true, currency = 'USD' WHERE id = $1", [created.id]);

      const again = await store.upsertDiscoveredAccount(credential, { ...discovered(external), name: "Renamed" }, null);

      expect(again).toEqual({ id: created.id, isTracked: true });
      const row = await pool.query<{ name: string; currency: string; last_seen_spend_at: Date | null }>(
        "SELECT name, currency, last_seen_spend_at FROM ad_accounts WHERE id = $1",
        [created.id],
      );
      expect(row.rows[0]?.name).toBe("Renamed");
      expect(row.rows[0]?.currency).toBe("USD");
      expect(row.rows[0]?.last_seen_spend_at?.toISOString()).toBe("2026-12-13T00:00:00.000Z");
      await pool.query("DELETE FROM ad_accounts WHERE id = $1", [created.id]);
    });

    describe("account status", () => {
      const CHECKED = new Date("2026-12-13T01:50:00Z");
      const FIRST = new Date("2026-12-12T01:50:00Z");

      const credentialOf = (id: string, secretEnc = "enc"): DiscoveryCredential => ({
        id,
        platform: "meta",
        kind: "test_token",
        secretEnc,
        meta: {},
      });

      const listingOf = (
        read: Record<string, Pick<DiscoveredAccount, "status" | "statusReason">>,
        exact = true,
      ): AccountListing => ({
        accounts: Object.entries(read).map(([externalId, value]) => ({
          ...discovered(externalId),
          recentSpend: null,
          ...value,
        })),
        listedIds: Object.keys(read),
        exact,
      });

      async function stored(id: string): Promise<{ status: string; reason: string | null; checked: Date | null }> {
        const result = await pool.query<{ status: string; reason: string | null; checked: Date | null }>(
          `SELECT platform_status AS status, platform_status_reason AS reason, status_checked_at AS checked
           FROM ad_accounts WHERE id = $1`,
          [id],
        );
        const row = result.rows[0];
        if (row === undefined) throw new Error("no such account");
        return row;
      }

      it("stops, resumes and marks as gone only the accounts of this credential", async () => {
        const stopped = await fixtures.account("meta");
        const { credentialId } = stopped;
        const gone = await fixtures.account("meta", { credentialId });
        const untracked = await fixtures.account("meta", { credentialId, tracked: false });
        const foreign = await fixtures.account("meta");
        const disabled = { status: "inactive", statusReason: "META_ACCOUNT_STATUS_2" } as const;

        const first = await store.saveAccountStatuses(
          credentialOf(credentialId),
          listingOf({
            [stopped.externalId]: disabled,
            [untracked.externalId]: disabled,
            [foreign.externalId]: disabled,
          }),
          FIRST,
        );

        expect(first?.stopped.sort()).toEqual([stopped.externalId, gone.externalId].sort());
        expect(first?.resumed).toEqual([]);
        expect(await stored(stopped.id)).toEqual({
          status: "inactive",
          reason: "META_ACCOUNT_STATUS_2",
          checked: FIRST,
        });
        expect(await stored(gone.id)).toMatchObject({ status: "inactive", reason: "NOT_LISTED" });
        expect(await stored(foreign.id)).toEqual({ status: "unknown", reason: null, checked: null });
        expect(await store.trackedAccount(stopped.id)).toBeNull();

        const second = await store.saveAccountStatuses(
          credentialOf(credentialId),
          listingOf({ [stopped.externalId]: { status: "active" }, [gone.externalId]: {} }),
          CHECKED,
        );

        expect(second?.resumed.sort()).toEqual([stopped.externalId, gone.externalId].sort());
        expect(second?.stopped).toEqual([]);
        expect(await stored(stopped.id)).toEqual({ status: "active", reason: null, checked: CHECKED });
        expect(await stored(gone.id)).toMatchObject({ status: "unknown", reason: null });
        // Off the list now, but the reason the platform gave says more than NOT_LISTED.
        expect(await stored(untracked.id)).toMatchObject({ status: "inactive", reason: "META_ACCOUNT_STATUS_2" });
        expect(await store.trackedAccount(stopped.id)).not.toBeNull();
      });

      it("keeps the stored status when the platform sent none, an empty list or a wider one", async () => {
        const account = await fixtures.account("meta");
        const credential = credentialOf(account.credentialId);
        await store.saveAccountStatuses(credential, listingOf({ [account.externalId]: { status: "active" } }), FIRST);

        const unread = await store.saveAccountStatuses(credential, listingOf({ [account.externalId]: {} }), CHECKED);
        expect(unread).toEqual({ stopped: [], resumed: [] });
        expect(await stored(account.id)).toEqual({ status: "active", reason: null, checked: CHECKED });

        await store.saveAccountStatuses(credential, listingOf({}), CHECKED);
        await store.saveAccountStatuses(credential, listingOf({ "act-other": {} }, false), CHECKED);
        expect(await stored(account.id)).toMatchObject({ status: "active" });
      });

      it("writes nothing when the credential was rotated or stopped during the listing", async () => {
        const account = await fixtures.account("meta");
        const listing = listingOf({ [account.externalId]: { status: "inactive" } });

        expect(
          await store.saveAccountStatuses(credentialOf(account.credentialId, "older"), listing, CHECKED),
        ).toBeNull();
        await pool.query("UPDATE credentials SET status = 'disabled' WHERE id = $1", [account.credentialId]);
        expect(await store.saveAccountStatuses(credentialOf(account.credentialId), listing, CHECKED)).toBeNull();
        expect(await stored(account.id)).toEqual({ status: "unknown", reason: null, checked: null });
      });
    });

    it("opens one untracked_account alert per Ad Account and resolves it on request", async () => {
      const account = await fixtures.account("tiktok", { tracked: false });

      expect(await store.openUntrackedAlert(account.id, "tiktok")).toBe(true);
      expect(await store.openUntrackedAlert(account.id, "tiktok")).toBe(false);
      const open = await pool.query(
        `SELECT ref FROM data_health_alerts
         WHERE kind = 'untracked_account' AND status = 'open' AND ref->>'ad_account_id' = $1`,
        [account.id],
      );
      expect(open.rows).toEqual([{ ref: { ad_account_id: account.id, platform: "tiktok" } }]);

      expect(await store.resolveUntrackedAlerts([account.id])).toBe(1);
      expect(await store.resolveUntrackedAlerts([account.id])).toBe(0);
      expect(await store.openUntrackedAlert(account.id, "tiktok")).toBe(true);
    });

    it("resolves the alert of an Ad Account that has become tracked", async () => {
      const account = await fixtures.account("tiktok", { tracked: false });
      await store.openUntrackedAlert(account.id, "tiktok");
      await pool.query("UPDATE ad_accounts SET is_tracked = true WHERE id = $1", [account.id]);

      expect(await store.resolveTrackedAccountAlerts()).toBeGreaterThanOrEqual(1);
      const open = await pool.query(
        `SELECT 1 FROM data_health_alerts
         WHERE kind = 'untracked_account' AND status = 'open' AND ref->>'ad_account_id' = $1`,
        [account.id],
      );
      expect(open.rowCount).toBe(0);
    });
  });
});
