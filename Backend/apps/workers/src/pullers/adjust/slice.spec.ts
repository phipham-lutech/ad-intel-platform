import { AdjustPlatformError } from "@adintel/platform-clients";

import { sliceReportByDay, type SliceRowKey } from "./slice";

function key(day: string, sortKey: string): SliceRowKey {
  return { day, sortKey };
}

function parsed(payload: string): { rows: unknown[]; warnings?: unknown } {
  return JSON.parse(payload) as { rows: unknown[]; warnings?: unknown };
}

const RANGE = { from: "2026-12-10", to: "2026-12-12" };

describe("sliceReportByDay", () => {
  it("returns one payload per day of the range, oldest first, including days without a row", () => {
    const body = JSON.stringify({
      rows: [
        { day: "2026-12-12", campaign_id_network: "c2" },
        { day: "2026-12-10", campaign_id_network: "c1" },
      ],
    });
    const slices = sliceReportByDay(body, [key("2026-12-12", "c2"), key("2026-12-10", "c1")], RANGE);
    expect(slices.map((slice) => slice.day)).toEqual(["2026-12-10", "2026-12-11", "2026-12-12"]);
    expect(parsed(slices[0]?.payload ?? "").rows).toEqual([{ day: "2026-12-10", campaign_id_network: "c1" }]);
    expect(parsed(slices[1]?.payload ?? "").rows).toEqual([]);
    expect(parsed(slices[2]?.payload ?? "").rows).toEqual([{ day: "2026-12-12", campaign_id_network: "c2" }]);
  });

  it("keeps the original row objects untouched so Pending (null, absent) and Zero stay as Adjust sent them", () => {
    const row = { day: "2026-12-11", installs: "0", ad_revenue_total_d3: null, clicks: "5" };
    const [slice] = sliceReportByDay(JSON.stringify({ rows: [row] }), [key("2026-12-11", "c")], {
      from: "2026-12-11",
      to: "2026-12-11",
    });
    expect(parsed(slice?.payload ?? "").rows).toEqual([row]);
  });

  it("sorts the rows of a day by their key so a reordered response gives the same bytes", () => {
    const a = { day: "2026-12-10", id: "a" };
    const b = { day: "2026-12-10", id: "b" };
    const keyA = key("2026-12-10", "a");
    const keyB = key("2026-12-10", "b");
    const forward = sliceReportByDay(JSON.stringify({ rows: [a, b] }), [keyA, keyB], RANGE);
    const reversed = sliceReportByDay(JSON.stringify({ rows: [b, a] }), [keyB, keyA], RANGE);
    expect(reversed[0]?.payload).toBe(forward[0]?.payload);
  });

  it("drops the range totals so a change on one day does not change the bytes of the other days", () => {
    const rows = [
      { day: "2026-12-10", installs: "5" },
      { day: "2026-12-11", installs: "7" },
    ];
    const keys = [key("2026-12-10", "a"), key("2026-12-11", "a")];
    const before = sliceReportByDay(JSON.stringify({ rows, totals: { installs: "12" } }), keys, RANGE);
    const changedRows = [rows[0], { day: "2026-12-11", installs: "9" }];
    const after = sliceReportByDay(JSON.stringify({ rows: changedRows, totals: { installs: "14" } }), keys, RANGE);
    expect(after[0]?.payload).toBe(before[0]?.payload);
    expect(after[1]?.payload).not.toBe(before[1]?.payload);
    expect(parsed(before[0]?.payload ?? "")).not.toHaveProperty("totals");
  });

  it("keeps only range-independent top-level keys of the response, such as warnings", () => {
    const body = JSON.stringify({ rows: [], warnings: ["partial data"] });
    const [slice] = sliceReportByDay(body, [], RANGE);
    expect(parsed(slice?.payload ?? "").warnings).toEqual(["partial data"]);
  });

  it("rejects a row whose day is outside the requested range", () => {
    const body = JSON.stringify({ rows: [{ day: "2026-12-20" }] });
    expect(() => sliceReportByDay(body, [key("2026-12-20", "c")], RANGE)).toThrow(AdjustPlatformError);
  });

  it("rejects a body that is not JSON, has no rows array or disagrees with the parsed rows", () => {
    expect(() => sliceReportByDay("not json", [], RANGE)).toThrow(AdjustPlatformError);
    expect(() => sliceReportByDay(JSON.stringify({ rows: "no" }), [], RANGE)).toThrow(AdjustPlatformError);
    expect(() => sliceReportByDay(JSON.stringify({ rows: [{}] }), [], RANGE)).toThrow(AdjustPlatformError);
  });
});
