import { describe, expect, it } from "vitest";

import { hourSyncItems, pickableHours } from "./hour-selection";

import type { HeatmapRow, HeatmapStatus } from "./model";

const row = (id: string, cells: HeatmapStatus[], blockedBy: HeatmapRow["blockedBy"] = null): HeatmapRow => ({
  account: { id, name: id, platform: "meta" },
  cells,
  issues: 0,
  gapHours: 0,
  retryTime: null,
  blockedBy,
});

describe("hours picked on the heatmap", () => {
  const slots = [
    { date: "2026-12-28", hour: 23 },
    { date: "2026-12-29", hour: 0 },
    { date: "2026-12-29", hour: 1 },
  ];

  it("groups the hours that are not ok by Ad Account and Reporting Date", () => {
    const rows = [row("a", ["gap_retrying", "pending", "anomaly_hold"]), row("b", ["ok", "ok", "pending"])];
    expect(hourSyncItems([...pickableHours({ slots, rows }).values()])).toEqual([
      { ad_account_id: "a", reporting_date: "2026-12-28", hours: [23] },
      { ad_account_id: "a", reporting_date: "2026-12-29", hours: [0, 1] },
      { ad_account_id: "b", reporting_date: "2026-12-29", hours: [1] },
    ]);
  });

  it("offers nothing for an Ad Account that is not pulled", () => {
    const rows = [
      row("a", ["gap_retrying", "pending", "pending"], "credential_error"),
      row("b", ["ok", "ok", "gap_retrying"], "inactive"),
    ];
    expect(pickableHours({ slots, rows }).size).toBe(0);
  });
});
