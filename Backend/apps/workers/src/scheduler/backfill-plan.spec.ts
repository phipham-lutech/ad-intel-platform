import { buildBackfillPlan, backfillJobs, interleaveByAccount } from "./backfill-plan";
import { loadSchedulerConfig } from "./config";
import { account } from "./testing/fixtures";

import type { BackfillDay } from "./types";

const today = "2026-12-13";
const tiktok = account("tiktok", "301");
const meta = account("meta", "101");

describe("buildBackfillPlan", () => {
  it("plans nothing by default, because the tiers already pull the 14 days the project keeps", () => {
    expect(buildBackfillPlan(meta, today, loadSchedulerConfig({}))).toBeNull();
    expect(buildBackfillPlan(meta, today, loadSchedulerConfig({}), "delivery_country")).toBeNull();
  });

  it("covers the configured days before today, starting after the 14 day Gap window", () => {
    const plan = buildBackfillPlan(meta, today, loadSchedulerConfig({ SCHEDULER_BACKFILL_DAYS: "60" }));
    expect(plan?.windowFrom).toBe("2026-10-14");
    expect(plan?.windowTo).toBe("2026-11-28");
  });

  it("seeds 24 pending hours for a day inside the platform hourly retention", () => {
    const plan = buildBackfillPlan(
      tiktok,
      today,
      loadSchedulerConfig({ SCHEDULER_BACKFILL_DAYS: "60", SCHEDULER_HOURLY_RETENTION_DAYS_TIKTOK: "60" }),
    );
    const hourly = plan?.seeds.filter((seed) => seed.reportingDate === "2026-11-01") ?? [];
    expect(hourly.map((seed) => seed.reportingHour)).toEqual([...Array(24).keys()]);
    expect(hourly.every((seed) => !seed.hourlyUnavailable)).toBe(true);
  });

  it("seeds one hour 0 row flagged hourly_unavailable for a day older than the retention", () => {
    const plan = buildBackfillPlan(
      tiktok,
      today,
      loadSchedulerConfig({ SCHEDULER_BACKFILL_DAYS: "60", SCHEDULER_HOURLY_RETENTION_DAYS_TIKTOK: "45" }),
    );
    const daily = plan?.seeds.filter((seed) => seed.reportingDate === "2026-10-20") ?? [];
    expect(daily).toEqual([{ reportingDate: "2026-10-20", reportingHour: 0, hourlyUnavailable: true }]);
  });

  it("puts the retention boundary on the last hourly day", () => {
    const config = loadSchedulerConfig({ SCHEDULER_BACKFILL_DAYS: "60", SCHEDULER_HOURLY_RETENTION_DAYS_TIKTOK: "45" });
    const plan = buildBackfillPlan(tiktok, today, config);
    const onBoundary = plan?.seeds.filter((seed) => seed.reportingDate === "2026-10-29") ?? [];
    const pastBoundary = plan?.seeds.filter((seed) => seed.reportingDate === "2026-10-28") ?? [];
    expect(onBoundary).toHaveLength(24);
    expect(pastBoundary).toHaveLength(1);
  });

  it("counts 31 hourly days and 15 daily days for a 45 day retention", () => {
    const plan = buildBackfillPlan(
      tiktok,
      today,
      loadSchedulerConfig({ SCHEDULER_BACKFILL_DAYS: "60", SCHEDULER_HOURLY_RETENTION_DAYS_TIKTOK: "45" }),
    );
    expect(plan?.seeds).toHaveLength(31 * 24 + 15);
  });

  it("honours a shorter backfill from configuration", () => {
    const plan = buildBackfillPlan(meta, today, loadSchedulerConfig({ SCHEDULER_BACKFILL_DAYS: "35" }));
    expect(plan?.windowFrom).toBe("2026-11-08");
    expect(plan?.windowTo).toBe("2026-11-28");
  });
});

describe("backfillJobs", () => {
  const hourlyDay: BackfillDay = {
    kind: "delivery",
    account: meta,
    reportingDate: "2026-12-04",
    hours: [3, 4],
    hourlyUnavailable: false,
  };
  const dailyDay: BackfillDay = {
    kind: "delivery",
    account: meta,
    reportingDate: "2026-09-20",
    hours: [0],
    hourlyUnavailable: true,
  };

  it("asks for exactly the pending hours of an hourly day, on the low priority backfill queue", () => {
    expect(backfillJobs([hourlyDay])[0]).toMatchObject({
      queue: "backfill",
      data: {
        platform: "meta",
        accountId: "101",
        date: "2026-12-04",
        kind: "delivery",
        tier: "backfill",
        granularity: "hourly",
        hours: [3, 4],
      },
    });
  });

  it("asks for day totals of a day the platform no longer serves by the hour", () => {
    const job = backfillJobs([dailyDay])[0];
    expect(job?.data.granularity).toBe("daily");
    expect(job?.data.hours).toBeUndefined();
  });

  it("uses one dedupe id per account and day", () => {
    const [first, again] = [backfillJobs([hourlyDay])[0], backfillJobs([{ ...hourlyDay, hours: [9] }])[0]];
    expect(first?.dedupeId).toBe(again?.dedupeId);
    expect(first?.dedupeId).not.toBe(backfillJobs([dailyDay])[0]?.dedupeId);
  });
});

describe("interleaveByAccount", () => {
  it("takes at most the given number of days of each account", () => {
    const day = (acc: typeof meta, date: string): BackfillDay => ({
      kind: "delivery",
      account: acc,
      reportingDate: date,
      hours: [0],
      hourlyUnavailable: true,
    });
    const days = [day(meta, "2026-12-05"), day(meta, "2026-12-04"), day(meta, "2026-12-03"), day(tiktok, "2026-12-05")];
    expect(interleaveByAccount(days, 2).map((entry) => `${entry.account.platform}:${entry.reportingDate}`)).toEqual([
      "meta:2026-12-05",
      "tiktok:2026-12-05",
      "meta:2026-12-04",
    ]);
  });

  it("serves accounts in turn so one big backfill does not starve the others", () => {
    const day = (acc: typeof meta, date: string): BackfillDay => ({
      kind: "delivery",
      account: acc,
      reportingDate: date,
      hours: [0],
      hourlyUnavailable: true,
    });
    const days = [
      day(meta, "2026-12-05"),
      day(meta, "2026-12-04"),
      day(meta, "2026-12-03"),
      day(tiktok, "2026-12-05"),
      day(tiktok, "2026-12-04"),
    ];
    expect(interleaveByAccount(days).map((entry) => `${entry.account.platform}:${entry.reportingDate}`)).toEqual([
      "meta:2026-12-05",
      "tiktok:2026-12-05",
      "meta:2026-12-04",
      "tiktok:2026-12-04",
      "meta:2026-12-03",
    ]);
  });
});
