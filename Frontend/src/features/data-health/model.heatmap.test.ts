import { describe, expect, it } from "vitest";

import { buildHeatmap } from "./model";

import type { Schemas } from "../../api/client";
import type { HeatmapStatus } from "./model";

const at = (time: string): string => `2026-12-19T${time}:00+07:00`;

const ACCOUNT: Schemas["AdAccount"] = {
  id: "acc-1",
  platform: "meta",
  external_id: "act_1",
  name: "LT Games VN 01",
  currency: "VND",
  timezone: "Asia/Ho_Chi_Minh",
  is_tracked: true,
  credential_id: null,
  last_seen_spend_at: null,
  platform_status: "active",
  platform_status_reason: null,
  status_checked_at: null,
};

const synced = (lastSyncedAt: string | null): Schemas["Freshness"] => ({
  platform: "meta",
  ad_account_id: ACCOUNT.id,
  ad_account_name: ACCOUNT.name,
  latest_ok_date: "2026-12-19",
  latest_ok_hour: 7,
  last_synced_at: lastSyncedAt,
  rate_limited_until: null,
  pull_blocked_by: null,
});

// Status of 07:00, 08:00, 09:00 and the running hour 10:00.
const lastHours = (
  freshness: Schemas["Freshness"][],
  now: string,
  overrides: Partial<Schemas["AdAccount"]> = {},
): HeatmapStatus[] | undefined =>
  buildHeatmap({
    accounts: [{ ...ACCOUNT, ...overrides }],
    gaps: [],
    holds: [],
    freshness,
    now: new Date(at(now)),
  }).rows[0]?.cells.slice(-4);

describe("buildHeatmap sync times", () => {
  it("shows hours that ended after the last sync as pending, not the running hour", () => {
    expect(lastHours([synced(at("08:30"))], "10:30")).toEqual(["ok", "pending", "pending", "ok"]);
  });

  it("leaves an hour that has just ended alone until the grace is over", () => {
    expect(lastHours([synced(at("09:50"))], "10:19")).toEqual(["ok", "ok", "ok", "ok"]);
    expect(lastHours([synced(at("09:50"))], "10:20")).toEqual(["ok", "ok", "pending", "ok"]);
  });

  it("says until when a row with missing hours waits for the rate limit", () => {
    const retryOf = (syncedAt: string, until: string) =>
      buildHeatmap({
        accounts: [ACCOUNT],
        gaps: [],
        holds: [],
        freshness: [{ ...synced(at(syncedAt)), rate_limited_until: at(until) }],
        now: new Date(at("10:30")),
      }).rows[0]?.retryTime;
    expect(retryOf("08:30", "10:41")).toBe("10:41");
    expect(retryOf("08:30", "10:29")).toBeNull();
    expect(retryOf("10:25", "10:41")).toBeNull();
  });

  it("gives the credential as the reason, not a retry time that will not come", () => {
    const [row] = buildHeatmap({
      accounts: [ACCOUNT],
      gaps: [],
      holds: [],
      freshness: [{ ...synced(at("08:30")), rate_limited_until: at("10:41"), pull_blocked_by: "credential_disabled" }],
      now: new Date(at("10:30")),
    }).rows;
    expect(row).toMatchObject({ blockedBy: "credential_disabled", retryTime: null });
  });

  it("treats an Ad Account that never synced as pending throughout", () => {
    expect(lastHours([synced(null)], "10:30")).toEqual(["pending", "pending", "pending", "ok"]);
  });

  it("awaits nothing from an inactive Ad Account or one without a sync row", () => {
    expect(lastHours([synced(at("08:30"))], "10:30", { platform_status: "inactive" })).not.toContain("pending");
    expect(lastHours([], "10:30")).not.toContain("pending");
  });
});

describe("buildHeatmap gap hours", () => {
  it("leaves the hours alone when only the campaign list or the by-country totals wait", () => {
    const daily = (kind: string): Schemas["Gap"] => ({
      platform: "meta",
      ad_account_id: ACCOUNT.id,
      ad_account_name: ACCOUNT.name,
      reporting_date: "2026-12-19",
      reporting_hour: 0,
      kind,
      status: "pending",
      last_synced_at: null,
    });
    const heatmap = buildHeatmap({
      accounts: [ACCOUNT],
      gaps: [daily("structure"), { ...daily("structure"), reporting_date: "2026-12-18" }, daily("delivery_country")],
      holds: [],
      freshness: [synced(at("10:20"))],
      now: new Date(at("10:30")),
    });
    expect(heatmap.rows[0]).toMatchObject({ issues: 0, gapHours: 0 });
    expect(heatmap.structureWaiting).toBe(1);
  });

  it("counts the Gaps older than the heatmap window too", () => {
    const gap = (reportingDate: string): Schemas["Gap"] => ({
      platform: "meta",
      ad_account_id: ACCOUNT.id,
      ad_account_name: ACCOUNT.name,
      reporting_date: reportingDate,
      reporting_hour: 5,
      kind: "delivery",
      status: "gap_retrying",
      last_synced_at: null,
    });
    const [row] = buildHeatmap({
      accounts: [ACCOUNT],
      gaps: [gap("2026-12-19"), gap("2026-12-14")],
      holds: [],
      freshness: [synced(at("10:20"))],
      now: new Date(at("10:30")),
    }).rows;
    expect(row?.issues).toBe(1);
    expect(row?.gapHours).toBe(2);
  });

  it("counts the inactive Ad Accounts whose only missing hours are older than the window", () => {
    const gap = (reportingDate: string): Schemas["Gap"] => ({
      platform: "meta",
      ad_account_id: ACCOUNT.id,
      ad_account_name: ACCOUNT.name,
      reporting_date: reportingDate,
      reporting_hour: 5,
      kind: "delivery",
      status: "gap_retrying",
      last_synced_at: null,
    });
    const heatmapOf = (status: "active" | "inactive", gaps: Schemas["Gap"][]) =>
      buildHeatmap({
        accounts: [{ ...ACCOUNT, platform_status: status }],
        gaps,
        holds: [],
        freshness: [{ ...synced(at("10:20")), rate_limited_until: at("10:41") }],
        now: new Date(at("10:30")),
      });
    expect(heatmapOf("inactive", [gap("2026-12-14")]).inactiveWithOlderGaps).toBe(1);
    expect(heatmapOf("inactive", []).inactiveWithOlderGaps).toBe(0);
    expect(heatmapOf("active", [gap("2026-12-14")]).inactiveWithOlderGaps).toBe(0);
    const shown = heatmapOf("inactive", [gap("2026-12-14"), gap("2026-12-19")]);
    expect(shown.inactiveWithOlderGaps).toBe(0);
    expect(shown.rows[0]).toMatchObject({ issues: 1, blockedBy: "inactive", retryTime: null });
  });
});
