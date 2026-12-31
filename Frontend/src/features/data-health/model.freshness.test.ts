import { describe, expect, it } from "vitest";

import {
  awaitedFreshness,
  buildFreshnessRows,
  formatLag,
  freshnessStateOf,
  needsAttention,
  sortFreshnessRows,
  formatRetryTime,
  rateLimitWaits,
  summarizeFreshness,
} from "./model";

import type { Schemas } from "../../api/client";
import type { FreshnessRow } from "./model";

const NOW = Date.parse("2026-12-19T10:00:00+07:00");
const HOUR = 3_600_000;

const item = (overrides: Partial<Schemas["Freshness"]>): Schemas["Freshness"] => ({
  platform: "meta",
  ad_account_id: "acc-1",
  ad_account_name: "LT Games VN 01",
  latest_ok_date: "2026-12-19",
  latest_ok_hour: 8,
  last_synced_at: new Date(NOW - 30 * 60_000).toISOString(),
  rate_limited_until: null,
  pull_blocked_by: null,
  ...overrides,
});

describe("rate limit waits", () => {
  const until = (minutes: number): string => new Date(NOW + minutes * 60_000).toISOString();

  it("counts the Ad Accounts still waiting and keeps the latest time", () => {
    const items = [5, 12, -1].map((minutes) => item({ rate_limited_until: until(minutes) }));
    expect(rateLimitWaits([...items, item({})], NOW)).toEqual({ accounts: 2, retryTime: "10:12" });
    expect(rateLimitWaits([item({}), item({ rate_limited_until: until(-1) })], NOW)).toBeNull();
  });

  it("leaves out an Ad Account whose credential stopped its pulls, because it will not retry", () => {
    const items = [item({ rate_limited_until: until(5), pull_blocked_by: "credential_error" })];
    expect(rateLimitWaits(items, NOW)).toBeNull();
  });

  it("adds the date only when the retry is on another day", () => {
    expect(formatRetryTime(NOW + 12 * 60_000, NOW)).toBe("10:12");
    expect(formatRetryTime(NOW + 15 * HOUR, NOW)).toBe("01:00 20/12");
  });
});

describe("freshnessStateOf", () => {
  it("is fresh up to 60 minutes, late up to 4 hours, stale beyond", () => {
    expect(freshnessStateOf(NOW - HOUR, NOW)).toBe("fresh");
    expect(freshnessStateOf(NOW - HOUR - 1, NOW)).toBe("late");
    expect(freshnessStateOf(NOW - 4 * HOUR, NOW)).toBe("late");
    expect(freshnessStateOf(NOW - 4 * HOUR - 1, NOW)).toBe("stale");
  });

  it("is none when the Ad Account never synced", () => {
    expect(freshnessStateOf(null, NOW)).toBe("none");
  });
});

describe("buildFreshnessRows", () => {
  it("marks an Ad Account without a working credential as blocked, even right after a sync", () => {
    const [row] = buildFreshnessRows([item({ pull_blocked_by: "credential_error" })], NOW);
    expect(row).toMatchObject({ state: "blocked", blockedBy: "credential_error" });
    expect(row && needsAttention(row)).toBe(true);
    expect(summarizeFreshness(row ? [row] : []).onTime).toBe(0);
  });

  it("measures the data lag from the end of the newest ok hour, not its start", () => {
    const [row] = buildFreshnessRows([item({ latest_ok_hour: 8 })], NOW);
    // Hour 08 ends at 09:00 UTC+7, the clock reads 10:00: one hour of lag.
    expect(row?.dataLagMs).toBe(HOUR);
  });

  it("keeps the sync state separate from the data lag", () => {
    const [row] = buildFreshnessRows(
      [item({ latest_ok_hour: 2, last_synced_at: new Date(NOW - 10 * 60_000).toISOString() })],
      NOW,
    );
    expect(row?.state).toBe("fresh");
    // Hour 02 ends at 03:00 UTC+7; the clock reads 10:00: seven hours of data lag, while the sync was 10 minutes ago.
    expect(row?.dataLagMs).toBe(7 * HOUR);
  });

  it("returns null lag and state none for an Ad Account without an ok hour", () => {
    const [row] = buildFreshnessRows([item({ latest_ok_date: null, latest_ok_hour: null, last_synced_at: null })], NOW);
    expect(row?.dataLagMs).toBeNull();
    expect(row?.state).toBe("none");
  });

  it("lists the most lagging Ad Accounts first", () => {
    const rows = buildFreshnessRows(
      [
        item({ ad_account_id: "a", latest_ok_hour: 8 }),
        item({ ad_account_id: "b", latest_ok_hour: 3 }),
        item({ ad_account_id: "c", latest_ok_date: null, latest_ok_hour: null, last_synced_at: null }),
      ],
      NOW,
    );
    expect(rows.map((row) => row.id)).toEqual(["c", "b", "a"]);
  });
});

