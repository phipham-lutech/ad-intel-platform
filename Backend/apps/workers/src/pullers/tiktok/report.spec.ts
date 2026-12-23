import { TiktokPlatformError } from "@adintel/platform-clients";

import { DELIVERY_METRICS, deliveryQuery, reportRowSlots } from "./report";

const RATIO_METRIC = /^(ctr|cpc|cpm|cpa|cvr|cost_per_.*|.*_rate|.*_ratio|.*_percent)$/;

function hourlyRow(label: string): Record<string, unknown> {
  return { dimensions: { ad_id: "9900000113001", stat_time_hour: label }, metrics: { spend: "1.00" } };
}

describe("deliveryQuery", () => {
  const base = { level: "ad", advertiserId: "9900000111001", localDate: "2026-12-12" } as const;

  it("reads ad level hourly rows for one local date", () => {
    const query = deliveryQuery({ ...base, granularity: "hourly" });
    expect(query).toMatchObject({
      advertiser_id: "9900000111001",
      data_level: "AUCTION_AD",
      report_type: "BASIC",
      start_date: "2026-12-12",
      end_date: "2026-12-12",
    });
    expect(JSON.parse(query.dimensions ?? "null")).toEqual(["ad_id", "stat_time_hour"]);
  });

  it("reads one row per day for the daily fallback", () => {
    const query = deliveryQuery({ ...base, granularity: "daily" });
    expect(JSON.parse(query.dimensions ?? "null")).toEqual(["ad_id", "stat_time_day"]);
  });

  it("reads campaign level rows without the campaign id as a metric", () => {
    const query = deliveryQuery({ ...base, level: "campaign", granularity: "hourly" });
    expect(query.data_level).toBe("AUCTION_CAMPAIGN");
    expect(JSON.parse(query.dimensions ?? "null")).toEqual(["campaign_id", "stat_time_hour"]);
    expect(JSON.parse(query.metrics ?? "null")).toEqual(DELIVERY_METRICS.filter((metric) => metric !== "campaign_id"));
  });

  it("asks for atomic counts and Spend only, never a ratio TikTok computes", () => {
    const query = deliveryQuery({ ...base, granularity: "hourly" });
    const metrics = JSON.parse(query.metrics ?? "null") as string[];
    expect(metrics).toEqual([...DELIVERY_METRICS]);
    expect(metrics).toEqual(expect.arrayContaining(["spend", "impressions", "clicks", "currency", "campaign_id"]));
    expect(metrics.filter((metric) => RATIO_METRIC.test(metric))).toEqual([]);
    expect(["ctr", "cpc", "conversion_rate", "cost_per_conversion"].every((name) => RATIO_METRIC.test(name))).toBe(
      true,
    );
  });
});

describe("reportRowSlots", () => {
  it("places an hourly row of a UTC+7 account on the same Reporting Hour", () => {
    expect(reportRowSlots(hourlyRow("2026-12-12 09:00:00"), "Asia/Ho_Chi_Minh", "hourly")).toEqual([
      { date: "2026-12-12", hour: 9 },
    ]);
  });

  it("moves an hourly row of a UTC-7 account onto the next Reporting Date", () => {
    expect(reportRowSlots(hourlyRow("2026-12-12 18:00:00"), "America/Phoenix", "hourly")).toEqual([
      { date: "2026-12-13", hour: 8 },
    ]);
  });

  it("reads a daily row as the whole local day", () => {
    const row = { dimensions: { ad_id: "9900000113001", stat_time_day: "2026-12-12 00:00:00" } };
    expect(reportRowSlots(row, "America/Phoenix", "daily")).toEqual([{ date: "2026-12-12", hour: 0 }]);
  });

  it("rejects a row without a readable stat time", () => {
    expect(() => reportRowSlots({ dimensions: { ad_id: "1" } }, "Asia/Ho_Chi_Minh", "hourly")).toThrow(
      TiktokPlatformError,
    );
    expect(() => reportRowSlots(hourlyRow("yesterday"), "Asia/Ho_Chi_Minh", "hourly")).toThrow(TiktokPlatformError);
  });
});
