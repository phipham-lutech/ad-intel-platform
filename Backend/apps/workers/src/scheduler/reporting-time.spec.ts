import {
  dateRange,
  daysBetween,
  elapsedHours,
  hourStartMs,
  reportingDateOf,
  reportingHourOf,
  shiftDate,
} from "./reporting-time";

const at = (iso: string): number => Date.parse(iso);

describe("Reporting Date and Hour (UTC+7)", () => {
  it("reads the Reporting Date and Hour of an instant in Asia/Ho_Chi_Minh", () => {
    expect(reportingDateOf(at("2026-12-13T16:59:59Z"))).toBe("2026-12-13");
    expect(reportingHourOf(at("2026-12-13T16:59:59Z"))).toBe(23);
    expect(reportingDateOf(at("2026-12-13T17:00:00Z"))).toBe("2026-12-14");
    expect(reportingHourOf(at("2026-12-13T17:00:00Z"))).toBe(0);
  });

  it("shifts and measures calendar dates across month and year ends", () => {
    expect(shiftDate("2026-12-13", -13)).toBe("2026-11-30");
    expect(shiftDate("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDate("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysBetween("2026-11-30", "2026-12-13")).toBe(13);
    expect(daysBetween("2026-12-13", "2026-11-30")).toBe(-13);
  });

  it("lists the dates of an inclusive range, oldest first", () => {
    expect(dateRange("2026-12-11", "2026-12-13")).toEqual(["2026-12-11", "2026-12-12", "2026-12-13"]);
    expect(dateRange("2026-12-13", "2026-12-13")).toEqual(["2026-12-13"]);
    expect(dateRange("2026-12-14", "2026-12-13")).toEqual([]);
  });

  it("starts Reporting Hour 0 of a date at 17:00 UTC of the day before", () => {
    expect(hourStartMs("2026-12-13", 0)).toBe(at("2026-12-12T17:00:00Z"));
    expect(hourStartMs("2026-12-13", 3)).toBe(at("2026-12-12T20:00:00Z"));
  });

  it("rejects text that is not a real calendar date", () => {
    expect(() => shiftDate("2026-02-30", 1)).toThrow(RangeError);
    expect(() => shiftDate("12/13/2026", 1)).toThrow(RangeError);
  });

  describe("elapsedHours", () => {
    const grace = 60 * 60_000;

    it("returns every hour of a past date", () => {
      expect(elapsedHours("2026-12-12", at("2026-12-13T10:20:00+07:00"), grace)).toHaveLength(24);
    });

    it("returns only the hours that ended at least one grace period ago for today", () => {
      const hours = elapsedHours("2026-12-13", at("2026-12-13T10:20:00+07:00"), grace);
      expect(hours).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    });

    it("returns no hour for a date that has not started", () => {
      expect(elapsedHours("2026-12-14", at("2026-12-13T23:59:00+07:00"), grace)).toEqual([]);
    });

    it("counts an hour once its grace has fully passed, not a second before", () => {
      expect(elapsedHours("2026-12-13", at("2026-12-13T10:00:00+07:00") - 1, grace)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
      expect(elapsedHours("2026-12-13", at("2026-12-13T10:00:00+07:00"), grace)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    });
  });
});