describe("sortFreshnessRows", () => {
  const rows = buildFreshnessRows(
    [
      item({ ad_account_id: "a", ad_account_name: "Beta", latest_ok_hour: 8 }),
      item({ ad_account_id: "b", ad_account_name: "Alpha", latest_ok_hour: 3 }),
    ],
    NOW,
  );

  it("sorts by name in either direction", () => {
    expect(sortFreshnessRows(rows, { columnId: "name", direction: "asc" }).map((row) => row.id)).toEqual(["b", "a"]);
    expect(sortFreshnessRows(rows, { columnId: "name", direction: "desc" }).map((row) => row.id)).toEqual(["a", "b"]);
  });

  it("sorts by state from the least to the most healthy", () => {
    const mixed: FreshnessRow[] = [
      { ...rows[0], id: "fresh", state: "fresh" },
      { ...rows[0], id: "none", state: "none" },
    ] as FreshnessRow[];
    expect(sortFreshnessRows(mixed, { columnId: "state", direction: "asc" }).map((row) => row.id)).toEqual([
      "none",
      "fresh",
    ]);
  });
});

describe("summarizeFreshness", () => {
  it("counts on-time accounts and picks the newest sync", () => {
    const rows = buildFreshnessRows(
      [
        item({ ad_account_id: "a", latest_ok_hour: 9 }),
        item({ ad_account_id: "b", latest_ok_hour: 2, last_synced_at: new Date(NOW - 5 * HOUR).toISOString() }),
      ],
      NOW,
    );
    const summary = summarizeFreshness(rows);
    expect(summary.total).toBe(2);
    expect(summary.onTime).toBe(1);
    expect(summary.latestSyncMs).toBe(NOW - 30 * 60_000);
  });
});

describe("needsAttention", () => {
  const minutesAgo = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString();

  it("keeps only Ad Accounts that are late or still have a Gap", () => {
    const rows = buildFreshnessRows(
      [
        item({ ad_account_id: "clean" }),
        item({ ad_account_id: "gap" }),
        item({ ad_account_id: "late", last_synced_at: minutesAgo(90) }),
        item({ ad_account_id: "never", last_synced_at: null }),
      ],
      NOW,
      new Map([["gap", 2]]),
    );
    const listed = rows.filter(needsAttention);
    expect(listed.map((row) => row.id).sort()).toEqual(["gap", "late", "never"]);
    expect(listed.find((row) => row.id === "gap")?.gapHours).toBe(2);
  });

  it("does not call an inactive Ad Account late unless one of its hours is a Gap", () => {
    const account = (id: string, status: "active" | "inactive"): Schemas["AdAccount"] => ({
      id,
      platform: "meta",
      external_id: id,
      name: id,
      currency: "USD",
      timezone: "UTC",
      is_tracked: true,
      credential_id: null,
      last_seen_spend_at: null,
      platform_status: status,
      platform_status_reason: null,
      status_checked_at: null,
    });
    const accounts = [account("on", "active"), account("off", "inactive"), account("off-gap", "inactive")];
    const gapHours = new Map([["off-gap", 70]]);
    const awaited = awaitedFreshness(
      ["off-gap", "off", "on"].map((id) =>
        item({ ad_account_id: id, ...(id === "on" ? {} : { last_synced_at: minutesAgo(8000) }) }),
      ),
      accounts,
      gapHours,
    );
    expect(awaited.map((row) => row.ad_account_id)).toEqual(["off-gap", "on"]);

    const rows = buildFreshnessRows(awaited, NOW, gapHours, accounts);
    expect(rows.map((row) => row.id)).toEqual(["on", "off-gap"]);
    expect(rows[1]).toMatchObject({ state: "inactive", dataLagMs: null, gapHours: 70 });
    expect(rows.filter(needsAttention).map((row) => row.id)).toEqual(["off-gap"]);
    expect(summarizeFreshness(rows)).toMatchObject({ onTime: 1, total: 1, inactive: 1 });
  });
});

describe("formatLag", () => {
  const units = { hour: "giờ", minute: "phút" };

  it("formats minutes, hours, and hours with minutes", () => {
    expect(formatLag(45 * 60_000, units)).toBe("45 phút");
    expect(formatLag(3 * HOUR, units)).toBe("3 giờ");
    expect(formatLag(2 * HOUR + 14 * 60_000, units)).toBe("2 giờ 14 phút");
  });
});
