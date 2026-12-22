import { GAP_WINDOW_DAYS, hourlyRetentionDays, loadSchedulerConfig } from "./config";

describe("loadSchedulerConfig", () => {
  it("defaults to a 30 minute grace, a 90 day backfill and a 7 day discovery lookback", () => {
    expect(loadSchedulerConfig({})).toMatchObject({
      gapGraceMinutes: 30,
      backfillDays: 90,
      backfillDaysPerScan: 10,
      discoveryLookbackDays: 7,
    });
    expect(GAP_WINDOW_DAYS).toBe(30);
  });

  it("turns an account idle after 14 days without Spend, and 0 turns the slow lane off", () => {
    expect(loadSchedulerConfig({}).idleAfterDays).toBe(14);
    expect(loadSchedulerConfig({ SCHEDULER_IDLE_AFTER_DAYS: "30" }).idleAfterDays).toBe(30);
    expect(loadSchedulerConfig({ SCHEDULER_IDLE_AFTER_DAYS: "0" }).idleAfterDays).toBe(0);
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

  it("treats blank values as not set", () => {
    expect(loadSchedulerConfig({ SCHEDULER_BACKFILL_DAYS: "" }).backfillDays).toBe(90);
  });

  it("falls back to the default retention for a platform without its own setting", () => {
    const config = loadSchedulerConfig({});
    expect(hourlyRetentionDays(config, "meta")).toBeGreaterThan(0);
    expect(hourlyRetentionDays(config, "snapchat")).toBe(config.defaultHourlyRetentionDays);
  });

  it.each([
    ["SCHEDULER_BACKFILL_DAYS", "30"],
    ["SCHEDULER_BACKFILL_DAYS", "400"],
    ["SCHEDULER_GAP_GRACE_MINUTES", "-1"],
    ["SCHEDULER_HOURLY_RETENTION_DAYS_META", "0"],
    ["SCHEDULER_DISCOVERY_LOOKBACK_DAYS", "abc"],
  ])("rejects %s=%s", (name, value) => {
    expect(() => loadSchedulerConfig({ [name]: value })).toThrow(new RegExp(name));
  });
});
