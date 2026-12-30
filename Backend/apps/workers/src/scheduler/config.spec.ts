import { GAP_WINDOW_DAYS, hourlyRetentionDays, loadSchedulerConfig } from "./config";

describe("loadSchedulerConfig", () => {
  it("defaults to a 30 minute grace, no backfill past the 14 day window and a 7 day discovery lookback", () => {
    expect(loadSchedulerConfig({})).toMatchObject({
      gapGraceMinutes: 30,
      backfillDays: 14,
      backfillDaysPerScan: 10,
      discoveryLookbackDays: 7,
    });
    expect(GAP_WINDOW_DAYS).toBe(14);
  });

  it("reads every setting from the environment", () => {
    const config = loadSchedulerConfig({
      SCHEDULER_GAP_GRACE_MINUTES: "45",
      SCHEDULER_BACKFILL_DAYS: "45",
      SCHEDULER_BACKFILL_DAYS_PER_SCAN: "4",
      SCHEDULER_DISCOVERY_LOOKBACK_DAYS: "3",
      SCHEDULER_HOURLY_RETENTION_DAYS_TIKTOK: "14",
    });
    expect(config).toMatchObject({
      gapGraceMinutes: 45,
      backfillDays: 45,
      backfillDaysPerScan: 4,
      discoveryLookbackDays: 3,
    });
    expect(hourlyRetentionDays(config, "tiktok")).toBe(14);
  });

  it("reads the delivery-today interval so the scheduler knows its first tick of an hour", () => {
    expect(loadSchedulerConfig({}).deliveryTodayEveryMs).toBe(15 * 60_000);
    expect(loadSchedulerConfig({ DELIVERY_TODAY_EVERY_MS: "300000" }).deliveryTodayEveryMs).toBe(300_000);
    expect(loadSchedulerConfig({ DELIVERY_TODAY_EVERY_MS: "" }).deliveryTodayEveryMs).toBe(15 * 60_000);
  });

  it("spares the daily quota of Google until it is set to unlimited", () => {
    const limited = (value?: string) => [
      ...loadSchedulerConfig(value === undefined ? {} : { GOOGLE_ADS_DAILY_OPERATIONS: value }).quotaLimitedPlatforms,
    ];
    for (const value of [undefined, "", "2880", "15000"]) expect(limited(value)).toEqual(["google"]);
    expect(limited("unlimited")).toEqual([]);
    expect(() => limited("standard")).toThrow(/GOOGLE_ADS_DAILY_OPERATIONS/);
  });

  it("treats blank values as not set", () => {
    expect(loadSchedulerConfig({ SCHEDULER_BACKFILL_DAYS: "" }).backfillDays).toBe(14);
  });

  it("falls back to the default retention for a platform without its own setting", () => {
    const config = loadSchedulerConfig({});
    expect(hourlyRetentionDays(config, "meta")).toBeGreaterThan(0);
    expect(hourlyRetentionDays(config, "snapchat")).toBe(config.defaultHourlyRetentionDays);
  });

  it.each([
    ["SCHEDULER_BACKFILL_DAYS", "13"],
    ["SCHEDULER_BACKFILL_DAYS", "400"],
    ["SCHEDULER_GAP_GRACE_MINUTES", "-1"],
    ["SCHEDULER_HOURLY_RETENTION_DAYS_META", "0"],
    ["SCHEDULER_DISCOVERY_LOOKBACK_DAYS", "abc"],
  ])("rejects %s=%s", (name, value) => {
    expect(() => loadSchedulerConfig({ [name]: value })).toThrow(new RegExp(name));
  });
});
