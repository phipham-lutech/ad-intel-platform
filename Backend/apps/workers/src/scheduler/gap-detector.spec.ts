import { detectGaps, groupGapsByDate } from "./gap-detector";
import { dateRange } from "./reporting-time";
import { account } from "./testing/fixtures";

import type { DeliveryWatermark, WatermarkStatus } from "./types";

const meta = account("meta", "101");
const google = account("google", "202");
const now = Date.parse("2026-12-13T10:20:00+07:00");
const graceMs = 60 * 60_000;

function hoursOf(
  accountId: string,
  date: string,
  hours: number[],
  status: WatermarkStatus = "ok",
): DeliveryWatermark[] {
  return hours.map((hour) => ({
    adAccountId: accountId,
    reportingDate: date,
    reportingHour: hour,
    status,
    hourlyUnavailable: false,
  }));
}

const allHours = [...Array(24).keys()];

function fullyCovered(accountId: string): DeliveryWatermark[] {
  const dates = dateRange("2026-11-13", "2026-12-12");
  return [
    ...dates.flatMap((date) => hoursOf(accountId, date, allHours)),
    ...hoursOf(accountId, "2026-12-13", [0, 1, 2, 3, 4, 5, 6, 7, 8]),
  ];
}

function detect(watermarks: DeliveryWatermark[], accounts = [meta]): ReturnType<typeof detectGaps> {
  return detectGaps({ accounts, watermarks, today: "2026-12-13", nowMs: now, graceMs });
}

describe("detectGaps", () => {
  it("finds nothing when every expected hour has an ok Watermark", () => {
    expect(detect(fullyCovered(meta.id))).toEqual([]);
  });

  it("finds the one missing hour 03:00 of a past day", () => {
    const watermarks = fullyCovered(meta.id).filter(
      (row) => !(row.reportingDate === "2026-12-12" && row.reportingHour === 3),
    );
    expect(detect(watermarks)).toEqual([{ account: meta, reportingDate: "2026-12-12", reportingHour: 3 }]);
  });

  it("counts pending and gap_retrying hours as gaps but leaves an Anomaly Hold alone", () => {
    const watermarks = fullyCovered(meta.id)
      .filter((row) => !(row.reportingDate === "2026-12-12" && [3, 4, 5].includes(row.reportingHour)))
      .concat(hoursOf(meta.id, "2026-12-12", [3], "pending"))
      .concat(hoursOf(meta.id, "2026-12-12", [4], "gap_retrying"))
      .concat(hoursOf(meta.id, "2026-12-12", [5], "anomaly_hold"));
    expect(detect(watermarks).map((gap) => gap.reportingHour)).toEqual([3, 4]);
  });

  it("does not expect hours of today that have not ended and settled yet", () => {
    const watermarks = fullyCovered(meta.id).filter(
      (row) => !(row.reportingDate === "2026-12-13" && row.reportingHour === 8),
    );
    expect(detect(watermarks)).toEqual([{ account: meta, reportingDate: "2026-12-13", reportingHour: 8 }]);
    expect(detect(fullyCovered(meta.id).filter((row) => row.reportingDate !== "2026-12-13")).length).toBe(9);
  });

  it("watches today and the 30 days before it, not older days", () => {
    const watermarks = fullyCovered(meta.id).filter((row) => row.reportingDate !== "2026-11-13");
    expect(detect(watermarks)).toHaveLength(24);
    expect(detect(watermarks).every((gap) => gap.reportingDate === "2026-11-13")).toBe(true);
    expect(detect(fullyCovered(meta.id)).some((gap) => gap.reportingDate === "2026-11-12")).toBe(false);
  });

  it("treats an hour with no row at all as a gap", () => {
    expect(detect([], [meta])).toHaveLength(30 * 24 + 9);
  });

  it("expects only hour 0 on a day that was backfilled by day totals", () => {
    const dayRow: DeliveryWatermark = {
      adAccountId: meta.id,
      reportingDate: "2026-12-06",
      reportingHour: 0,
      status: "ok",
      hourlyUnavailable: true,
    };
    const watermarks = fullyCovered(meta.id)
      .filter((row) => row.reportingDate !== "2026-12-06")
      .concat(dayRow);
    expect(detect(watermarks)).toEqual([]);
    expect(detect(watermarks.map((row) => (row === dayRow ? { ...row, status: "pending" as const } : row)))).toEqual([
      { account: meta, reportingDate: "2026-12-06", reportingHour: 0 },
    ]);
  });

  it("reports each account on its own", () => {
    const watermarks = [
      ...fullyCovered(meta.id),
      ...fullyCovered(google.id).filter((row) => !(row.reportingDate === "2026-12-11" && row.reportingHour === 22)),
    ];
    expect(detect(watermarks, [meta, google])).toEqual([
      { account: google, reportingDate: "2026-12-11", reportingHour: 22 },
    ]);
  });
});

describe("groupGapsByDate", () => {
  it("groups gap hours per account and date, with sorted hours", () => {
    const groups = groupGapsByDate([
      { account: meta, reportingDate: "2026-12-12", reportingHour: 9 },
      { account: meta, reportingDate: "2026-12-12", reportingHour: 3 },
      { account: meta, reportingDate: "2026-12-11", reportingHour: 1 },
      { account: google, reportingDate: "2026-12-12", reportingHour: 3 },
    ]);
    expect(groups).toEqual([
      { account: meta, reportingDate: "2026-12-12", hours: [3, 9] },
      { account: meta, reportingDate: "2026-12-11", hours: [1] },
      { account: google, reportingDate: "2026-12-12", hours: [3] },
    ]);
  });
});
