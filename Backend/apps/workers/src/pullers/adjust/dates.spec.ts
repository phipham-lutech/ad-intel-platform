import { addDays, dateRange, reportingDay, reportingQuarterBucket } from "./dates";

describe("reportingDay", () => {
  it("returns the UTC+7 calendar day of an instant", () => {
    expect(reportingDay(new Date("2026-12-13T16:59:59Z"))).toBe("2026-12-13");
    expect(reportingDay(new Date("2026-12-13T17:00:00Z"))).toBe("2026-12-14");
  });

  it("puts the 02:00 UTC+7 run on the same day as its cron date", () => {
    expect(reportingDay(new Date("2026-12-12T19:00:00Z"))).toBe("2026-12-13");
  });
});

describe("reportingQuarterBucket", () => {
  it("names the UTC+7 quarter hour of an instant", () => {
    expect(reportingQuarterBucket(new Date("2026-12-13T16:30:00Z"))).toBe("2026-12-13T2330");
    expect(reportingQuarterBucket(new Date("2026-12-13T16:44:59Z"))).toBe("2026-12-13T2330");
    expect(reportingQuarterBucket(new Date("2026-12-13T16:45:00Z"))).toBe("2026-12-13T2345");
    expect(reportingQuarterBucket(new Date("2026-12-13T17:00:00Z"))).toBe("2026-12-14T0000");
    expect(reportingQuarterBucket(new Date("2026-12-13T17:14:00Z"))).toBe("2026-12-14T0000");
  });
});

describe("addDays", () => {
  it("moves across month and year borders", () => {
    expect(addDays("2026-12-13", -7)).toBe("2026-12-06");
    expect(addDays("2026-12-13", -60)).toBe("2026-10-14");
    expect(addDays("2026-01-02", -3)).toBe("2025-12-30");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });
});

describe("dateRange", () => {
  it("lists every day inclusive, oldest first", () => {
    expect(dateRange("2026-12-11", "2026-12-14")).toEqual(["2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"]);
  });

  it("returns one day for equal ends and none for a reversed range", () => {
    expect(dateRange("2026-12-11", "2026-12-11")).toEqual(["2026-12-11"]);
    expect(dateRange("2026-12-12", "2026-12-11")).toEqual([]);
  });
});
