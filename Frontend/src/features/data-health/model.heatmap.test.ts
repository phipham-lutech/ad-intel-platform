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

  it("treats an Ad Account that never synced as pending throughout", () => {
    expect(lastHours([synced(null)], "10:30")).toEqual(["pending", "pending", "pending", "ok"]);
  });

  it("awaits nothing from an inactive Ad Account or one without a sync row", () => {
    expect(lastHours([synced(at("08:30"))], "10:30", { platform_status: "inactive" })).not.toContain("pending");
    expect(lastHours([], "10:30")).not.toContain("pending");
  });
});
