import { compareDay, type PlatformHour, type StoredHour } from "./compare";
import { ZoneClock } from "../pullers/google/reporting-window";
import { hourStartMs } from "../scheduler/reporting-time";

const DATE = "2026-12-24";
const zone = new ZoneClock("Asia/Ho_Chi_Minh");
const at = (hour: number, minute = 0): number => hourStartMs(DATE, hour) + minute * 60_000;

const stored = (hour: number, spend: number, extra: Partial<StoredHour> = {}): StoredHour => ({
  hour,
  status: "ok",
  dayLevel: false,
  syncedAtMs: at(9, 16),
  spend,
  impressions: spend * 100,
  clicks: spend,
  ...extra,
});

const reported = (hour: number, spend: number, extra: Partial<PlatformHour> = {}): PlatformHour => ({
  localDate: DATE,
  startsMs: [at(hour)],
  spend,
  impressions: spend * 100,
  clicks: spend,
  ...extra,
});

describe("compareDay by hour", () => {
  it("agrees when the closed hours add up to the same totals", () => {
    const found = compareDay(DATE, zone, [stored(7, 10), stored(8, 20)], [reported(7, 10), reported(8, 20)]);
    expect(found?.mismatched).toEqual([]);
    expect(found?.platform.spend).toBe(30);
  });

  it("names every metric that differs, in either direction", () => {
    const low = compareDay(DATE, zone, [stored(7, 10)], [reported(7, 15, { clicks: 10 })]);
    expect(low?.mismatched).toEqual(["spend", "impressions"]);
    const high = compareDay(DATE, zone, [stored(7, 10)], []);
    expect(high?.mismatched).toEqual(["spend", "impressions", "clicks"]);
  });

  it("accepts rounding", () => {
    expect(compareDay(DATE, zone, [stored(7, 100)], [reported(7, 100.4)])?.mismatched).toEqual([]);
    expect(compareDay(DATE, zone, [stored(7, 100)], [reported(7, 101)])?.mismatched).toContain("spend");
  });

  it("leaves out the hour that was still running when it was pulled", () => {
    const found = compareDay(DATE, zone, [stored(8, 10), stored(9, 1)], [reported(8, 10), reported(9, 9)]);
    expect(found?.mismatched).toEqual([]);
  });

  it("leaves held and pending hours to the other checks", () => {
    const hours = [stored(6, 0, { status: "anomaly_hold" }), stored(7, 0, { status: "pending" }), stored(8, 10)];
    const platform = [reported(6, 50), reported(7, 50), reported(8, 10)];
    expect(compareDay(DATE, zone, hours, platform)?.mismatched).toEqual([]);
    expect(compareDay(DATE, zone, hours.slice(0, 2), platform)).toBeNull();
  });

  it("leaves out two hours that share one label when the clocks go back", () => {
    const platform = [reported(7, 99, { startsMs: [at(7), at(8)] }), reported(6, 10)];
    const found = compareDay(DATE, zone, [stored(6, 10), stored(7, 1), stored(8, 1)], platform);
    expect(found).toMatchObject({ mismatched: [], platform: { spend: 10 }, stored: { spend: 10 } });
  });
});

describe("compareDay of a day total", () => {
  const day = (spend: number): StoredHour[] => [stored(0, spend, { dayLevel: true })];
  const platform = [reported(7, 10), reported(8, 10), reported(9, 10), reported(10, 5)];

  it("accepts a total between the hours closed at the pull and the platform's current total", () => {
    expect(compareDay(DATE, zone, day(20), platform)?.mismatched).toEqual([]);
    expect(compareDay(DATE, zone, day(27), platform)?.mismatched).toEqual([]);
  });

  it("flags a total outside of that range", () => {
    expect(compareDay(DATE, zone, day(15), platform)?.mismatched).toContain("spend");
    expect(compareDay(DATE, zone, day(40), platform)?.mismatched).toContain("spend");
  });

  it("counts the calendar day of the account only", () => {
    const found = compareDay(DATE, zone, day(20), [...platform, reported(1, 500, { localDate: "2026-12-23" })]);
    expect(found?.mismatched).toEqual([]);
  });
});
