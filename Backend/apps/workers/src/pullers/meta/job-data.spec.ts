import {
  META_HOURLY_RETENTION_DAYS,
  TIER_PARAMS,
  metaJobDataSchema,
  planDelivery,
  resolveTier,
  type TierName,
} from "./job-data";

const NOW = new Date("2026-12-13T05:00:00.000Z");

describe("metaJobDataSchema", () => {
  const base = { platform: "meta", accountId: "act_1", date: "2026-12-12", kind: "delivery" };

  it("accepts delivery and structure jobs with an optional tier and granularity", () => {
    expect(metaJobDataSchema.parse(base).kind).toBe("delivery");
    expect(metaJobDataSchema.parse({ ...base, kind: "structure" }).kind).toBe("structure");
    expect(metaJobDataSchema.parse({ ...base, tier: "backfill", granularity: "daily" })).toMatchObject({
      tier: "backfill",
      granularity: "daily",
    });
  });

  it("rejects other platforms, kinds, tiers and granularities", () => {
    expect(metaJobDataSchema.safeParse({ ...base, platform: "google" }).success).toBe(false);
    expect(metaJobDataSchema.safeParse({ ...base, kind: "cohort" }).success).toBe(false);
    expect(metaJobDataSchema.safeParse({ ...base, tier: "cold" }).success).toBe(false);
    expect(metaJobDataSchema.safeParse({ ...base, granularity: "weekly" }).success).toBe(false);
  });
});

describe("resolveTier", () => {
  it("follows the age of the date when the job names no tier", () => {
    expect(resolveTier(undefined, "2026-12-13", NOW)).toBe("hot");
    expect(resolveTier(undefined, "2026-12-11", NOW)).toBe("hot");
    expect(resolveTier(undefined, "2026-12-10", NOW)).toBe("stabilization");
    expect(resolveTier(undefined, "2026-12-06", NOW)).toBe("stabilization");
    expect(resolveTier(undefined, "2026-12-05", NOW)).toBe("backfill");
  });

  it("prefers the tier the scheduler set", () => {
    expect(resolveTier("backfill", "2026-12-13", NOW)).toBe("backfill");
  });
});

describe("TIER_PARAMS", () => {
  it("gives every tier a page size and a page cap", () => {
    for (const tier of ["hot", "stabilization", "backfill"] as TierName[]) {
      expect(TIER_PARAMS[tier].pageLimit).toBeGreaterThan(0);
      expect(TIER_PARAMS[tier].maxPages).toBeGreaterThan(0);
    }
  });

  it("lets backfill read bigger and more pages than the hot tier", () => {
    expect(TIER_PARAMS.backfill.pageLimit).toBeGreaterThanOrEqual(TIER_PARAMS.hot.pageLimit);
    expect(TIER_PARAMS.backfill.maxPages).toBeGreaterThan(TIER_PARAMS.hot.maxPages);
  });
});

describe("planDelivery", () => {
  it("plans an hourly pull over the started hours with the Ad Account local dates", () => {
    const plan = planDelivery({ date: "2026-12-12", timezone: "America/Phoenix", now: NOW });
    expect(plan).toMatchObject({ hourly: true, range: { since: "2026-12-11", until: "2026-12-12" } });
    expect(plan?.hours).toHaveLength(24);
  });

  it("covers only the hours that have begun on the current Reporting Date", () => {
    const plan = planDelivery({ date: "2026-12-13", timezone: "Asia/Ho_Chi_Minh", now: NOW });
    expect(plan?.hours).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it("plans a daily pull on hour zero when the job asks for daily granularity", () => {
    const plan = planDelivery({
      date: "2026-12-12",
      timezone: "America/Phoenix",
      granularity: "daily",
      now: NOW,
    });
    expect(plan).toMatchObject({ hourly: false, hours: [], range: { since: "2026-12-12", until: "2026-12-12" } });
  });

  it("falls back to daily for a date older than the hourly retention of the platform", () => {
    const old = "2026-07-01";
    expect(META_HOURLY_RETENTION_DAYS).toBeLessThan(200);
    const plan = planDelivery({ date: old, timezone: "Asia/Ho_Chi_Minh", now: NOW });
    expect(plan).toMatchObject({ hourly: false });
  });

  it("refuses a date that has not started yet", () => {
    expect(planDelivery({ date: "2026-12-14", timezone: "Asia/Ho_Chi_Minh", now: NOW })).toBeNull();
  });
});
