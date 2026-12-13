import {
  addDays,
  dayDiff,
  localDateRange,
  reportingDateOf,
  startedReportingHours,
  validTimeZone,
} from "./reporting-time";

describe("reportingDateOf", () => {
  it("returns the UTC+7 calendar date of an instant", () => {
    expect(reportingDateOf(new Date("2026-12-12T16:59:59.999Z"))).toBe("2026-12-12");
    expect(reportingDateOf(new Date("2026-12-12T17:00:00.000Z"))).toBe("2026-12-13");
  });
});

describe("addDays and dayDiff", () => {
  it("moves across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("counts whole days from the earlier date to the later one", () => {
    expect(dayDiff("2026-12-13", "2026-12-10")).toBe(3);
    expect(dayDiff("2026-12-10", "2026-12-13")).toBe(-3);
    expect(dayDiff("2026-12-13", "2026-12-13")).toBe(0);
  });
});

describe("startedReportingHours", () => {
  it("lists only the hours of the date that have started", () => {
    expect(startedReportingHours("2026-12-13", new Date("2026-12-12T17:00:00.000Z"))).toEqual([0]);
    expect(startedReportingHours("2026-12-13", new Date("2026-12-12T19:30:00.000Z"))).toEqual([0, 1, 2]);
  });

  it("lists all 24 hours of a finished date", () => {
    const hours = startedReportingHours("2026-12-12", new Date("2026-12-13T05:00:00.000Z"));
    expect(hours).toHaveLength(24);
    expect(hours[0]).toBe(0);
    expect(hours[23]).toBe(23);
  });

  it("lists nothing for a date that has not started", () => {
    expect(startedReportingHours("2026-12-14", new Date("2026-12-13T05:00:00.000Z"))).toEqual([]);
  });
});

describe("localDateRange", () => {
  it("is the same date for an account in UTC+7", () => {
    expect(localDateRange("Asia/Ho_Chi_Minh", "2026-12-12")).toEqual({ since: "2026-12-12", until: "2026-12-12" });
  });

  it("spans the previous local date for an account behind UTC+7 by 14 hours", () => {
    expect(localDateRange("America/Phoenix", "2026-12-12")).toEqual({ since: "2026-12-11", until: "2026-12-12" });
  });

  it("spans the next local date for an account ahead of UTC+7", () => {
    expect(localDateRange("Pacific/Auckland", "2026-12-12")).toEqual({ since: "2026-12-12", until: "2026-12-13" });
  });

  it("follows daylight saving time on the day the clocks change", () => {
    expect(localDateRange("America/Los_Angeles", "2026-03-08")).toEqual({ since: "2026-03-07", until: "2026-03-08" });
    expect(localDateRange("America/Los_Angeles", "2026-11-01")).toEqual({ since: "2026-10-31", until: "2026-11-01" });
  });

  it("handles a half hour offset", () => {
    expect(localDateRange("Asia/Kolkata", "2026-12-12")).toEqual({ since: "2026-12-11", until: "2026-12-12" });
  });

  it("rejects an unknown time zone", () => {
    expect(() => localDateRange("Not/AZone", "2026-12-12")).toThrow(RangeError);
  });
});

describe("validTimeZone", () => {
  it("accepts IANA names and rejects anything else", () => {
    expect(validTimeZone("America/Los_Angeles")).toBe(true);
    expect(validTimeZone("Not/AZone")).toBe(false);
    expect(validTimeZone("")).toBe(false);
  });
});
