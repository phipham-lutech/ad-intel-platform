import {
  addDays,
  completedReportingHours,
  daysBetween,
  isCalendarDate,
  isKnownTimezone,
  localDatesCovering,
  localHourSlots,
  parseStatTime,
  reportingDateOf,
} from "./time";

const PHOENIX = "America/Phoenix";
const LOS_ANGELES = "America/Los_Angeles";
const KOLKATA = "Asia/Kolkata";
const HO_CHI_MINH = "Asia/Ho_Chi_Minh";

describe("reportingDateOf", () => {
  it("returns the UTC+7 calendar date of an instant", () => {
    expect(reportingDateOf(new Date("2026-12-12T16:59:59Z"))).toBe("2026-12-12");
    expect(reportingDateOf(new Date("2026-12-12T17:00:00Z"))).toBe("2026-12-13");
  });
});

describe("addDays and daysBetween", () => {
  it("moves a calendar date across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("counts whole days from the earlier date to the later one", () => {
    expect(daysBetween("2026-12-01", "2026-12-13")).toBe(12);
    expect(daysBetween("2026-12-13", "2026-12-01")).toBe(-12);
  });
});

describe("parseStatTime", () => {
  it("splits a TikTok stat_time_hour label into a local date and hour", () => {
    expect(parseStatTime("2026-12-12 09:00:00")).toEqual({ date: "2026-12-12", hour: 9 });
  });

  it("accepts a day label without a time and reads it as hour 0", () => {
    expect(parseStatTime("2026-12-12")).toEqual({ date: "2026-12-12", hour: 0 });
  });

  it("rejects text that is not a stat time", () => {
    expect(parseStatTime("12/12/2026 09:00")).toBeNull();
    expect(parseStatTime("2026-12-12 24:00:00")).toBeNull();
  });
});

describe("localHourSlots", () => {
  it("is the identity inside the reporting timezone", () => {
    expect(localHourSlots(HO_CHI_MINH, "2026-12-12", 23)).toEqual([{ date: "2026-12-12", hour: 23 }]);
  });

  it("moves a UTC-7 evening hour onto the next reporting date", () => {
    expect(localHourSlots(PHOENIX, "2026-12-12", 18)).toEqual([{ date: "2026-12-13", hour: 8 }]);
    expect(localHourSlots(PHOENIX, "2026-12-12", 9)).toEqual([{ date: "2026-12-12", hour: 23 }]);
  });

  it("returns no slot for the hour that never happened when the clocks go forward", () => {
    expect(localHourSlots(LOS_ANGELES, "2026-03-08", 2)).toEqual([]);
    expect(localHourSlots(LOS_ANGELES, "2026-03-08", 3)).toEqual([{ date: "2026-03-08", hour: 17 }]);
  });

  it("returns two slots in time order for the hour that repeats when the clocks go back", () => {
    expect(localHourSlots(LOS_ANGELES, "2026-11-01", 1)).toEqual([
      { date: "2026-11-01", hour: 15 },
      { date: "2026-11-01", hour: 16 },
    ]);
  });

  it("reports the reporting hour a half-hour offset hour starts in", () => {
    expect(localHourSlots(KOLKATA, "2026-12-12", 10)).toEqual([{ date: "2026-12-12", hour: 11 }]);
  });
});

describe("localDatesCovering", () => {
  it("is the same date for an account already on UTC+7", () => {
    expect(localDatesCovering(HO_CHI_MINH, "2026-12-12")).toEqual(["2026-12-12"]);
  });

  it("spans two local dates for a UTC-7 account", () => {
    expect(localDatesCovering(PHOENIX, "2026-12-12")).toEqual(["2026-12-11", "2026-12-12"]);
  });

  it("spans two local dates across the spring forward day of Los Angeles", () => {
    expect(localDatesCovering(LOS_ANGELES, "2026-03-08")).toEqual(["2026-03-07", "2026-03-08"]);
  });

  it("spans two local dates for a UTC+9 account", () => {
    expect(localDatesCovering("Asia/Tokyo", "2026-12-12")).toEqual(["2026-12-12", "2026-12-13"]);
  });

  it("rejects an unknown timezone", () => {
    expect(() => localDatesCovering("Mars/Olympus", "2026-12-12")).toThrow(RangeError);
  });
});

describe("completedReportingHours", () => {
  const now = new Date("2026-12-13T05:30:00Z");

  it("covers all 24 hours of a past reporting date", () => {
    expect(completedReportingHours("2026-12-12", now)).toEqual(Array.from({ length: 24 }, (_, hour) => hour));
  });

  it("covers the hours before the current one for today", () => {
    expect(completedReportingHours("2026-12-13", now)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it("covers no hour of today in its first hour", () => {
    expect(completedReportingHours("2026-12-13", new Date("2026-12-12T17:20:00Z"))).toEqual([]);
  });

  it("covers no hour of a date that has not started", () => {
    expect(completedReportingHours("2026-12-14", now)).toEqual([]);
  });
});

describe("isCalendarDate", () => {
  it("accepts real dates and rejects impossible ones", () => {
    expect(isCalendarDate("2026-02-28")).toBe(true);
    expect(isCalendarDate("2028-02-29")).toBe(true);
    expect(isCalendarDate("2026-02-29")).toBe(false);
    expect(isCalendarDate("2026-13-01")).toBe(false);
    expect(isCalendarDate("2026-12-1")).toBe(false);
  });
});

describe("isKnownTimezone", () => {
  it("accepts IANA names and rejects anything else", () => {
    expect(isKnownTimezone("Asia/Ho_Chi_Minh")).toBe(true);
    expect(isKnownTimezone("America/Los_Angeles")).toBe(true);
    expect(isKnownTimezone("Mars/Olympus")).toBe(false);
    expect(isKnownTimezone("")).toBe(false);
  });
});
