import {
  ZoneClock,
  completedReportingHours,
  daysBetween,
  isLocalDayComplete,
  localDateWindow,
  reportingDateOf,
  reportingDayStart,
  reportingHoursOf,
  shiftDate,
} from "./reporting-window";

const HOUR_MS = 3_600_000;

function at(iso: string): number {
  return Date.parse(iso);
}

describe("reporting calendar helpers", () => {
  it("starts a Reporting Date at midnight UTC+7", () => {
    expect(reportingDayStart("2026-12-12")).toBe(at("2026-12-11T17:00:00Z"));
  });

  it("names the Reporting Date of an instant in UTC+7", () => {
    expect(reportingDateOf(at("2026-12-12T16:59:59Z"))).toBe("2026-12-12");
    expect(reportingDateOf(at("2026-12-12T17:00:00Z"))).toBe("2026-12-13");
  });

  it("shifts dates and counts days across month and year ends", () => {
    expect(shiftDate("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDate("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysBetween("2026-12-10", "2026-12-13")).toBe(3);
    expect(daysBetween("2026-12-13", "2026-12-10")).toBe(-3);
  });
});

describe("ZoneClock", () => {
  it("rejects an unknown time zone", () => {
    expect(() => new ZoneClock("Mars/Olympus")).toThrow(RangeError);
  });

  it("reads the offset of a zone with and without daylight saving", () => {
    const hanoi = new ZoneClock("Asia/Ho_Chi_Minh");
    const losAngeles = new ZoneClock("America/Los_Angeles");
    expect(hanoi.offsetMinutes(at("2026-12-12T00:00:00Z"))).toBe(420);
    expect(losAngeles.offsetMinutes(at("2026-12-12T00:00:00Z"))).toBe(-480);
    expect(losAngeles.offsetMinutes(at("2026-07-12T00:00:00Z"))).toBe(-420);
  });

  it("finds the single instant of an ordinary local hour", () => {
    expect(new ZoneClock("Asia/Ho_Chi_Minh").instantsOf("2026-12-12", 10)).toEqual([at("2026-12-12T03:00:00Z")]);
  });

  it("finds no instant for the hour skipped when clocks go forward", () => {
    const losAngeles = new ZoneClock("America/Los_Angeles");
    expect(losAngeles.instantsOf("2026-03-08", 2)).toEqual([]);
    expect(losAngeles.instantsOf("2026-03-08", 3)).toEqual([at("2026-03-08T10:00:00Z")]);
  });

  it("finds two instants for the hour repeated when clocks go back", () => {
    expect(new ZoneClock("America/Los_Angeles").instantsOf("2026-11-01", 1)).toEqual([
      at("2026-11-01T08:00:00Z"),
      at("2026-11-01T09:00:00Z"),
    ]);
  });
});

describe("localDateWindow", () => {
  it("is the same day for an account in UTC+7", () => {
    expect(localDateWindow("2026-12-12", new ZoneClock("Asia/Ho_Chi_Minh"))).toEqual({
      from: "2026-12-12",
      to: "2026-12-12",
    });
  });

  it("reaches back one local day for an account behind UTC+7", () => {
    expect(localDateWindow("2026-12-12", new ZoneClock("America/Los_Angeles"))).toEqual({
      from: "2026-12-11",
      to: "2026-12-12",
    });
  });

  it("reaches forward one local day for an account ahead of UTC+7", () => {
    expect(localDateWindow("2026-12-12", new ZoneClock("Asia/Tokyo"))).toEqual({
      from: "2026-12-12",
      to: "2026-12-13",
    });
  });
});

describe("reportingHoursOf", () => {
  it("maps a local hour of an account in UTC+7 onto the same Reporting Hour", () => {
    const hanoi = new ZoneClock("Asia/Ho_Chi_Minh");
    expect(reportingHoursOf(hanoi, "2026-12-12", "2026-12-12", 10)).toEqual([10]);
    expect(reportingHoursOf(hanoi, "2026-12-12", "2026-12-11", 23)).toEqual([]);
  });

  it("maps the previous local evening of a Los Angeles account onto the morning of the Reporting Date", () => {
    const losAngeles = new ZoneClock("America/Los_Angeles");
    expect(reportingHoursOf(losAngeles, "2026-12-12", "2026-12-11", 9)).toEqual([0]);
    expect(reportingHoursOf(losAngeles, "2026-12-12", "2026-12-11", 8)).toEqual([]);
    expect(reportingHoursOf(losAngeles, "2026-12-12", "2026-12-12", 8)).toEqual([23]);
    expect(reportingHoursOf(losAngeles, "2026-12-12", "2026-12-12", 9)).toEqual([]);
  });

  it("drops the skipped hour when clocks go forward", () => {
    const losAngeles = new ZoneClock("America/Los_Angeles");
    expect(reportingHoursOf(losAngeles, "2026-03-08", "2026-03-08", 1)).toEqual([16]);
    expect(reportingHoursOf(losAngeles, "2026-03-08", "2026-03-08", 2)).toEqual([]);
    expect(reportingHoursOf(losAngeles, "2026-03-08", "2026-03-08", 3)).toEqual([17]);
  });

  it("returns both Reporting Hours for the hour repeated when clocks go back", () => {
    const losAngeles = new ZoneClock("America/Los_Angeles");
    expect(reportingHoursOf(losAngeles, "2026-11-01", "2026-11-01", 1)).toEqual([15, 16]);
    expect(reportingHoursOf(losAngeles, "2026-11-01", "2026-11-01", 2)).toEqual([17]);
  });

  it("starts a half hour offset account in the Reporting Hour its first minute falls in", () => {
    const kolkata = new ZoneClock("Asia/Kolkata");
    expect(reportingHoursOf(kolkata, "2026-12-12", "2026-12-12", 10)).toEqual([11]);
  });
});

describe("completedReportingHours", () => {
  const hanoi = new ZoneClock("Asia/Ho_Chi_Minh");

  it("counts only the hours that have ended", () => {
    expect(completedReportingHours("2026-12-12", hanoi, at("2026-12-11T20:30:00Z"))).toEqual([0, 1, 2]);
  });

  it("counts an hour as ended the instant the next one starts", () => {
    expect(completedReportingHours("2026-12-12", hanoi, at("2026-12-11T21:00:00Z"))).toEqual([0, 1, 2, 3]);
  });

  it("has no hour yet before the first one ends", () => {
    expect(completedReportingHours("2026-12-12", hanoi, at("2026-12-11T17:30:00Z"))).toEqual([]);
  });

  it("has all 24 hours once the day is over", () => {
    expect(completedReportingHours("2026-12-12", hanoi, at("2026-12-13T00:00:00Z"))).toHaveLength(24);
  });

  it("is empty for a date that has not started", () => {
    expect(completedReportingHours("2026-12-14", hanoi, at("2026-12-13T00:00:00Z"))).toEqual([]);
  });

  it("waits an extra half hour for an account whose hours are offset by 30 minutes", () => {
    const kolkata = new ZoneClock("Asia/Kolkata");
    const slotEnd = reportingDayStart("2026-12-12") + 12 * HOUR_MS;
    expect(completedReportingHours("2026-12-12", kolkata, slotEnd).at(-1)).toBe(10);
    expect(completedReportingHours("2026-12-12", kolkata, slotEnd + 30 * 60_000).at(-1)).toBe(11);
  });
});

describe("isLocalDayComplete", () => {
  it("is true once the local day of the account is over", () => {
    const losAngeles = new ZoneClock("America/Los_Angeles");
    expect(isLocalDayComplete("2026-12-12", losAngeles, at("2026-12-13T07:59:59Z"))).toBe(false);
    expect(isLocalDayComplete("2026-12-12", losAngeles, at("2026-12-13T08:00:00Z"))).toBe(true);
  });
});
