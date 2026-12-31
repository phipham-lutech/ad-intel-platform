import { randomUUID } from "node:crypto";

import { createOperationsTestApp } from "./testing/operations-test-app";
import { reportingToday } from "../analytics/analytics.queries";

import type { OperationsTestApp } from "./testing/operations-test-app";

interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

const UNKNOWN_ID = "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21";

describe("data health API", () => {
  let t: OperationsTestApp;
  let admin: Record<string, string>;
  let operator: Record<string, string>;

  beforeEach(async () => {
    t = await createOperationsTestApp();
    admin = await t.addUser("admin", { roleCode: "admin", allApps: true });
    operator = await t.addUser("operator", {
      roleCode: "operator",
      grants: ["data_health.view", "data_health.release_hold", "data_health.run_backfill"],
      allApps: true,
    });
  });

  afterEach(async () => {
    await t.app.close();
  });

  describe("gaps", () => {
    function addGap(hour: number, platform = "meta", adAccountId = randomUUID()): string {
      t.health.gaps.push({
        platform,
        adAccountId,
        adAccountName: `${platform} account`,
        reportingDate: "2026-12-12",
        reportingHour: hour,
        kind: "delivery",
        status: "gap_retrying",
        lastSyncedAt: null,
      });
      return adAccountId;
    }

    it("lists missing hours with the Ad Account name and filters by platform and Ad Account", async () => {
      const account = addGap(13);
      addGap(14, "tiktok");

      const all = await t.request("GET", "/data-health/gaps", { headers: operator });
      const byPlatform = await t.request("GET", "/data-health/gaps?platform=tiktok", { headers: operator });
      const byAccount = await t.request("GET", `/data-health/gaps?ad_account_id=${account}`, { headers: operator });

      expect((all.body as Page<unknown>).items).toHaveLength(2);
      expect((byPlatform.body as Page<{ platform: string }>).items.map((gap) => gap.platform)).toEqual(["tiktok"]);
      expect((byAccount.body as Page<unknown>).items).toEqual([
        {
          platform: "meta",
          ad_account_id: account,
          ad_account_name: "meta account",
          reporting_date: "2026-12-12",
          reporting_hour: 13,
          kind: "delivery",
          status: "gap_retrying",
          last_synced_at: null,
        },
      ]);
    });

    it("pages with an opaque cursor and refuses a forged one", async () => {
      for (let hour = 0; hour < 3; hour += 1) addGap(hour);

      const first = await t.request("GET", "/data-health/gaps?limit=2", { headers: operator });
      const cursor = (first.body as Page<unknown>).next_cursor ?? "";
      const second = await t.request("GET", `/data-health/gaps?limit=2&cursor=${cursor}`, { headers: operator });
      const forged = await t.request("GET", "/data-health/gaps?cursor=-1", { headers: operator });

      expect((first.body as Page<unknown>).items).toHaveLength(2);
      expect(cursor).not.toBe("");
      expect((second.body as Page<unknown>).items).toHaveLength(1);
      expect((second.body as Page<unknown>).next_cursor).toBeNull();
      expect(forged).toEqual({ status: 400, body: { code: "VALIDATION_FAILED", params: { field: "cursor" } } });
    });

    it("refuses a bad limit and a bad Ad Account id", async () => {
      const limit = await t.request("GET", "/data-health/gaps?limit=500", { headers: operator });
      const account = await t.request("GET", "/data-health/gaps?ad_account_id=nope", { headers: operator });

      expect(limit.body).toEqual({ code: "VALIDATION_FAILED", params: { field: "limit" } });
      expect(account.body).toEqual({ code: "VALIDATION_FAILED", params: { field: "ad_account_id" } });
    });
  });

  describe("freshness", () => {
    it("lists each tracked Ad Account with its newest ok hour and sync time, null until it has one", async () => {
      const synced = randomUUID();
      const pending = randomUUID();
      t.health.freshness.push(
        {
          platform: "meta",
          adAccountId: synced,
          adAccountName: "meta synced",
          latestOkDate: "2026-12-18",
          latestOkHour: 23,
          lastSyncedAt: new Date("2026-12-19T03:05:00.000Z"),
          rateLimitedUntil: new Date("2026-12-19T03:40:00.000Z"),
          pullBlockedBy: null,
        },
        {
          platform: "tiktok",
          adAccountId: pending,
          adAccountName: "tiktok pending",
          latestOkDate: null,
          latestOkHour: null,
          lastSyncedAt: null,
          rateLimitedUntil: null,
          pullBlockedBy: "credential_error",
        },
      );

      const all = await t.request("GET", "/data-health/freshness", { headers: operator });
      const byPlatform = await t.request("GET", "/data-health/freshness?platform=tiktok", { headers: operator });

      expect((all.body as Page<unknown>).items).toEqual([
        {
          platform: "meta",
          ad_account_id: synced,
          ad_account_name: "meta synced",
          latest_ok_date: "2026-12-18",
          latest_ok_hour: 23,
          last_synced_at: "2026-12-19T03:05:00.000Z",
          rate_limited_until: "2026-12-19T03:40:00.000Z",
          pull_blocked_by: null,
        },
        {
          platform: "tiktok",
          ad_account_id: pending,
          ad_account_name: "tiktok pending",
          latest_ok_date: null,
          latest_ok_hour: null,
          last_synced_at: null,
          rate_limited_until: null,
          pull_blocked_by: "credential_error",
        },
      ]);
      expect((byPlatform.body as Page<{ ad_account_id: string }>).items.map((row) => row.ad_account_id)).toEqual([
        pending,
      ]);
    });

    it("refuses a bad platform and a forged cursor", async () => {
      const platform = await t.request("GET", "/data-health/freshness?platform=Meta!", { headers: operator });
      const cursor = await t.request("GET", "/data-health/freshness?cursor=-1", { headers: operator });

      expect(platform.body).toEqual({ code: "VALIDATION_FAILED", params: { field: "platform" } });
      expect(cursor.body).toEqual({ code: "VALIDATION_FAILED", params: { field: "cursor" } });
    });
  });

  describe("anomaly holds", () => {
    it("lists open holds by default and released ones on request", async () => {
      const open = t.health.addHold();
      t.health.addHold({ status: "released", resolvedBy: "someone" });

      const defaults = await t.request("GET", "/data-health/anomaly-holds", { headers: operator });
      const released = await t.request("GET", "/data-health/anomaly-holds?status=released", { headers: operator });

      expect((defaults.body as Page<unknown>).items).toEqual([
        {
          id: open.id,
          platform: "meta",
          ad_account_id: open.adAccountId,
          reporting_date: "2026-12-12",
          reporting_hour: 9,
          rule: "SPEND_SPIKE",
          observed: "5120.000000",
          baseline: "640.000000",
          status: "open",
          resolved_by: null,
          created_at: "2026-12-13T02:15:00.000Z",
        },
      ]);
      expect((released.body as Page<{ status: string }>).items.map((hold) => hold.status)).toEqual(["released"]);
    });

    it("filters by platform and Ad Account, and refuses an unknown status", async () => {
      const meta = t.health.addHold();
      t.health.addHold({ platform: "tiktok" });

      const byPlatform = await t.request("GET", "/data-health/anomaly-holds?platform=meta", { headers: operator });
      const byAccount = await t.request("GET", `/data-health/anomaly-holds?ad_account_id=${meta.adAccountId}`, {
        headers: operator,
      });
      const bad = await t.request("GET", "/data-health/anomaly-holds?status=gone", { headers: operator });

      expect((byPlatform.body as Page<{ id: string }>).items.map((hold) => hold.id)).toEqual([meta.id]);
      expect((byAccount.body as Page<unknown>).items).toHaveLength(1);
      expect(bad.body).toEqual({ code: "VALIDATION_FAILED", params: { field: "status" } });
    });
  });

  describe("alerts", () => {
    it("lists open alerts of one kind and resolved alerts on request", async () => {
      const base = { ref: {}, createdAt: new Date("2026-12-13T01:00:00.000Z") };
      t.health.alerts.push(
        { id: randomUUID(), kind: "gap", status: "open", ...base },
        { id: randomUUID(), kind: "fx_provisional", status: "open", ...base },
        { id: randomUUID(), kind: "gap", status: "resolved", ...base },
      );

      const open = await t.request("GET", "/data-health/alerts", { headers: operator });
      const fx = await t.request("GET", "/data-health/alerts?kind=fx_provisional", { headers: operator });
      const resolved = await t.request("GET", "/data-health/alerts?status=resolved", { headers: operator });
      const bad = await t.request("GET", "/data-health/alerts?kind=nope", { headers: operator });

      expect((open.body as Page<unknown>).items).toHaveLength(2);
      expect((fx.body as Page<{ kind: string }>).items.map((alert) => alert.kind)).toEqual(["fx_provisional"]);
      expect((resolved.body as Page<unknown>).items).toHaveLength(1);
      expect(bad.status).toBe(400);
    });
  });

  describe("summary", () => {
    it("counts every open kind exactly, beyond any list page, and filters by platform", async () => {
      for (let hour = 0; hour < 3; hour += 1) {
        t.health.gaps.push({
          platform: hour === 0 ? "tiktok" : "meta",
          adAccountId: randomUUID(),
          adAccountName: "account",
          reportingDate: "2026-12-12",
          reportingHour: hour,
          kind: "delivery",
          status: "pending",
          lastSyncedAt: null,
        });
      }
      t.health.addHold();
      t.health.addHold({ status: "released" });
      const base = { createdAt: new Date("2026-12-13T01:00:00.000Z") };
      for (let index = 0; index < 250; index += 1) {
        t.health.alerts.push({ id: randomUUID(), kind: "orphan_campaign", status: "open", ref: {}, ...base });
      }
      t.health.alerts.push(
        { id: randomUUID(), kind: "untracked_account", status: "open", ref: { platform: "tiktok" }, ...base },
        { id: randomUUID(), kind: "unmapped_campaign", status: "resolved", ref: {}, ...base },
        { id: randomUUID(), kind: "anomaly", status: "open", ref: {}, ...base },
      );

      const all = await t.request("GET", "/data-health/summary", { headers: operator });
      const meta = await t.request("GET", "/data-health/summary?platform=meta", { headers: operator });
      const bad = await t.request("GET", "/data-health/summary?platform=Meta!", { headers: operator });

      expect(all).toEqual({
        status: 200,
        body: {
          counts: {
            gap: 3,
            anomaly: 1,
            orphan_campaign: 250,
            untracked_account: 1,
            unmapped_campaign: 0,
            enrichment_down: 0,
            fx_provisional: 0,
            app_mapping_conflict: 0,
            credential_error: 0,
            ai_key_error: 0,
          },
        },
      });
      expect(meta.body).toMatchObject({ counts: { gap: 2, anomaly: 1, orphan_campaign: 250, untracked_account: 0 } });
      expect(bad).toEqual({ status: 400, body: { code: "VALIDATION_FAILED", params: { field: "platform" } } });
    });
  });

  describe("reconciliation", () => {
    const run = (finishedAt: string, status: "ok" | "failed", error: string | null = null) =>
      t.health.reconciliationRuns.push({ finishedAt: new Date(finishedAt), status, error });

    it("reports the newest clean run and no failure when every run was clean", async () => {
      run("2026-12-12T20:00:00.000Z", "ok");
      run("2026-12-13T20:00:00.000Z", "ok");

      const summary = await t.request("GET", "/data-health/reconciliation", { headers: operator });

      expect(summary).toEqual({
        status: 200,
        body: {
          last_run_at: "2026-12-13T20:00:00.000Z",
          last_failed_at: null,
          last_error: null,
          suspect_hours: 0,
        },
      });
    });

    it("keeps the last clean run time and reports the error of a newer failed run", async () => {
      run("2026-12-12T20:00:00.000Z", "ok");
      run("2026-12-13T19:00:00.000Z", "failed", "older failure");
      run("2026-12-13T20:00:00.000Z", "failed", "db down");

      const summary = await t.request("GET", "/data-health/reconciliation", { headers: operator });

      expect(summary.body).toEqual({
        last_run_at: "2026-12-12T20:00:00.000Z",
        last_failed_at: "2026-12-13T20:00:00.000Z",
        last_error: "db down",
        suspect_hours: 0,
      });
    });

    it("drops the error of a failed run that a later clean run superseded", async () => {
      run("2026-12-12T20:00:00.000Z", "failed", "db down");
      run("2026-12-13T20:00:00.000Z", "ok");

      const summary = await t.request("GET", "/data-health/reconciliation", { headers: operator });

      expect(summary.body).toMatchObject({
        last_run_at: "2026-12-13T20:00:00.000Z",
        last_failed_at: "2026-12-12T20:00:00.000Z",
        last_error: null,
      });
    });

    it("reports a failed run with no clean run before it", async () => {
      run("2026-12-13T20:00:00.000Z", "failed", "db down");

      const summary = await t.request("GET", "/data-health/reconciliation", { headers: operator });

      expect(summary.body).toMatchObject({
        last_run_at: null,
        last_failed_at: "2026-12-13T20:00:00.000Z",
        last_error: "db down",
      });
    });
  });

  describe("sync request", () => {
    it("queues the whole window by default and only today when asked", async () => {
      const first = await t.request("POST", "/data-health/reconcile", { headers: admin });
      expect(first.status).toBe(202);
      expect(t.health.reconcileQueued).toMatchObject({ adAccountId: null, scope: "window" });

      const busy = await t.request("POST", "/data-health/reconcile", { headers: admin, payload: { scope: "today" } });
      expect([busy.status, busy.body]).toEqual([409, { code: "RECONCILE_ALREADY_QUEUED" }]);

      t.health.reconcileQueued = null;
      const today = await t.request("POST", "/data-health/reconcile", { headers: admin, payload: { scope: "today" } });
      expect(today.status).toBe(202);
      expect(t.health.reconcileQueued).toMatchObject({ adAccountId: null, scope: "today" });
    });

    it("refuses an unknown scope", async () => {
      const bad = await t.request("POST", "/data-health/reconcile", { headers: admin, payload: { scope: "week" } });
      expect(bad.status).toBe(400);
      expect(t.health.reconcileQueued).toBeNull();
    });
  });

  describe("hour sync request", () => {
    const dayOf = (age: number): string => reportingToday(new Date(Date.now() - age * 86_400_000));
    const send = (items: unknown, headers = admin) =>
      t.request("POST", "/data-health/sync-hours", { headers, payload: { items } });

    it("queues the picked hours of several Ad Accounts, as often as asked, with one audit record each", async () => {
      const items = [
        { ad_account_id: randomUUID(), reporting_date: dayOf(0), hours: [7, 8] },
        { ad_account_id: randomUUID(), reporting_date: dayOf(1), hours: [23] },
      ];
      const first = await send(items);
      const second = await send(items);
      expect([first.status, first.body, second.status]).toEqual([202, { status: "queued" }, 202]);
      expect(t.health.hourSyncs.map((request) => request.items)).toEqual([items, items]);
      expect(t.audit.entries.map((entry) => entry.after)).toEqual([
        { status: "queued", items },
        { status: "queued", items },
      ]);
    });

    it("refuses an empty, malformed, future or too old selection", async () => {
      const item = { ad_account_id: randomUUID(), reporting_date: dayOf(0), hours: [7] };
      const bad: unknown[] = [
        [],
        [{ ...item, hours: [] }],
        [{ ...item, hours: [24] }],
        [{ ...item, hours: [7, 7] }],
        [{ ...item, ad_account_id: "act_1" }],
        [{ ...item, reporting_date: "2026-02-31" }],
        [{ ...item, reporting_date: dayOf(-1) }],
        [{ ...item, reporting_date: dayOf(8) }],
        [{ ...item, force: true }],
      ];
      for (const items of bad) expect((await send(items)).status).toBe(400);
      expect(t.health.hourSyncs).toEqual([]);
    });

    it("answers 404 for an unknown Ad Account and queues nothing", async () => {
      t.health.unknownAccounts.add(UNKNOWN_ID);
      const missing = await send([{ ad_account_id: UNKNOWN_ID, reporting_date: dayOf(0), hours: [7] }]);
      expect([missing.status, missing.body]).toEqual([404, { code: "AD_ACCOUNT_NOT_FOUND" }]);
      expect(t.health.hourSyncs).toEqual([]);
    });

    it("needs the permission to run a backfill", async () => {
      const viewer = await t.addUser("viewer", { roleCode: "viewer", allApps: true });
      const denied = await send([{ ad_account_id: UNKNOWN_ID, reporting_date: dayOf(0), hours: [7] }], viewer);
      expect(denied.status).toBe(403);
    });
  });

  describe("release", () => {
    it("releases the hold, resolves its alert, publishes anomaly.released and writes an audit record", async () => {
      const hold = t.health.addHold();
      t.health.alerts.push({
        id: randomUUID(),
        kind: "anomaly",
        ref: { hold_id: hold.id },
        status: "open",
        createdAt: new Date(),
      });

      const response = await t.request("POST", `/data-health/anomaly-holds/${hold.id}/release`, { headers: operator });

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ id: hold.id, status: "released", resolved_by: "operator" });
      expect(t.holdEvents.released).toMatchObject([
        { hold: { id: hold.id, status: "released" }, releasedBy: "operator" },
      ]);
      expect(t.health.alerts[0]?.status).toBe("resolved");
      const entry = t.audit.entries.find((candidate) => candidate.entityId === hold.id);
      expect(entry).toMatchObject({
        actorUserId: "operator",
        action: "POST /api/v1/data-health/anomaly-holds/{id}/release",
        entityType: "data_health",
        permission: "data_health.release_hold",
        before: { status: "open", resolved_by: null },
        after: { status: "released", resolved_by: "operator" },
      });
    });

    it("does not need step-up", async () => {
      const hold = t.health.addHold();

      const response = await t.request("POST", `/data-health/anomaly-holds/${hold.id}/release`, { headers: admin });

      expect(response.status).toBe(200);
    });

    it("refuses a second release without a second event", async () => {
      const hold = t.health.addHold();
      await t.request("POST", `/data-health/anomaly-holds/${hold.id}/release`, { headers: operator });

      const again = await t.request("POST", `/data-health/anomaly-holds/${hold.id}/release`, { headers: operator });

      expect(again).toEqual({ status: 409, body: { code: "ANOMALY_HOLD_ALREADY_RELEASED" } });
      expect(t.holdEvents.released).toHaveLength(1);
      expect(t.audit.entries).toHaveLength(1);
    });

    it("answers 404 for an unknown hold and 400 for a malformed id", async () => {
      const unknown = await t.request("POST", `/data-health/anomaly-holds/${UNKNOWN_ID}/release`, {
        headers: operator,
      });
      const malformed = await t.request("POST", "/data-health/anomaly-holds/not-a-uuid/release", {
        headers: operator,
      });

      expect(unknown).toEqual({ status: 404, body: { code: "ANOMALY_HOLD_NOT_FOUND" } });
      expect(malformed.body).toEqual({ code: "VALIDATION_FAILED", params: { field: "id" } });
    });

    it("keeps the hold open and writes no audit record when the event cannot be published", async () => {
      const hold = t.health.addHold();
      t.holdEvents.failNext = true;

      const failed = await t.request("POST", `/data-health/anomaly-holds/${hold.id}/release`, { headers: operator });

      expect(failed.status).toBe(500);
      expect(t.health.holds[0]?.status).toBe("open");
      expect(t.audit.entries).toHaveLength(0);
      const retry = await t.request("POST", `/data-health/anomaly-holds/${hold.id}/release`, { headers: operator });
      expect(retry.status).toBe(200);
    });
  });

  describe("access", () => {
    it("needs data_health.view to read and data_health.release_hold to release", async () => {
      const viewer = await t.addUser("viewer", { roleCode: "viewer" });
      const readOnly = await t.addUser("read-only", { roleCode: "viewer", grants: ["data_health.view"] });
      const hold = t.health.addHold();

      const read = await t.request("GET", "/data-health/gaps", { headers: viewer });
      const release = await t.request("POST", `/data-health/anomaly-holds/${hold.id}/release`, { headers: readOnly });
      const anonymous = await t.request("GET", "/data-health/alerts");

      expect(read).toEqual({
        status: 403,
        body: { code: "PERMISSION_DENIED", params: { permissions: ["data_health.view"] } },
      });
      expect(release).toEqual({
        status: 403,
        body: { code: "PERMISSION_DENIED", params: { permissions: ["data_health.release_hold"] } },
      });
      expect(anonymous.status).toBe(401);
      expect(t.health.holds[0]?.status).toBe("open");
    });
  });
});
